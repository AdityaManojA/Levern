// Levern MCP server (Cloudflare Worker). Lets Claude (claude.ai, the Claude apps, Claude Code) read and change
// a person's Levern quests with a personal API token made in the app. No browser, no screenshots: a few hundred
// tokens a call.
//
//   POST /mcp            token in   Authorization: Bearer lvn.<uid>.<secret>   (Claude Code, most clients)
//   POST /mcp/<token>    token in the address, for clients that can only take a URL (claude.ai custom connectors)
//
// MCP over Streamable HTTP, stateless: every POST is one JSON-RPC message answered with plain JSON (no SSE
// stream, no session id), which the spec allows and every current client accepts.
// Secret: FIREBASE_SERVICE_ACCOUNT (the service account JSON; the same one the reminders job uses).
import { firestore, serviceAccountAuth } from './firestore.js';
import { verifyToken, touchToken } from './tokens.js';
import { TOOLS, callTool } from './tools.js';
import { UserError } from './quests.js';

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const INFO = { name: 'levern', title: 'Levern', version: '1.0.0' };
const INSTRUCTIONS = 'Levern is the user\'s to-do app; tasks are "quests" with priority P1 (Critical) to P6 (Someday). '
  + 'Call get_brief first for an overview. Refer to quests by the id shown in results. Use apply_changes for several edits at once.';

const json = (body, status = 200, extra = {}) => new Response(body == null ? null : JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS, ...extra },
});
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' };
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handleMessage(msg, ctx) {
  const { id, method, params } = msg || {};
  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return rpcError(id, -32600, 'Invalid request');
  if (id === undefined) return null;   // a notification (notifications/initialized, cancelled...): nothing to answer
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return { jsonrpc: '2.0', id, result: {
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } }, serverInfo: INFO, instructions: INSTRUCTIONS,
      } };
    }
    case 'ping': return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list': {
      const tools = TOOLS.filter(t => ctx.tok.scope === 'write' || !t.write)
        .map(({ name, description, inputSchema, write }) => ({ name, description, inputSchema, annotations: { readOnlyHint: !write, destructiveHint: name === 'delete_quest', openWorldHint: false } }));
      return { jsonrpc: '2.0', id, result: { tools } };
    }
    case 'tools/call': {
      try {
        const text = await callTool(params?.name, params?.arguments, { fs: ctx.fs, uid: ctx.tok.uid, scope: ctx.tok.scope });
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } };
      } catch (e) {
        // mistakes the model can fix come back as a tool error it can read; anything else is logged, not leaked
        if (!(e instanceof UserError)) console.error('tool failed', params?.name, e?.message);
        return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: e instanceof UserError ? e.message : 'Levern could not do that right now. Try again in a moment.' }] } };
      }
    }
    case 'resources/list': return { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'prompts/list': return { jsonrpc: '2.0', id, result: { prompts: [] } };
    default: return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

// fs: a firestore() client. Exported for tests and for running elsewhere (Node, Deno).
export function createHandler({ fs }) {
  return async function handle(req, waitUntil = p => p) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/' && req.method === 'GET') return new Response('Levern MCP server. Connect a client to /mcp with a token from Levern > Settings > Connect to Claude.\n', { headers: { 'Content-Type': 'text/plain' } });
    const m = /^\/mcp(?:\/([^/]+))?\/?$/.exec(url.pathname);
    if (!m) return json({ error: 'not found' }, 404);
    if (req.method !== 'POST') return json({ error: 'This server answers POST only (no event stream).' }, 405, { Allow: 'POST, OPTIONS' });

    const header = req.headers.get('Authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : decodeURIComponent(m[1] || '');
    const tok = token ? await verifyToken(fs, token).catch(() => null) : null;
    if (!tok) return json(rpcError(null, -32001, 'Missing or invalid Levern API token. Make one in Levern > Settings > Connect to Claude.'), 401);
    waitUntil(touchToken(fs, tok));

    let body;
    try { body = await req.json(); } catch { return json(rpcError(null, -32700, 'Parse error'), 400); }
    const ctx = { fs, tok };
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map(x => handleMessage(x, ctx)))).filter(Boolean);
      return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
    }
    const out = await handleMessage(body, ctx);
    return out ? json(out) : new Response(null, { status: 202, headers: CORS });
  };
}

let handler = null;
export default {
  async fetch(req, env, ctx) {
    if (!handler) {
      if (!env.FIREBASE_SERVICE_ACCOUNT) return json({ error: 'server not set up: FIREBASE_SERVICE_ACCOUNT secret missing' }, 500);
      handler = createHandler({ fs: firestore(serviceAccountAuth(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT))) });
    }
    return handler(req, p => ctx.waitUntil(p));
  },
};
