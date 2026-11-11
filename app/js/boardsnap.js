// The leaderboard in one document. Loading the board used to read every entry (up to 1000 documents each time
// someone opened it), which used up the free plan's reads. Now a scheduled job (scripts/reminders/board.mjs)
// keeps a copy of every shown entry in a single document, taskflowBoard/_snapshot, and the app reads that:
// one read per visit. The job only reads the entries that changed since its last run.
//
// The snapshot lives in the board collection on purpose: the rules already let anyone signed in read it and
// nobody but the server write it (an entry can only be written by the person whose id it is). It is marked
// hidden, so a copy of the app from before this change skips it like any hidden entry.
//
// No imports: the app (board.js) and the job both use this file.
export const SNAPSHOT_ID = '_snapshot', SNAPSHOT_V = 1;
export const SNAPSHOT_MAX_AGE = 6 * 3600000;   // older than this, the app loads the entries themselves (the job stopped)
export const SNAPSHOT_MAX_ROWS = 2000;         // keeps the document well under Firestore's 1 MiB
export const OVERLAP_MS = 120000;              // entries are looked at again for 2 minutes, in case one was saved late
export const FULL_EVERY_MS = 24 * 3600000;     // everything is read again once a day (picks up deleted accounts)
export const HEARTBEAT_MS = 3600000;           // with no changes, the snapshot is still re-saved hourly so it stays fresh

const int = v => Math.max(0, Math.floor(Number(v) || 0));

// one entry as kept in the snapshot, from the entry's document
export function rowOf(id, d) {
  const past = {};
  for (const k of Object.keys(d?.past || {}).sort()) past[k] = int(d.past[k]);
  return {
    id, name: typeof d?.name === 'string' ? d.name.slice(0, 30) : '', exp: int(d?.exp), season: int(d?.season), seasonExp: int(d?.seasonExp),
    ...(Object.keys(past).length ? { past } : {}),
  };
}

const order = rows => rows.sort((a, b) => b.exp - a.exp || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, SNAPSHOT_MAX_ROWS);

// every entry read afresh: [{ id, data }] to rows (hidden entries and the snapshot itself are left out)
export const buildRows = docs => order((docs || []).filter(d => d.id !== SNAPSHOT_ID && !d.data?.hidden).map(d => rowOf(d.id, d.data)));

// the rows after some entries changed: [{ id, data }]. A hidden entry leaves; the rest are added or replaced.
// changed says whether anything is different, so the job can skip the save when nothing is.
export function mergeRows(prev, changes) {
  const map = new Map((prev || []).map(r => [r.id, r]));
  let changed = false;
  for (const c of changes || []) {
    if (c.id === SNAPSHOT_ID) continue;
    const old = map.get(c.id);
    if (c.data?.hidden) { if (old) { map.delete(c.id); changed = true; } continue; }
    const row = rowOf(c.id, c.data);
    if (!old || JSON.stringify(old) !== JSON.stringify(row)) { map.set(c.id, row); changed = true; }
  }
  return { rows: order([...map.values()]), changed };
}

// can the app use this snapshot? (d: the document's data, atMs: when it was saved)
export const snapshotUsable = (d, atMs, now = Date.now()) =>
  !!d && d.v === SNAPSHOT_V && Array.isArray(d.rows) && atMs > 0 && now - atMs < SNAPSHOT_MAX_AGE;

// what the job should do this run, from the snapshot as it is (null when there isn't one yet)
export function planRun(d, atMs, now = Date.now()) {
  if (!d || d.v !== SNAPSHOT_V || !Array.isArray(d.rows)) return { full: true };
  if (now - (Number(d.fullMs) || 0) >= FULL_EVERY_MS) return { full: true };
  return { full: false, since: Math.max(0, (Number(d.sinceMs) || 0) - OVERLAP_MS), heartbeat: now - atMs >= HEARTBEAT_MS };
}
