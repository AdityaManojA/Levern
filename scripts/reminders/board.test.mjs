// Run: node --test scripts/reminders/board.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from './board.mjs';

const t0 = 1_800_000_000_000, MIN = 60000, H = 3600000;
const ts = ms => ({ toMillis: () => ms });
const entry = (updatedMs, o = {}) => ({ name: 'Asha', exp: 500, season: 3, seasonExp: 100, bank: 0, hidden: false, updated: ts(updatedMs), ...o });

// a stand-in for the board collection: counts the documents read, as Firestore bills them
function fakeDb(docs, clock) {
  const stats = { reads: 0, writes: 0 };
  const view = (id, data) => ({ id, exists: data !== undefined, data: () => data });
  const col = {
    doc: id => ({
      get: async () => { stats.reads += 1; return view(id, docs[id]); },
      set: async data => { stats.writes += 1; docs[id] = { ...data, at: ts(clock.now) }; },
    }),
    get: async () => { const all = Object.entries(docs).map(([id, d]) => view(id, d)); stats.reads += Math.max(1, all.length); return { docs: all }; },
    where: (field, op, value) => ({ get: async () => {
      assert.deepEqual([field, op], ['updated', '>']);
      const hit = Object.entries(docs).filter(([, d]) => d.updated && d.updated.toMillis() > value.toMillis()).map(([id, d]) => view(id, d));
      stats.reads += Math.max(1, hit.length);
      return { docs: hit };
    } }),
  };
  return { stats, collection: () => col };
}

test('the first run reads every entry and saves the snapshot', async () => {
  const docs = { a: entry(t0 - H, { exp: 10 }), b: entry(t0 - MIN, { exp: 900 }), c: entry(t0 - H, { hidden: true, name: '' }) };
  const clock = { now: t0 }, db = fakeDb(docs, clock);
  const out = await run(db, { now: t0 });
  assert.deepEqual(out, { full: true, read: 3, rows: 2, saved: true });
  assert.deepEqual(docs._snapshot.rows.map(r => r.id), ['b', 'a']);
  assert.equal(docs._snapshot.hidden, true);   // older copies of the app skip it
  assert.equal(docs._snapshot.sinceMs, t0 - MIN);
  assert.equal(docs._snapshot.fullMs, t0);
});

test('a later run reads only what changed, and saves only when something did', async () => {
  const docs = Object.fromEntries(Array.from({ length: 200 }, (_, i) => ['u' + i, entry(t0 - H, { exp: i })]));
  const clock = { now: t0 }, db = fakeDb(docs, clock);
  await run(db, { now: t0 });

  // five minutes later, nothing changed: two reads (the snapshot, and the empty query), no save
  clock.now = t0 + 5 * MIN; db.stats.reads = 0; db.stats.writes = 0;
  assert.deepEqual(await run(db, { now: clock.now }), { full: false, read: 0, rows: 200, saved: false });
  assert.deepEqual(db.stats, { reads: 2, writes: 0 });

  // one person earned EXP, one left the board
  docs.u7 = entry(clock.now + MIN, { exp: 5000 });
  docs.u9 = entry(clock.now + MIN, { hidden: true, name: '' });
  clock.now = t0 + 10 * MIN; db.stats.reads = 0;
  const out = await run(db, { now: clock.now });
  assert.deepEqual(out, { full: false, read: 2, rows: 199, saved: true });
  assert.equal(db.stats.reads, 3);
  assert.equal(docs._snapshot.rows[0].id, 'u7');
  assert.equal(docs._snapshot.rows.some(r => r.id === 'u9'), false);
  assert.equal(docs._snapshot.fullMs, t0);   // still the first full read
});

test('with no changes the snapshot is still re-saved hourly, so the app keeps trusting it', async () => {
  const docs = { a: entry(t0 - 3 * H) };
  const clock = { now: t0 }, db = fakeDb(docs, clock);
  await run(db, { now: t0 });
  clock.now = t0 + H + MIN;
  assert.equal((await run(db, { now: clock.now })).saved, true);
  assert.equal(docs._snapshot.at.toMillis(), clock.now);
});

test('once a day everything is read again, which drops deleted accounts', async () => {
  const docs = { a: entry(t0 - H), b: entry(t0 - H) };
  const clock = { now: t0 }, db = fakeDb(docs, clock);
  await run(db, { now: t0 });
  delete docs.b;   // account deleted: no change to see in a "what changed" read
  clock.now = t0 + 5 * MIN;
  assert.equal((await run(db, { now: clock.now })).rows, 2);
  clock.now = t0 + 24 * H;
  const out = await run(db, { now: clock.now });
  assert.equal(out.full, true);
  assert.deepEqual(docs._snapshot.rows.map(r => r.id), ['a']);
});

test('a full rebuild can be forced', async () => {
  const docs = { a: entry(t0 - H) };
  const clock = { now: t0 }, db = fakeDb(docs, clock);
  await run(db, { now: t0 });
  assert.equal((await run(db, { now: t0 + MIN, forceFull: true })).full, true);
});
