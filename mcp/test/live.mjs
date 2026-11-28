// Live check against the real Firestore, without deploying: runs the MCP handler in Node, signed in as YOU (a
// Firebase refresh token in ~/.levern/token.json, made by the Levern CLI's `levern.py login`) instead of the service
// account. Makes a temporary API token and a throwaway quest, checks every tool, then removes both.
//   node test/live.mjs
process.env.TZ = 'UTC';   // like a Worker
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { firestore, docName, toFields } from '../src/firestore.js';
import { createHandler } from '../src/worker.js';
import { readAccount } from '../src/account.js';
import { sha256Hex } from '../src/tokens.js';

const API_KEY = 'AIzaSyD7EE6-jpfNsSaMF1jVTYl19-5JCSR62bo';
const t = JSON.parse(readFileSync(join(homedir(), '.levern', 'token.json'), 'utf8'));
const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(t.refreshToken)}` });
const auth = await r.json();
if (!auth.id_token) throw new Error('sign-in failed; run levern.py login');
const uid = auth.user_id;
const fs = firestore(async () => auth.id_token);

// backup first
const before = await readAccount(fs, uid);
mkdirSync(join(homedir(), '.levern', 'backups'), { recursive: true });
writeFileSync(join(homedir(), '.levern', 'backups', `mcp-live-${Date.now()}.json`), JSON.stringify(before.doc));
console.log(`account: ${before.doc.quests.length} quests, rev ${before.meta.rev}, tz ${before.meta.tz}`);

const secret = 'livetest' + crypto.randomUUID().replace(/-/g, '');
const tokPath = `taskflowUsers/${uid}/apiTokens/${await sha256Hex(secret)}`;
await fs.commit([{ update: { name: docName(tokPath), fields: toFields({ name: 'live test', scope: 'write', createdAt: Date.now() }) } }]);

const h = createHandler({ fs });
let n = 0;
const rpc = async (method, params) => {
  const res = await h(new Request('https://x.test/mcp', { method: 'POST', headers: { Authorization: `Bearer lvn.${uid}.${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) }));
  return res.json();
};
const call = async (name, args) => {
  const j = await rpc('tools/call', { name, arguments: args });
  const out = j.result?.content?.[0]?.text ?? JSON.stringify(j);
  console.log(`\n> ${name} ${JSON.stringify(args || {})}${j.result?.isError ? '  [isError]' : ''}\n${out}`);
  return out;
};
try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'live', version: '1' } });
  console.log('initialize ->', init.result.serverInfo, init.result.protocolVersion);
  console.log('tools ->', (await rpc('tools/list')).result.tools.map(x => x.name).join(', '));
  await call('get_brief');
  await call('add_quest', { text: 'ZZ MCP live test tomorrow at 9pm p5', steps: ['one'] });
  await call('update_quest', { quest: 'zz mcp live', notes: 'from the MCP live test', time: '21:30' });
  await call('edit_steps', { quest: 'zz mcp live', step_action: 'toggle', step: '1' });
  await call('get_quest', { quest: 'zz mcp live' });
  await call('delete_quest', { quest: 'zz mcp live' });
  await call('list_quests', { filter: 'open' });
} finally {
  await fs.commit([{ delete: docName(tokPath) }]);
  const after = await readAccount(fs, uid);
  console.log(`\ncleaned up. quests ${before.doc.quests.length} -> ${after.doc.quests.length}, rev ${before.meta.rev} -> ${after.meta.rev}; test token removed`);
}
