// Runs the whole server in Node against an in-memory Firestore, with the clock in UTC like a Worker.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/worker.js';
import { pack, readAccount } from '../src/account.js';
import { sha256Hex } from '../src/tokens.js';
import { fromFields, toFields, bytesToB64 } from '../src/firestore.js';
import { clock } from '../src/quests.js';
import { unpackBytes, join } from '../../app/js/pack.js';

const UID = 'kyUyN0kX53gkKxfHOs2vFX4PW4I2';
const SECRET_W = 'w'.repeat(40), SECRET_R = 'r'.repeat(40);

// Firestore fake: documents by path, updateTime per write, honours currentDocument preconditions like the real one
function fakeFirestore() {
  const docs = new Map(); let tick = 0; let interfere = null;
  const rel = name => name.replace(/^projects\/[^/]+\/databases\/\(default\)\/documents\//, '');
  return {
    docs, setInterfere(fn) { interfere = fn; },
    async get(path) { const d = docs.get(path); return d ? { exists: true, data: structuredClone(d.fields), updateTime: d.updateTime } : { exists: false, data: null, updateTime: null }; },
    async commit(writes) {
      if (interfere) { const f = interfere; interfere = null; await f(); }
      for (const w of writes) {
        const path = rel(w.update?.name || w.delete);
        const cur = docs.get(path), pre = w.currentDocument;
        if (pre?.exists === false && cur) return { ok: false, conflict: true };
        if (pre?.exists === true && !cur) return { ok: false, conflict: true };
        if (pre?.updateTime && cur?.updateTime !== pre.updateTime) return { ok: false, conflict: true };
      }
      const t = `t${++tick}`;
      for (const w of writes) {
        if (w.delete) { docs.delete(rel(w.delete)); continue; }
        const path = rel(w.update.name), cur = docs.get(path);
        const fields = w.updateMask ? { ...(cur?.fields || {}), ...Object.fromEntries(w.updateMask.fieldPaths.map(k => [k, w.update.fields[k]])) } : w.update.fields;
        docs.set(path, { fields, updateTime: t });
      }
      return { ok: true };
    },
  };
}

async function seed(fs, doc, tz = 'Asia/Kolkata') {
  const parts = await pack(doc);
  parts.forEach((p, i) => fs.docs.set(`taskflowUsers/${UID}/chunks/${i}`, { fields: { b: { bytesValue: bytesToB64(p) } }, updateTime: 't0' }));
  fs.docs.set(`taskflowUsers/${UID}`, { fields: toFields({ rev: 7, chunks: parts.length, z: true, tz, app: 'taskflow' }), updateTime: 't0' });
  fs.docs.set(`taskflowUsers/${UID}/apiTokens/${await sha256Hex(SECRET_W)}`, { fields: toFields({ name: 'w', scope: 'write', createdAt: 1 }), updateTime: 't0' });
  fs.docs.set(`taskflowUsers/${UID}/apiTokens/${await sha256Hex(SECRET_R)}`, { fields: toFields({ name: 'r', scope: 'read', createdAt: 1 }), updateTime: 't0' });
}

function client(fs, secret = SECRET_W, viaPath = false) {
  const h = createHandler({ fs }); let n = 0;
  const token = `lvn.${UID}.${secret}`;
  const rpc = async (method, params) => {
    const res = await h(new Request(`https://x.test/mcp${viaPath ? '/' + token : ''}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(viaPath ? {} : { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
    }));
    return { status: res.status, body: res.status === 202 ? null : await res.json() };
  };
  const call = async (name, args = {}) => { const r = await rpc('tools/call', { name, arguments: args }); return { text: r.body.result.content[0].text, isError: !!r.body.result.isError }; };
  return { rpc, call, h };
}

const yesterday = () => { const c = clock('Asia/Kolkata'); const d = new Date(c.wall); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); };
const base = () => ({
  quests: [
    { id: 'a1', title: 'Get individual photos from everyone', tier: 0, due: yesterday(), time: '18:00', subtasks: [], notes: '', done: false, createdAt: 1, updatedAt: 1 },
    { id: 'b2', title: 'Set up slack for everyone', tier: 2, due: null, time: null, subtasks: [{ id: 's1', title: 'invite', done: false }], notes: 'n', done: false, createdAt: 2, updatedAt: 2 },
  ],
  tombstones: [], history: [], historyUpdatedAt: 0, sessions: [], sessionsUpdatedAt: 0, settings: { target: 2 }, settingsUpdatedAt: 0, eventMeta: {},
});

test('rejects missing or wrong tokens', async () => {
  const fs = fakeFirestore(); await seed(fs, base());
  const h = createHandler({ fs });
  const r1 = await h(new Request('https://x.test/mcp', { method: 'POST', body: '{}' }));
  assert.equal(r1.status, 401);
  const r2 = await client(fs, 'x'.repeat(40)).rpc('tools/list');
  assert.equal(r2.status, 401);
});

test('initialize, tools/list, notifications', async () => {
  const fs = fakeFirestore(); await seed(fs, base());
  const c = client(fs);
  const init = await c.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.equal(init.body.result.serverInfo.name, 'levern');
  const res = await c.h(new Request('https://x.test/mcp', { method: 'POST', headers: { Authorization: `Bearer lvn.${UID}.${SECRET_W}` }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }));
  assert.equal(res.status, 202);
  const tl = await c.rpc('tools/list');
  assert.equal(tl.body.result.tools.length, 9);
  const ro = await client(fs, SECRET_R).rpc('tools/list');
  assert.deepEqual(ro.body.result.tools.map(t => t.name), ['get_brief', 'list_quests', 'get_quest']);
});

test('brief and listing read the account (token in the URL path too)', async () => {
  const fs = fakeFirestore(); await seed(fs, base());
  const { call } = client(fs, SECRET_W, true);
  const b = (await call('get_brief')).text;
  assert.match(b, /OVERDUE \(1\):\n- Get individual photos/);
  assert.match(b, /done today 0\/2/);
  assert.match((await call('list_quests', { filter: 'undated' })).text, /Set up slack/);
  assert.match((await call('get_quest', { quest: 'slack' })).text, /1\. \[ \] invite/);
});

test('add from plain English, in the person\'s time zone, and the app can read what was written', async () => {
  const fs = fakeFirestore(); await seed(fs, base());
  const { call } = client(fs);
  const r = await call('add_quest', { text: 'Call bank tomorrow at 5pm p2 for 30 min', steps: ['find number'] });
  assert.match(r.text, /^added: \[ \] Call bank \| P2 \| \d{4}-\d{2}-\d{2} 17:00 \| 30m \| 0\/1 steps/);
  const c = clock('Asia/Kolkata');
  const { doc, meta } = await readAccount(fs, UID);
  const q = doc.quests.find(x => x.title === 'Call bank');
  const tomorrow = new Date(c.wall); tomorrow.setDate(tomorrow.getDate() + 1);
  assert.equal(q.due, tomorrow.toISOString().slice(0, 10));
  // the reminder fires at 17:00 India time (11:30 UTC), not 17:00 UTC
  assert.equal(new Date(q.remind.at).toISOString().slice(11, 16), '11:30');
  assert.equal(meta.rev, 8);
  assert.ok(q.updatedAt > 0 && q.createdAt > 0);
  // decode exactly as the app does (pack.js)
  const parts = [...Array(meta.chunks).keys()].map(i => fromFields(fs.docs.get(`taskflowUsers/${UID}/chunks/${i}`).fields).b);
  const appDoc = await unpackBytes(join(parts), meta.z);
  assert.equal(appDoc.quests.length, 3);
});

test('complete, late flag, repeats roll forward, undo, goals', async () => {
  const fs = fakeFirestore(); await seed(fs, base());
  const { call } = client(fs);
  assert.match((await call('complete_quest', { quest: 'photos' })).text, /done: Get individual photos from everyone \(late: half EXP\)/);
  let { doc } = await readAccount(fs, UID);
  assert.equal(doc.history.length, 1); assert.ok(doc.historyUpdatedAt > 0);
  assert.match((await call('complete_quest', { quest: 'photos', undo: true })).text, /reopened/);
  assert.match((await call('add_quest', { title: 'Gym', repeat: 'mon,wed,fri', due: 'today', time: '19:00' })).text, /repeats Mon Wed Fri/);
  const r = await call('complete_quest', { quest: 'gym' });
  assert.match(r.text, /done: Gym \(next \d{4}-\d{2}-\d{2}\)/);
  assert.match((await call('complete_quest', { quest: 'gym' })).text, /already done for now/);
  await call('add_quest', { title: 'Read', times_per_week: 3 });
  assert.match((await call('complete_quest', { quest: 'read' })).text, /logged: Read \(1\/3 this week\)/);
});

test('update, steps, delete leaves a tombstone, batch in one save', async () => {
  const fs = fakeFirestore(); await seed(fs, base());
  const { call } = client(fs);
  assert.match((await call('update_quest', { quest: 'slack', priority: '1', due: 'friday', time: '10am' })).text, /P1 \| \d{4}-\d{2}-\d{2} 10:00/);
  assert.match((await call('edit_steps', { quest: 'slack', step_action: 'toggle', step: '1' })).text, /step done: invite/);
  const b = await call('apply_changes', { changes: [
    { action: 'add', title: 'One' }, { action: 'add', title: 'Two', priority: 'high' },
    { action: 'delete', quest: 'photos' }, { action: 'update', quest: 'nope', title: 'x' },
  ] });
  assert.match(b.text, /added: .*One[\s\S]*added: .*Two \| P2[\s\S]*deleted: Get individual photos[\s\S]*error \(update\): no quest matches "nope"/);
  const { doc, meta } = await readAccount(fs, UID);
  assert.equal(meta.rev, 7 + 3);   // three tool calls that changed something, three saves
  assert.ok(doc.tombstones.some(t => t.id === 'a1'));
  assert.ok(!doc.quests.some(q => q.id === 'a1'));
});

test('read-only token cannot write; ambiguous refs are explained', async () => {
  const fs = fakeFirestore(); await seed(fs, base());
  const r = await client(fs, SECRET_R).call('delete_quest', { quest: 'slack' });
  assert.ok(r.isError); assert.match(r.text, /read-only/);
  const e = await client(fs).call('complete_quest', { quest: 'everyone' });
  assert.ok(e.isError); assert.match(e.text, /matches 2 quests/);
});

test('a save that races another device reads again and keeps both changes', async () => {
  const fs = fakeFirestore(); await seed(fs, base());
  const { call } = client(fs);
  // another device writes between our read and our write
  fs.setInterfere(async () => {
    const { doc } = await readAccount(fs, UID);
    doc.quests.push({ id: 'z9', title: 'From phone', tier: 3, subtasks: [], notes: '', createdAt: 5, updatedAt: 5 });
    const parts = await pack(doc);
    fs.docs.set(`taskflowUsers/${UID}/chunks/0`, { fields: { b: { bytesValue: bytesToB64(parts[0]) } }, updateTime: 'phone' });
    fs.docs.set(`taskflowUsers/${UID}`, { fields: toFields({ rev: 8, chunks: 1, z: true, tz: 'Asia/Kolkata' }), updateTime: 'phone' });
  });
  assert.match((await call('add_quest', { title: 'From Claude' })).text, /added/);
  const { doc, meta } = await readAccount(fs, UID);
  assert.deepEqual(doc.quests.map(q => q.title).filter(t => t.startsWith('From')).sort(), ['From Claude', 'From phone']);
  assert.equal(meta.rev, 9);
});
