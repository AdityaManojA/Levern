// The account's data in Firestore: everything the app reads from or writes to the database, in one place, so
// the same calls can go to Supabase instead (remote-supabase.js; remote.js picks one).
//
//   taskflowUsers/{uid}               rev, chunk count, time zone, when it changed
//   taskflowUsers/{uid}/chunks/{i}    the data, deflated (sketches can make it big; a document holds 1 MiB)
//   taskflowUsers/{uid}/share/open    plain list of open quests and upcoming Google events, for Solodesk
//   taskflowUsers/{uid}/push/sub      this device's web push address
//   taskflowBoard, taskflowProfiles, taskflowFeedback, levernUsage: see firestore.rules
import * as account from './account.js';
import { FIRESTORE_COLLECTIONS as C } from './constants.js';
import { packBytes, unpackBytes, split, join } from './pack.js';
import { SNAPSHOT_ID, snapshotUsable, rowOf } from './boardsnap.js';

const CHUNK = 700 * 1024;

/* ---------- a person's data ---------- */
// { rev, doc, h }: h is handed back to writeData (what was read, so the write can tell if someone else wrote)
export async function readData(uid) {
  const { db, F } = await account.database();
  const m = await F.getDoc(F.doc(db, C.USERS, uid));
  const md = m.exists() ? m.data() : {};
  if (!md.chunks) {
    // the account has a revision but no data we can read: stop, rather than write this device over it
    if (md.rev) throw new Error('account data could not be read');
    return { rev: 0, doc: null, h: md };
  }
  const snaps = await Promise.all(Array.from({ length: md.chunks }, (_, i) => F.getDoc(F.doc(db, C.USERS, uid, 'chunks', String(i)))));
  const doc = await unpackBytes(join(snaps.map(s => (s.exists() ? s.get('b').toUint8Array() : new Uint8Array(0)))), md.z);
  if (!doc) throw new Error('account data could not be read');
  return { rev: md.rev || 0, doc, h: md };
}
// only writes if nobody else wrote since readData; false means go round again
export async function writeData(uid, md, merged, tz) {
  const { db, F } = await account.database();
  const { bytes, z } = await packBytes(merged), parts = split(bytes, CHUNK);
  const meta = F.doc(db, C.USERS, uid);
  return F.runTransaction(db, async tx => {
    const cur = await tx.get(meta);
    if ((cur.exists() ? cur.get('rev') || 0 : 0) !== (md.rev || 0)) return false;
    parts.forEach((p, i) => tx.set(F.doc(db, C.USERS, uid, 'chunks', String(i)), { b: F.Bytes.fromUint8Array(p) }));
    for (let i = parts.length; i < (md.chunks || 0); i++) tx.delete(F.doc(db, C.USERS, uid, 'chunks', String(i)));
    tx.set(meta, { rev: (md.rev || 0) + 1, chunks: parts.length, z, tz, updatedAt: Date.now(), app: 'taskflow' }, { merge: true });
    return true;
  });
}
// changes made on another device: Firestore tells us when the rev moves. Returns a function that stops it.
export async function watchData(uid, onRev) {
  const { db, F } = await account.database();
  return F.onSnapshot(F.doc(db, C.USERS, uid), s => onRev(s.exists() ? s.get('rev') || 0 : 0), () => {});
}

/* ---------- Solodesk (always Firestore: Solodesk reads it there, whichever database Levern uses) ---------- */
export async function writeShare(uid, body) {
  const { db, F } = await account.database();
  await F.setDoc(F.doc(db, C.USERS, uid, 'share', 'open'), { ...body, updatedAt: Date.now() });
}
export async function hasSolodesk(uid) {
  const { db, F } = await account.database();
  return (await F.getDoc(F.doc(db, 'solodeskWorkspaces', uid))).exists();
}

/* ---------- delete account ---------- */
export async function feedback(reason, note) {
  const { db, F } = await account.database();
  await F.addDoc(F.collection(db, C.FEEDBACK), { kind: 'account-deleted', reason, note, app: 'taskflow', at: F.serverTimestamp() });
}
// Everything Firestore holds for this person. Returns { boardDeleted } (false when the rules refused it).
export async function removeFirestore(uid) {
  const { db, F } = await account.database();
  // push holds the device's push address (push.js) and the reminder job's sent list (scripts/reminders);
  // apiTokens the hashes of the API tokens made for Claude (apitokens.js, mcp/)
  const [chunks, shares, push, tokens] = await Promise.all(['chunks', 'share', 'push', 'apiTokens'].map(c => F.getDocs(F.collection(db, C.USERS, uid, c))));
  const batch = F.writeBatch(db);
  chunks.forEach(d => batch.delete(d.ref));
  shares.forEach(d => batch.delete(d.ref));
  push.forEach(d => batch.delete(d.ref));
  tokens.forEach(d => batch.delete(d.ref));
  batch.delete(F.doc(db, C.USERS, uid));
  await batch.commit();
  await F.deleteDoc(F.doc(db, C.PROFILES, uid)).catch(() => {});   // the public profile, if there is one
  try { await F.deleteDoc(F.doc(db, C.BOARD, uid)); return { boardDeleted: true }; } catch (e) { return { boardDeleted: false }; }
}
export async function removeAccount(uid) {
  const { boardDeleted } = await removeFirestore(uid);
  if (!boardDeleted) { try { await (await import('./board.js')).unpublish(); } catch (e) {} }   // rules not updated yet: hide it
}

/* ---------- leaderboard ---------- */
// my entry as it is now, or null
export async function boardGet(uid) {
  const { db, F } = await account.database();
  const snap = await F.getDoc(F.doc(db, C.BOARD, uid));
  if (!snap.exists()) return null;
  const d = snap.data();
  return { name: d.name || '', exp: d.exp || 0, season: d.season || 0, seasonExp: d.seasonExp || 0, bank: d.bank || 0, updatedMs: d.updated?.toMillis?.() ?? 0, hidden: !!d.hidden, past: d.past || {} };
}
export async function boardSet(uid, e) {
  const { db, F } = await account.database();
  await F.setDoc(F.doc(db, C.BOARD, uid), { name: e.name, exp: e.exp, season: e.season, seasonExp: e.seasonExp, bank: e.bank, hidden: !!e.hidden, updated: F.serverTimestamp(), ...(Object.keys(e.past || {}).length ? { past: e.past } : {}) });
}
// Everyone shown on the board: { rows, snapshot }. Normally one read, the snapshot the scheduled job keeps
// (boardsnap.js), which can be a few minutes behind; with no snapshot, or a stopped job, the entries themselves.
export async function boardList() {
  const { db, F } = await account.database();
  try {
    const s = await F.getDoc(F.doc(db, C.BOARD, SNAPSHOT_ID)), d = s.exists() ? s.data() : null;
    if (snapshotUsable(d, d?.at?.toMillis?.() ?? 0)) return { rows: d.rows, snapshot: true };
  } catch (e) { console.warn('[Levern board] snapshot not readable, loading the entries', e?.code || e?.message || e); }
  const snap = await F.getDocs(F.query(F.collection(db, C.BOARD), F.limit(1000)));
  return { rows: snap.docs.filter(d => d.id !== SNAPSHOT_ID && !d.data().hidden).map(d => rowOf(d.id, d.data())), snapshot: false };
}

/* ---------- public profiles ---------- */
export async function profileSet(uid, p) {
  const { db, F } = await account.database();
  await F.setDoc(F.doc(db, C.PROFILES, uid), { ...p, public: true, updated: F.serverTimestamp() });
}
export async function profileDelete(uid) {
  const { db, F } = await account.database();
  await F.deleteDoc(F.doc(db, C.PROFILES, uid));
}
// the published profile when it's public, else null (the rules refuse private ones)
export async function profileGet(uid) {
  const { db, F } = await account.database();
  const d = await F.getDoc(F.doc(db, C.PROFILES, uid));
  return d.exists() && d.data().public ? d.data() : null;
}

/* ---------- web push ---------- */
export async function pushSave(uid, sub) {
  const { db, F } = await account.database();
  await F.setDoc(F.doc(db, C.USERS, uid, 'push', 'sub'), { endpoint: sub.endpoint, keys: sub.keys, updated: F.serverTimestamp() });
}

/* ---------- anonymous usage counts ---------- */
export async function usageSend(docs) {
  const { db, F } = await account.database();
  const batch = F.writeBatch(db), col = F.collection(db, C.USAGE);
  docs.forEach(d => batch.set(F.doc(col), { ...d, at: F.serverTimestamp() }));
  await batch.commit();
}
export async function usageSince(day) {
  const { db, F } = await account.database();
  const snap = await F.getDocs(F.query(F.collection(db, C.USAGE), F.where('day', '>=', day)));
  return snap.docs.map(d => d.data());
}
