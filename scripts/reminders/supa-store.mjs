// Supabase for the scheduled jobs and the migration: plain REST calls with the service key, which is allowed
// past the database rules. The key is a GitHub secret (SUPABASE_SERVICE_KEY); it must never reach the app.
//
// As the reminder job's store (see send.mjs) it reads everything in three requests per run, however many
// people there are: the push addresses, their data, and what was already sent.
import { inflateRawSync } from 'node:zlib';

export const supabaseConfigured = (env = process.env) => !!env.SUPABASE_URL && !!env.SUPABASE_SERVICE_KEY;

// api(path, { method, body, prefer }) → parsed JSON (null when there is none). Throws on a refusal.
export function supabaseApi({ url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY, fetch: f = fetch } = {}) {
  const base = String(url).replace(/\/+$/, '') + '/rest/v1/';
  /** @param {string} path @param {{ method?: string, body?: unknown, prefer?: string }} [opts] */
  return async function api(path, { method = 'GET', body, prefer } = {}) {
    const r = await f(base + path, {
      method,
      headers: { apikey: key, Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(prefer ? { Prefer: prefer } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) {
      let detail = '';
      try { detail = JSON.stringify(await r.json()); } catch (e) {}
      throw new Error(`Supabase ${method} ${path.split('?')[0]} failed (${r.status}) ${detail}`.trim());
    }
    if (r.status === 204) return null;
    try { return await r.json(); } catch (e) { return null; }
  };
}

export const batches = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const idList = uids => uids.map(u => `"${String(u).replace(/"/g, '')}"`).join(',');
// a table read page by page (Supabase returns at most 1000 rows per request)
export async function readAll(api, path, page = 1000) {
  const out = [], sep = path.includes('?') ? '&' : '?';
  for (let from = 0; ; from += page) {
    const rows = (await api(`${path}${sep}limit=${page}&offset=${from}`)) || [];
    out.push(...rows);
    if (rows.length < page) return out;
  }
}

// a person's data as stored (base64 of the deflated JSON) back to the document
export function decodeData(data, z) {
  const bytes = Buffer.from(data || '', 'base64');
  if (!bytes.length) return null;
  return JSON.parse((z ? inflateRawSync(bytes) : bytes).toString('utf8'));
}

export async function supabaseStore(opts = {}) {
  const api = opts.api || supabaseApi(opts);
  const subs = await readAll(api, 'push_subs?select=uid,endpoint,keys&order=uid.asc');
  const uids = subs.map(s => s.uid), data = new Map(), state = new Map();
  // ids go in the address, so they are asked for 80 at a time
  for (const part of batches(uids, 80)) {
    for (const r of (await api(`user_data?uid=in.(${encodeURIComponent(idList(part))})&select=uid,z,tz,data`)) || []) data.set(r.uid, r);
    for (const r of (await api(`push_state?uid=in.(${encodeURIComponent(idList(part))})&select=uid,sent`)) || []) state.set(r.uid, r.sent || []);
  }
  return {
    people: async () => subs.map(s => ({ uid: s.uid, sub: { endpoint: s.endpoint, keys: s.keys } })),
    async load(uid) {
      const r = data.get(uid);
      return { doc: (r && decodeData(r.data, r.z)) || {}, tz: r?.tz || 'UTC' };
    },
    sent: async uid => state.get(uid) || [],
    saveSent: (uid, keys) => api('push_state?on_conflict=uid', { method: 'POST', body: { uid, sent: keys, updated_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=minimal' }),
    dropSub: uid => api(`push_subs?uid=eq.${encodeURIComponent(uid)}`, { method: 'DELETE', prefer: 'return=minimal' }),
  };
}
