// A person's Levern data, read and written exactly as the app does it (app/js/remote-firebase.js, pack.js):
//   taskflowUsers/{uid}             rev, chunks, z, tz, updatedAt, app
//   taskflowUsers/{uid}/chunks/{i}  b: bytes. Joined, inflated (deflate-raw when z) -> the JSON document
// A write bumps rev, which the app is listening for, so open apps pull the change within a second or two.
// Writes carry a precondition on the meta document's updateTime: if anyone wrote since we read, nothing is
// written and we read again (the app does the same with a transaction on rev).
import { fromFields, docName, bytesToB64 } from './firestore.js';
import { canon } from '../../app/js/syncmerge.js';

const CHUNK = 700 * 1024;   // the app's chunk size (cloud.js / remote-firebase.js)
const USERS = 'taskflowUsers';

async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function deflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export async function unpack(parts, z) {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  if (!all.length) return null;
  return JSON.parse(new TextDecoder().decode(z ? await inflate(all) : all));
}
export async function pack(doc) {
  const bytes = await deflate(new TextEncoder().encode(JSON.stringify(doc)));
  const parts = [];
  for (let i = 0; i < bytes.length; i += CHUNK) parts.push(bytes.subarray(i, i + CHUNK));
  return parts.length ? parts : [new Uint8Array(0)];
}

// the shape store.js keeps in memory (init / normalise), so the quest code can rely on it
export function normalize(d) {
  d ||= {};
  d.quests ||= []; d.tombstones ||= []; d.history ||= []; d.sessions ||= []; d.settings ||= {}; d.eventMeta ||= {};
  d.quests = d.quests.filter(q => q && !q.sample);
  for (const q of d.quests) { q.subtasks ||= []; q.notes ??= ''; q.updatedAt ??= q.createdAt || 0; }
  return d;
}

// -> { doc, meta, updateTime }
export async function readAccount(fs, uid) {
  const m = await fs.get(`${USERS}/${uid}`);
  const meta = m.exists ? fromFields(m.data) : {};
  if (!meta.chunks) {
    if (meta.rev) throw new Error('account data could not be read');
    return { doc: normalize({}), meta, updateTime: m.updateTime };
  }
  const snaps = await Promise.all(Array.from({ length: meta.chunks }, (_, i) => fs.get(`${USERS}/${uid}/chunks/${i}`)));
  const doc = await unpack(snaps.map(s => (s.exists ? fromFields(s.data).b : null) || new Uint8Array(0)), meta.z);
  if (!doc) throw new Error('account data could not be read');
  return { doc: normalize(doc), meta, updateTime: m.updateTime };
}

// Every change is stamped the way store.commit() stamps it, so the app's merge (syncmerge.js: last write wins
// per quest, tombstones win over older copies) treats it like a change made on another device.
export function stamp(before, after, now = Date.now()) {
  const old = new Map(before.quests.map(q => [q.id, canon(q)]));
  const ids = new Set();
  for (const q of after.quests) { ids.add(q.id); if (old.get(q.id) !== canon(q)) q.updatedAt = now; }
  for (const id of old.keys()) if (!ids.has(id)) after.tombstones.push({ id, deletedAt: now });
  if (canon(before.history) !== canon(after.history)) after.historyUpdatedAt = now;
  if (canon(before.sessions) !== canon(after.sessions)) after.sessionsUpdatedAt = now;
  const bs = before.settings || {}, as = after.settings || {};
  const changed = [...new Set([...Object.keys(bs), ...Object.keys(as)])].filter(k => canon(bs[k]) !== canon(as[k]));
  if (changed.length) {
    after.settingsStamps ||= {};
    for (const k of changed) after.settingsStamps[k] = now;
    after.settingsUpdatedAt = now;
  }
  const cutoff = now - 30 * 86400000;
  after.tombstones = after.tombstones.filter(t => t.deletedAt > cutoff);
}

// Read, let fn change the document (fn(doc, ctx) may return anything), stamp, write. Retries when another
// device wrote in between. -> { result, changed }
export async function mutate(fs, uid, fn, { retries = 4 } = {}) {
  for (let attempt = 0; attempt < retries; attempt++) {
    const { doc, meta, updateTime } = await readAccount(fs, uid);
    const before = structuredClone(doc);
    const result = await fn(doc, { tz: meta.tz });
    stamp(before, doc);
    if (canon(before) === canon(doc)) return { result, changed: false };
    const parts = await pack(doc);
    const base = `${USERS}/${uid}`;
    const writes = parts.map((p, i) => ({ update: { name: docName(`${base}/chunks/${i}`), fields: { b: { bytesValue: bytesToB64(p) } } } }));
    for (let i = parts.length; i < (meta.chunks || 0); i++) writes.push({ delete: docName(`${base}/chunks/${i}`) });
    writes.push({
      update: { name: docName(base), fields: {
        rev: { integerValue: String((meta.rev || 0) + 1) }, chunks: { integerValue: String(parts.length) },
        z: { booleanValue: true }, updatedAt: { integerValue: String(Date.now()) }, app: { stringValue: 'taskflow' },
      } },
      updateMask: { fieldPaths: ['rev', 'chunks', 'z', 'updatedAt', 'app'] },
      currentDocument: updateTime ? { updateTime } : { exists: false },
    });
    const r = await fs.commit(writes);
    if (r.ok) return { result, changed: true };
    await new Promise(res => setTimeout(res, 300 * (attempt + 1)));
  }
  throw new Error('Another device kept saving at the same moment. Try again.');
}
