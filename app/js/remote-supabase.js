// The account's data in Supabase (Postgres): the same calls as remote-firebase.js, against the tables in
// supabase/migrations/0001_levern.sql. Sign-in is still Firebase (supa.js sends its ID token).
import { rest, rpc, q } from './supa.js';
import { packBytes, unpackBytes, toB64, fromB64 } from './pack.js';
import * as fire from './remote-firebase.js';

/* ---------- a person's data ---------- */
export async function readData(uid) {
  const r = (await rest(`user_data?uid=eq.${q(uid)}&select=rev,z,data`))?.[0];
  if (!r) return { rev: 0, doc: null, h: { rev: 0 } };
  const doc = await unpackBytes(fromB64(r.data), r.z);
  // the account has a revision but no data we can read: stop, rather than write this device over it
  if (!doc) throw new Error('account data could not be read');
  return { rev: Number(r.rev) || 0, doc, h: { rev: Number(r.rev) || 0 } };
}
// the database only saves when the rev is still the one that was read (save_user_data); false: go round again
export async function writeData(uid, h, merged, tz) {
  const { bytes, z } = await packBytes(merged);
  return Number(await rpc('save_user_data', { p_expected: h.rev || 0, p_data: toB64(bytes), p_z: z, p_tz: tz })) > 0;
}
// changes made on another device: ask for the rev every half minute while the app is on screen (a request
// costs nothing here, unlike a Firestore read). Returns a function that stops it.
export const WATCH_MS = 30000;
export async function watchData(uid, onRev) {
  const tick = async () => {
    if ((typeof document !== 'undefined' && document.hidden) || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    try { onRev(Number((await rest(`user_data?uid=eq.${q(uid)}&select=rev`))?.[0]?.rev) || 0); } catch (e) {}
  };
  const t = setInterval(tick, WATCH_MS);
  return () => clearInterval(t);
}

/* ---------- delete account ---------- */
export const feedback = (reason, note) => rest('feedback', { method: 'POST', body: { kind: 'account-deleted', reason, note }, prefer: 'return=minimal' });
export async function removeAccount(uid) {
  await rpc('delete_account');
  // the copy Firestore still holds from before the move, and what Solodesk reads, go too
  try { await fire.removeFirestore(uid); } catch (e) {}
}

// Terracove shares this sign-in. Once it has moved to Supabase too, its workspace is a row here rather than a
// Firestore document (each person can read only their own). False when Terracove's tables aren't there yet.
export async function hasTerracove(uid) {
  try { return !!(await rest(`sd_workspaces?uid=eq.${q(uid)}&select=uid`))?.[0]; } catch (e) { return false; }
}

/* ---------- leaderboard ---------- */
const entryOf = r => ({ name: r.name || '', exp: r.exp || 0, season: r.season || 0, seasonExp: r.season_exp || 0, bank: Number(r.bank) || 0, updatedMs: Date.parse(r.updated_at) || 0, hidden: !!r.hidden, past: r.past || {} });
export async function boardGet(uid) {
  const r = (await rest(`board?uid=eq.${q(uid)}&select=name,exp,season,season_exp,bank,hidden,past,updated_at`))?.[0];
  return r ? entryOf(r) : null;
}
// exists: whether boardGet found an entry. A new entry is added and an existing one changed as two different
// requests, because the database checks them differently (a new entry may not start with a bank or a past).
export async function boardSet(uid, e, exists) {
  const row = { name: e.name, exp: e.exp, season: e.season, season_exp: e.seasonExp, bank: e.bank, hidden: !!e.hidden, past: e.past || {} };
  if (exists) await rest(`board?uid=eq.${q(uid)}`, { method: 'PATCH', body: row, prefer: 'return=minimal' });
  else await rest('board', { method: 'POST', body: { uid, ...row }, prefer: 'return=minimal' });
}
// everyone shown on the board, in one request, always current (no snapshot needed here)
export const BOARD_LIMIT = 2000;
export async function boardList() {
  const rows = await rest(`board?hidden=eq.false&select=uid,name,exp,season,season_exp,past&order=exp.desc&limit=${BOARD_LIMIT}`);
  return { rows: (rows || []).map(r => ({ id: r.uid, name: r.name || '', exp: r.exp || 0, season: r.season || 0, seasonExp: r.season_exp || 0, past: r.past || {} })), snapshot: false };
}

/* ---------- public profiles ---------- */
export const profileSet = (uid, p) => rest('profiles?on_conflict=uid', { method: 'POST', body: { uid, public: true, data: p, updated_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=minimal' });
export const profileDelete = uid => rest(`profiles?uid=eq.${q(uid)}`, { method: 'DELETE', prefer: 'return=minimal' });
export async function profileGet(uid) {
  const r = (await rest(`profiles?uid=eq.${q(uid)}&public=eq.true&select=data`))?.[0];
  return r ? { ...r.data, public: true } : null;
}

/* ---------- web push ---------- */
export const pushSave = (uid, sub) => rest('push_subs?on_conflict=uid', { method: 'POST', body: { uid, endpoint: sub.endpoint, keys: sub.keys || {}, updated_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=minimal' });

/* ---------- anonymous usage counts ---------- */
export const usageSend = docs => rest('usage', { method: 'POST', body: docs.map(d => ({ day: d.day, dev: d.dev, v: d.v, a: d.a || {} })), prefer: 'return=minimal' });
// Supabase returns at most 1000 rows per request, so this reads page by page
export const USAGE_PAGE = 1000;
export async function usageSince(day) {
  const out = [];
  for (let from = 0; ; from += USAGE_PAGE) {
    const page = (await rest(`usage?day=gte.${q(day)}&select=day,dev,v,a&order=id.asc&limit=${USAGE_PAGE}&offset=${from}`)) || [];
    out.push(...page);
    if (page.length < USAGE_PAGE) return out;
  }
}
