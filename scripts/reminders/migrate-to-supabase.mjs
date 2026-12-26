// Copies everything Levern keeps in Firestore into Supabase. Firestore is only read, never changed, so it
// stays as the backup. Safe to run more than once: people already copied are left alone, so a second run
// after the app has switched never overwrites newer data (--force copies again over what is there).
//
//   node migrate-to-supabase.mjs --dry      count what would be copied, write nothing
//   node migrate-to-supabase.mjs            copy
//   node migrate-to-supabase.mjs --verify   compare the two afterwards, write nothing
//
// Needs FIREBASE_SERVICE_ACCOUNT (the service account JSON), SUPABASE_URL and SUPABASE_SERVICE_KEY, and the
// tables from supabase/migrations/0001_levern.sql. Steps: docs/SUPABASE_MIGRATION.md.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { supabaseApi, batches, readAll, decodeData } from './supa-store.mjs';
import { SNAPSHOT_ID } from '../../app/js/boardsnap.js';

const millis = t => (t && typeof t.toMillis === 'function' ? t.toMillis() : Number(t) || 0);
const iso = ms => new Date(ms > 0 ? ms : Date.now()).toISOString();
const int = v => Math.max(0, Math.floor(Number(v) || 0));

// ---- one Firestore document → one table row (exported for the tests) --------------------------------

// taskflowUsers/{uid} and its chunks → user_data. null when the account holds no data; throws when the data
// can't be read back, so a broken copy is never written.
export function userRow(uid, meta, chunks) {
  if (!meta?.chunks) return null;
  const bytes = Buffer.concat((chunks || []).map(c => Buffer.from(c || [])));
  if (!bytes.length) return null;
  const data = bytes.toString('base64'), z = !!meta.z;
  const doc = decodeData(data, z);
  if (!doc || typeof doc !== 'object') throw new Error('data could not be read');
  return { uid, rev: Math.max(1, int(meta.rev)), z, tz: typeof meta.tz === 'string' && meta.tz ? meta.tz : 'UTC', data, updated_at: iso(millis(meta.updatedAt)) };
}
// taskflowBoard/{uid} → board, with the growth limit's state (bank, updated) carried over as it is
export function boardRow(uid, d) {
  if (uid === SNAPSHOT_ID || !d) return null;
  const past = {};
  for (const [k, v] of Object.entries(d.past || {})) past[k] = int(v);
  return {
    uid, name: typeof d.name === 'string' ? d.name.slice(0, 30) : '', exp: int(d.exp), season: int(d.season), season_exp: Math.min(int(d.seasonExp), int(d.exp)),
    bank: Math.min(60, Math.max(0, Number(d.bank) || 0)), hidden: !!d.hidden, past, updated_at: iso(millis(d.updated)),
  };
}
// taskflowProfiles/{uid} → profiles (only public ones are kept; a private profile is deleted in the app)
export function profileRow(uid, d) {
  if (!d || d.public !== true) return null;
  const { public: _p, updated, ...data } = d;
  return { uid, public: true, data, updated_at: iso(millis(updated)) };
}
// taskflowUsers/{uid}/push/sub → push_subs, .../push/state → push_state
export const pushSubRow = (uid, d) => (d?.endpoint ? { uid, endpoint: String(d.endpoint), keys: d.keys || {}, updated_at: iso(millis(d.updated)) } : null);
export const pushStateRow = (uid, d) => (Array.isArray(d?.sent) ? { uid, sent: d.sent.map(String).slice(-600), updated_at: iso(millis(d.updatedAt)) } : null);
export const feedbackRow = d => ({ kind: 'account-deleted', reason: String(d.reason || '').slice(0, 60), note: String(d.note || '').slice(0, 1000), app: 'taskflow', at: iso(millis(d.at)) });
export function usageRow(d) {
  if (!/^20\d{2}-[01]\d-[0-3]\d$/.test(d?.day || '') || !['phone', 'desktop'].includes(d.dev) || !d.v || typeof d.v !== 'object') return null;
  return { day: d.day, dev: d.dev, v: d.v, a: d.a && typeof d.a === 'object' ? d.a : {}, at: iso(millis(d.at)) };
}

// ---- the copy ---------------------------------------------------------------------------------------

/** @param {Function} api @param {string} table @param {object[]} rows @param {{ force?: boolean, size?: number, key?: string }} [opts] */
async function put(api, table, rows, { force, size = 500, key = 'uid' } = {}) {
  for (const part of batches(rows, size)) {
    await api(`${table}?on_conflict=${key}`, { method: 'POST', body: part, prefer: `resolution=${force ? 'merge-duplicates' : 'ignore-duplicates'},return=minimal` });
  }
}

// db: Firestore (admin), api: supabaseApi(). Returns the counts.
export async function migrate(db, api, { dry = false, force = false, log = console.log } = {}) {
  const out = { users: 0, usersEmpty: 0, usersUnreadable: [], board: 0, profiles: 0, pushSubs: 0, pushState: 0, feedback: 0, usage: 0, skipped: [] };

  // people's data: a few at a time (one person's data can be megabytes)
  const users = await db.collection('taskflowUsers').get();
  let pending = [];
  const flush = async () => { if (pending.length && !dry) await put(api, 'user_data', pending, { force, size: 10 }); pending = []; };
  for (const u of users.docs) {
    const meta = u.data();
    try {
      const chunks = await Promise.all(Array.from({ length: meta.chunks || 0 }, (_, i) => u.ref.collection('chunks').doc(String(i)).get()));
      const row = userRow(u.id, meta, chunks.map(c => (c.exists ? c.get('b') : Buffer.alloc(0))));
      if (!row) { out.usersEmpty++; continue; }
      pending.push(row); out.users++;
      if (pending.length >= 10) await flush();
    } catch (e) { out.usersUnreadable.push(u.id); log(`  ! ${u.id}: ${e.message}`); }
  }
  await flush();
  log(`user_data: ${out.users} people (${out.usersEmpty} with no data, ${out.usersUnreadable.length} unreadable)`);

  const subs = [], states = [];
  for (const d of (await db.collectionGroup('push').get()).docs) {
    const uid = d.ref.parent.parent?.id;
    if (!uid || d.ref.path !== `taskflowUsers/${uid}/push/${d.id}`) continue; // skip look-alikes nested in someone's own tree
    if (d.id === 'sub') { const r = pushSubRow(uid, d.data()); if (r) subs.push(r); }
    else if (d.id === 'state') { const r = pushStateRow(uid, d.data()); if (r) states.push(r); }
  }
  out.pushSubs = subs.length; out.pushState = states.length;
  if (!dry) { await put(api, 'push_subs', subs, { force }); await put(api, 'push_state', states, { force }); }
  log(`push_subs: ${subs.length}, push_state: ${states.length}`);

  const board = (await db.collection('taskflowBoard').get()).docs.map(d => boardRow(d.id, d.data())).filter(Boolean);
  out.board = board.length;
  if (!dry) await put(api, 'board', board, { force });
  log(`board: ${board.length}`);

  const profiles = (await db.collection('taskflowProfiles').get()).docs.map(d => profileRow(d.id, d.data())).filter(Boolean);
  out.profiles = profiles.length;
  if (!dry) await put(api, 'profiles', profiles, { force });
  log(`profiles: ${profiles.length}`);

  // these have no account id to match on, so they are only copied into an empty table (a second run would double them)
  /** @type {[string, string, (d: any) => object | null][]} */
  const loose = [['taskflowFeedback', 'feedback', feedbackRow], ['levernUsage', 'usage', usageRow]];
  for (const [col, table, toRow] of loose) {
    const rows = (await db.collection(col).get()).docs.map(d => toRow(d.data())).filter(Boolean);
    out[table] = rows.length;
    if (dry) { log(`${table}: ${rows.length}`); continue; }
    if (((await api(`${table}?select=id&limit=1`)) || []).length) { out.skipped.push(table); log(`${table}: already has rows, left alone`); continue; }
    for (const part of batches(rows, 500)) await api(table, { method: 'POST', body: part, prefer: 'return=minimal' });
    log(`${table}: ${rows.length}`);
  }
  return out;
}

// After the copy: is everyone there, on the same revision? A higher revision in Supabase is fine once the app
// has switched (people kept using it); a lower or missing one is not.
export async function verify(db, api, { log = console.log } = {}) {
  const there = new Map((await readAll(api, 'user_data?select=uid,rev&order=uid.asc')).map(r => [r.uid, Number(r.rev)]));
  const missing = [], behind = [];
  let ok = 0;
  for (const u of (await db.collection('taskflowUsers').get()).docs) {
    const meta = u.data();
    if (!meta.chunks) continue;
    const rev = there.get(u.id);
    if (rev === undefined) missing.push(u.id);
    else if (rev < int(meta.rev)) behind.push(u.id);
    else ok++;
  }
  const boardThere = new Set((await readAll(api, 'board?select=uid&order=uid.asc')).map(r => r.uid));
  const boardMissing = (await db.collection('taskflowBoard').get()).docs.map(d => d.id).filter(id => id !== SNAPSHOT_ID && !boardThere.has(id));
  log(`user_data: ${ok} match, ${missing.length} missing, ${behind.length} behind`);
  log(`board: ${boardThere.size} in Supabase, ${boardMissing.length} missing`);
  return { ok, missing, behind, boardMissing, clean: !missing.length && !behind.length && !boardMissing.length };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null');
  if (!sa) throw new Error('FIREBASE_SERVICE_ACCOUNT is not set');
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_KEY are not set');
  initializeApp({ credential: cert(sa) });
  const db = getFirestore(), api = supabaseApi();
  if (args.has('--verify')) { const v = await verify(db, api); if (!v.clean) { console.log(JSON.stringify({ missing: v.missing, behind: v.behind, boardMissing: v.boardMissing }, null, 1)); process.exit(2); } return; }
  const dry = args.has('--dry');
  console.log(dry ? 'Dry run: nothing is written.' : 'Copying Firestore to Supabase…');
  const out = await migrate(db, api, { dry, force: args.has('--force') });
  console.log(JSON.stringify(out, null, 1));
  if (out.usersUnreadable.length) process.exit(2);
}

if (process.argv[1]?.endsWith('migrate-to-supabase.mjs')) {
  main().catch(e => { console.error(e); process.exit(1); });
}
