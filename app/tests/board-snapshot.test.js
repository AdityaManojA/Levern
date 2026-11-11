import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SNAPSHOT_ID, SNAPSHOT_MAX_AGE, SNAPSHOT_MAX_ROWS, OVERLAP_MS, FULL_EVERY_MS, HEARTBEAT_MS, rowOf, buildRows, mergeRows, snapshotUsable, planRun } from '../js/boardsnap.js';
import { withMine, standings } from '../js/board.js';

const H = 3600000, t0 = 1_800_000_000_000;
const entry = (o = {}) => ({ name: 'Asha', exp: 500, season: 3, seasonExp: 100, bank: 12.5, hidden: false, updated: {}, ...o });

test('a row keeps only what the board shows', () => {
  assert.deepEqual(rowOf('u1', entry({ past: { 2: 80, 1: 40 } })), { id: 'u1', name: 'Asha', exp: 500, season: 3, seasonExp: 100, past: { 1: 40, 2: 80 } });
  assert.deepEqual(rowOf('u2', {}), { id: 'u2', name: '', exp: 0, season: 0, seasonExp: 0 });
  assert.equal(rowOf('u3', entry({ exp: '12.9', name: 'x'.repeat(50) })).exp, 12);
  assert.equal(rowOf('u3', entry({ name: 'x'.repeat(50) })).name.length, 30);
  assert.equal(rowOf('u4', entry({ exp: -5 })).exp, 0);
});

test('a full build leaves out hidden entries and the snapshot itself, best first', () => {
  const rows = buildRows([
    { id: 'a', data: entry({ exp: 10 }) }, { id: 'b', data: entry({ exp: 900 }) },
    { id: 'c', data: entry({ hidden: true, name: '' }) }, { id: SNAPSHOT_ID, data: { hidden: true, rows: [] } },
  ]);
  assert.deepEqual(rows.map(r => r.id), ['b', 'a']);
});

test('changed entries are added, replaced or removed', () => {
  const prev = buildRows([{ id: 'a', data: entry({ exp: 10 }) }, { id: 'b', data: entry({ exp: 900 }) }]);
  const got = mergeRows(prev, [
    { id: 'a', data: entry({ exp: 950, seasonExp: 120 }) },   // earned some
    { id: 'b', data: entry({ hidden: true, name: '' }) },      // left the board
    { id: 'c', data: entry({ name: 'Ravi', exp: 30 }) },       // joined
  ]);
  assert.equal(got.changed, true);
  assert.deepEqual(got.rows.map(r => [r.id, r.exp]), [['a', 950], ['c', 30]]);
});

test('nothing different means nothing to save', () => {
  const prev = buildRows([{ id: 'a', data: entry({ past: { 1: 40 } }) }]);
  // the same entry read again (the 2 minute overlap), and someone hidden who was never in the snapshot
  const got = mergeRows(prev, [{ id: 'a', data: entry({ past: { 1: 40 }, bank: 3 }) }, { id: 'z', data: entry({ hidden: true }) }, { id: SNAPSHOT_ID, data: {} }]);
  assert.equal(got.changed, false);
  assert.deepEqual(got.rows, prev);
});

test('the snapshot stays under the row limit, keeping the highest EXP', () => {
  const docs = Array.from({ length: SNAPSHOT_MAX_ROWS + 50 }, (_, i) => ({ id: 'u' + i, data: entry({ exp: i }) }));
  const rows = buildRows(docs);
  assert.equal(rows.length, SNAPSHOT_MAX_ROWS);
  assert.equal(rows[0].exp, SNAPSHOT_MAX_ROWS + 49);
  assert.equal(rows.at(-1).exp, 50);
});

test('the app only uses a snapshot that is recent and the right shape', () => {
  const d = { v: 1, rows: [] };
  assert.equal(snapshotUsable(d, t0, t0 + H), true);
  assert.equal(snapshotUsable(d, t0, t0 + SNAPSHOT_MAX_AGE), false);   // the job stopped
  assert.equal(snapshotUsable(d, 0, t0), false);
  assert.equal(snapshotUsable(null, t0, t0), false);
  assert.equal(snapshotUsable({ v: 2, rows: [] }, t0, t0), false);
  assert.equal(snapshotUsable({ v: 1 }, t0, t0), false);
});

test('the job reads everything the first time and once a day, otherwise only what changed', () => {
  assert.deepEqual(planRun(null, 0, t0), { full: true });
  assert.deepEqual(planRun({ v: 1 }, t0, t0), { full: true });
  const d = { v: 1, rows: [], fullMs: t0, sinceMs: t0 - 5000 };
  assert.deepEqual(planRun(d, t0, t0 + 300000), { full: false, since: t0 - 5000 - OVERLAP_MS, heartbeat: false });
  assert.equal(planRun(d, t0, t0 + HEARTBEAT_MS).heartbeat, true);
  assert.deepEqual(planRun(d, t0, t0 + FULL_EVERY_MS), { full: true });
});

test('my own entry comes from this device, and goes when I am off the board', () => {
  const rows = [{ id: 'a', name: 'Asha', exp: 500, season: 3, seasonExp: 100 }, { id: 'me', name: 'Old', exp: 40, season: 3, seasonExp: 40, past: { 2: 9 } }];
  const mine = { name: 'New', exp: 75, season: 3, seasonExp: 60 };
  const on = withMine(rows, 'me', mine);
  assert.deepEqual(on.find(r => r.id === 'me'), { id: 'me', ...mine, past: { 2: 9 } });
  assert.equal(on.length, 2);
  assert.deepEqual(withMine(rows, 'me', null).map(r => r.id), ['a']);
  // just joined: not in the snapshot yet, shown straight away
  assert.equal(withMine(rows.slice(0, 1), 'me', mine).length, 2);
  // signed out: the rows as they are
  assert.equal(withMine(rows, undefined, null), rows);
});

test('moving to a new season keeps my last season score for the past boards', () => {
  const rows = [{ id: 'me', name: 'Me', exp: 300, season: 3, seasonExp: 120 }];
  const got = withMine(rows, 'me', { name: 'Me', exp: 310, season: 4, seasonExp: 10 });
  assert.deepEqual(got[0].past, { 3: 120 });
  const list = got.map(r => ({ ...r, me: true }));
  assert.equal(standings(list, 3, 4)[0].exp, 120);
  assert.equal(standings(list, 'season', 4)[0].exp, 10);
});
