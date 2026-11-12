// Two-way Google Calendar sync: which edits made in Google come back to a quest (gcalmap.js planPull).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { questToEvent, eventHash, planPull, planSync, eventToQuest } from '../js/gcalmap.js';

const TZ = 'UTC';
const quest = (o = {}) => ({ id: 'q1', title: 'Call mum', tier: 1, due: '2026-11-20', time: '17:00', done: false, repeat: null, ...o });
// the quest as it was last sent to Google: its event, and the mapping entry that remembers it
function synced(q) {
  const event = questToEvent(q, TZ);
  return { mapping: { [q.id]: { eventId: 'ev-' + q.id, hash: eventHash(event) } }, remote: { id: 'ev-' + q.id, status: 'confirmed', ...event } };
}
// a wall-clock time on this device, as Google would send it back
const local = (date, time) => { const [y, m, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number); return new Date(y, m - 1, d, h, mi).toISOString(); };

test('an event reads back as the quest that made it', () => {
  const q = quest(), { remote } = synced(q);
  assert.deepEqual(eventToQuest({ ...remote, start: { dateTime: local(q.due, q.time) } }), { title: 'Call mum', due: '2026-11-20', time: '17:00' });
  assert.deepEqual(eventToQuest({ summary: ' Day off ', start: { date: '2026-12-01' } }), { title: 'Day off', due: '2026-12-01', time: null });
  assert.equal(eventToQuest({ summary: 'x' }), null);
  assert.equal(eventToQuest({ summary: 'x', start: { dateTime: 'nonsense' } }), null);
});

test('nothing changed in Google: nothing to bring in', () => {
  const q = quest(), { mapping, remote } = synced(q);
  assert.deepEqual(planPull([q], mapping, [{ ...remote, start: { dateTime: local(q.due, q.time) } }], TZ), []);
});

test('moved, renamed, or made all-day in Google: the quest follows', () => {
  const q = quest(), { mapping, remote } = synced(q);
  assert.deepEqual(planPull([q], mapping, [{ ...remote, start: { dateTime: local('2026-11-21', '09:30') } }], TZ), [{ id: 'q1', patch: { due: '2026-11-21', time: '09:30' } }]);
  assert.deepEqual(planPull([q], mapping, [{ ...remote, summary: 'Call mum and dad', start: { dateTime: local(q.due, q.time) } }], TZ), [{ id: 'q1', patch: { title: 'Call mum and dad' } }]);
  assert.deepEqual(planPull([q], mapping, [{ ...remote, start: { date: '2026-11-22' } }], TZ), [{ id: 'q1', patch: { due: '2026-11-22', time: null } }]);
});

test('changed in Levern as well: Levern wins, and the next push overwrites Google', () => {
  const before = quest(), { mapping, remote } = synced(before);
  const after = { ...before, title: 'Call mum tonight' };
  assert.deepEqual(planPull([after], mapping, [{ ...remote, start: { dateTime: local('2026-11-25', '08:00') } }], TZ), []);
  assert.deepEqual(planSync([after], mapping, TZ).map(o => o.op), ['update']);
});

test('what is left alone: repeating quests, deleted or cancelled events, finished quests, other people\'s events', () => {
  const moved = r => ({ ...r, start: { dateTime: local('2026-11-25', '08:00') } });
  const rep = quest({ repeat: { freq: 'weekly' } }), a = synced(rep);
  assert.deepEqual(planPull([rep], a.mapping, [moved(a.remote)], TZ), []);
  const q = quest(), b = synced(q);
  assert.deepEqual(planPull([q], b.mapping, [], TZ), []);                                        // deleted in Google: the quest keeps its date
  assert.deepEqual(planPull([q], b.mapping, [{ ...moved(b.remote), status: 'cancelled' }], TZ), []);
  assert.deepEqual(planPull([{ ...q, done: true }], b.mapping, [moved(b.remote)], TZ), []);
  assert.deepEqual(planPull([q], b.mapping, [{ ...moved(b.remote), extendedProperties: { private: { taskflowId: 'someone-else' } } }], TZ), []);
  assert.deepEqual(planPull([q], b.mapping, [{ ...moved(b.remote), recurrence: ['RRULE:FREQ=DAILY'] }], TZ), []);
  assert.deepEqual(planPull([q], {}, [moved(b.remote)], TZ), []);                                // never synced: nothing to compare with
  assert.deepEqual(planPull([q], b.mapping, [{ ...b.remote, summary: '', start: { dateTime: local(q.due, q.time) } }], TZ), []);   // a blanked title is not copied
});

test('after an edit comes in, the push settles and the two sides agree', () => {
  const q = quest(), { mapping, remote } = synced(q);
  const [edit] = planPull([q], mapping, [{ ...remote, start: { dateTime: local('2026-11-21', '09:30') } }], TZ);
  const now = { ...q, ...edit.patch };
  const ops = planSync([now], mapping, TZ);
  assert.deepEqual(ops.map(o => o.op), ['update']);                       // writes Levern's tidy version of the same event back
  const settled = { q1: { eventId: 'ev-q1', hash: ops[0].hash } };
  assert.deepEqual(planPull([now], settled, [{ id: 'ev-q1', ...ops[0].event, start: { dateTime: local('2026-11-21', '09:30') } }], TZ), []);
  assert.deepEqual(planSync([now], settled, TZ), []);
});
