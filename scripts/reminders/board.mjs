// Levern leaderboard snapshot job. Runs after the reminders, from .github/workflows/reminders.yml.
//
// Keeps taskflowBoard/_snapshot, one document with every shown entry, so the app reads the board in one read
// instead of one per entry (see app/js/boardsnap.js). Each run reads the snapshot and only the entries that
// changed since the last run; once a day it reads them all again, which also drops deleted accounts.
// It lives next to the reminder job to share its packages and its workflow.
//
// Needs FIREBASE_SERVICE_ACCOUNT (the same secret as send.mjs). BOARD_FULL=1 forces a full rebuild.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { SNAPSHOT_ID, SNAPSHOT_V, OVERLAP_MS, buildRows, mergeRows, planRun } from '../../app/js/boardsnap.js';

const COL = 'taskflowBoard';
const millis = t => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);

// One run against a Firestore (the real one, or a stand-in in the tests). Returns what it did.
export async function run(db, { now = Date.now(), forceFull = false } = {}) {
  const col = db.collection(COL), ref = col.doc(SNAPSHOT_ID);
  const snap = await ref.get(), d = snap.exists ? snap.data() : null;
  const plan = forceFull ? { full: true } : planRun(d, millis(d?.at), now);

  const got = plan.full ? await col.get() : await col.where('updated', '>', Timestamp.fromMillis(plan.since)).get();
  const docs = got.docs.map(x => ({ id: x.id, data: x.data() }));
  const { rows, changed } = plan.full ? { rows: buildRows(docs), changed: true } : mergeRows(d.rows, docs);
  // where the next run starts from: the newest change seen, or just before this run when everything older
  // has been read (planRun steps back another 2 minutes, in case an entry was saved late)
  const sinceMs = Math.max(Number(d?.sinceMs) || 0, now - OVERLAP_MS, ...docs.map(x => millis(x.data.updated)));

  const save = changed || plan.heartbeat;
  if (save) {
    // hidden: an older copy of the app, which still reads every entry, skips this document
    await ref.set({ v: SNAPSHOT_V, hidden: true, at: FieldValue.serverTimestamp(), sinceMs, fullMs: plan.full ? now : Number(d.fullMs) || 0, rows });
  }
  return { full: !!plan.full, read: docs.length, rows: rows.length, saved: !!save };
}

async function main() {
  // on Supabase the app reads the whole board in one request, so there is no snapshot to keep
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) { console.log(JSON.stringify({ board: 'skipped: the data is in Supabase' })); return; }
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null');
  if (!sa) throw new Error('FIREBASE_SERVICE_ACCOUNT is not set');
  initializeApp({ credential: cert(sa) });
  const out = await run(getFirestore(), { forceFull: process.env.BOARD_FULL === '1' });
  console.log(JSON.stringify({ at: new Date().toISOString(), board: out }));
}

if (process.argv[1]?.endsWith('board.mjs')) {
  main().catch(e => { console.error(e); process.exit(1); });
}
