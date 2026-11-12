// Supabase's REST API with plain fetch (no library to load): every request carries the project's public key
// and the signed-in person's Firebase ID token. Supabase trusts this Firebase project's tokens (Third-Party
// Auth), and the database rules read the account id from the token (supabase/migrations/0001_levern.sql).
import { SUPABASE } from '../config.js';
import * as account from './account.js';

/** @type {{ url?: string, key?: string }} */
let cfg = SUPABASE || {};
/** @type {() => Promise<string | null>} */
let tokenOf = () => account.idToken();
/** @type {typeof fetch} */
let doFetch = (input, init) => fetch(input, init);
// tests point this at a stand-in
/** @param {{ url?: string, key?: string, token?: () => Promise<string | null>, fetch?: any }} [opts] */
export function configure({ url, key, token, fetch: f } = {}) {
  cfg = { url, key };
  if (token) tokenOf = token;
  if (f) doFetch = f;
}
const fail = (message, code, status) => Object.assign(new Error(message), { code, status });

/** @param {string} path @param {import('./types').RestOptions} [opts] */
export async function rest(path, { method = 'GET', body, prefer } = {}) {
  const token = await tokenOf();
  if (!token) throw fail('signed out', 'permission-denied', 401);
  const r = await doFetch(`${cfg.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: cfg.key, Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    let detail = '';
    try { detail = (await r.json())?.message || ''; } catch (e) {}
    // 401: no or expired token. 403 and Postgres 42501: the database rules said no.
    throw fail(detail || `request failed (${r.status})`, r.status === 401 || r.status === 403 ? 'permission-denied' : `http-${r.status}`, r.status);
  }
  if (r.status === 204) return null;
  try { return await r.json(); } catch (e) { return null; }
}
export const rpc = (fn, args = {}) => rest(`rpc/${fn}`, { method: 'POST', body: args });
// A server function (supabase/functions/<name>): billing and the leaderboard's server-side EXP. Same key and
// sign-in token as the database; the function checks the token itself.
export async function fn(name, body = {}) {
  const token = await tokenOf();
  if (!token) throw fail('signed out', 'permission-denied', 401);
  const r = await doFetch(`${cfg.url}/functions/v1/${name}`, { method: 'POST', headers: { apikey: cfg.key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let data = null;
  try { data = await r.json(); } catch (e) {}
  if (!r.ok) throw fail(data?.error || `request failed (${r.status})`, r.status === 401 || r.status === 403 ? 'permission-denied' : `http-${r.status}`, r.status);
  return data;
}
// a value inside a filter (uid=eq.<value>)
export const q = v => encodeURIComponent(String(v));
