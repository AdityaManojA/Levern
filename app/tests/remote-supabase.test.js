import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configure, rest } from '../js/supa.js';
import * as supa from '../js/remote-supabase.js';
import { packBytes, unpackBytes, toB64, fromB64, split, join } from '../js/pack.js';
import { allowed, carryPast } from '../js/board.js';

// a stand-in for Supabase's REST API: records each request and answers from a queue
function fakeApi() {
  const calls = [], answers = [];
  const api = {
    calls,
    answer: (body, status = 200) => { answers.push({ body, status }); return api; },
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
      const a = answers.shift() || { body: null, status: 204 };
      return { ok: a.status < 300, status: a.status, json: async () => { if (a.body === null) throw new Error('no body'); return a.body; } };
    },
  };
  configure({ url: 'https://x.supabase.co', key: 'pub-key', token: async () => api.token, fetch: api.fetch });
  api.token = 'firebase-id-token';
  return api;
}
const path = c => c.url.replace('https://x.supabase.co/rest/v1/', '');

test('every request carries the public key and the Firebase ID token', async () => {
  const api = fakeApi().answer([]);
  await rest('board?select=uid');
  assert.equal(api.calls[0].headers.apikey, 'pub-key');
  assert.equal(api.calls[0].headers.Authorization, 'Bearer firebase-id-token');
});

test('signed out, nothing is sent', async () => {
  const api = fakeApi(); api.token = null;
  await assert.rejects(rest('board'), e => e.code === 'permission-denied');
  assert.equal(api.calls.length, 0);
});

test('a refusal by the database rules reads as permission-denied, other failures by status', async () => {
  fakeApi().answer({ message: 'board entry grew too fast' }, 403);
  await assert.rejects(rest('board'), e => e.code === 'permission-denied' && /grew too fast/.test(e.message));
  fakeApi().answer({ message: 'boom' }, 500);
  await assert.rejects(rest('board'), e => e.code === 'http-500');
});

test('packed data survives base64, and splitting into chunks', async () => {
  const doc = { quests: Array.from({ length: 400 }, (_, i) => ({ id: 'q' + i, title: 'Quest ' + i + ' ✓ मोची' })), settings: { target: 30 } };
  const { bytes, z } = await packBytes(doc);
  assert.deepEqual(await unpackBytes(fromB64(toB64(bytes)), z), doc);
  assert.deepEqual(await unpackBytes(join(split(bytes, 100)), z), doc);
  assert.equal(await unpackBytes(new Uint8Array(0), z), null);
  // more than one 32k piece of base64
  const big = Uint8Array.from({ length: 100000 }, (_, i) => i % 251);
  assert.deepEqual(fromB64(toB64(big)), big);
});

test('reading a new account, then one with data', async () => {
  const api = fakeApi().answer([]);
  assert.deepEqual(await supa.readData('u1'), { rev: 0, doc: null, h: { rev: 0 } });
  assert.equal(path(api.calls[0]), 'user_data?uid=eq.u1&select=rev,z,data');
  const { bytes, z } = await packBytes({ quests: [{ id: 'a' }] });
  api.answer([{ rev: 7, z, data: toB64(bytes) }]);
  assert.deepEqual(await supa.readData('u1'), { rev: 7, doc: { quests: [{ id: 'a' }] }, h: { rev: 7 } });
});

test('an account with a revision but unreadable data stops the sync', async () => {
  fakeApi().answer([{ rev: 3, z: true, data: '' }]);
  await assert.rejects(supa.readData('u1'), /could not be read/);
});

test('saving sends the rev that was read; -1 means another device saved first', async () => {
  const api = fakeApi().answer(8).answer(-1);
  assert.equal(await supa.writeData('u1', { rev: 7 }, { quests: [] }, 'Asia/Kolkata'), true);
  const sent = api.calls[0];
  assert.equal(path(sent), 'rpc/save_user_data');
  assert.equal(sent.body.p_expected, 7);
  assert.equal(sent.body.p_tz, 'Asia/Kolkata');
  assert.deepEqual(await unpackBytes(fromB64(sent.body.p_data), sent.body.p_z), { quests: [] });
  assert.equal(await supa.writeData('u1', { rev: 7 }, { quests: [] }, 'UTC'), false);
});

test('my board entry reads in the shape the growth limit works with', async () => {
  fakeApi().answer([{ name: 'Asha', exp: 500, season: 3, season_exp: 100, bank: '12.5', hidden: false, past: { 2: 80 }, updated_at: '2026-11-10T10:00:00+00:00' }]);
  const o = await supa.boardGet('u1');
  assert.deepEqual(o, { name: 'Asha', exp: 500, season: 3, seasonExp: 100, bank: 12.5, updatedMs: Date.UTC(2026, 10, 10, 10), hidden: false, past: { 2: 80 } });
  // an hour later: 12.5 banked + 60 refilled, capped at the bucket of 60
  const got = allowed(o, { exp: 900, season: 3, seasonExp: 400 }, o.updatedMs + 3600000 + 45000);
  assert.deepEqual(got, { exp: 560, seasonExp: 160, bank: 0 });
  assert.deepEqual(carryPast(o, 4), { 2: 80, 3: 100 });
  fakeApi().answer([]);
  assert.equal(await supa.boardGet('nobody'), null);
});

test('a new board entry is added, an existing one changed', async () => {
  const api = fakeApi();
  const e = { name: 'Asha', exp: 120, season: 3, seasonExp: 40, bank: 0, hidden: false, past: {} };
  await supa.boardSet('u1', e, false);
  assert.equal(api.calls[0].method, 'POST');
  assert.equal(path(api.calls[0]), 'board');
  assert.deepEqual(api.calls[0].body, { uid: 'u1', name: 'Asha', exp: 120, season: 3, season_exp: 40, bank: 0, hidden: false, past: {} });
  await supa.boardSet('u1', { ...e, exp: 150 }, true);
  assert.equal(api.calls[1].method, 'PATCH');
  assert.equal(path(api.calls[1]), 'board?uid=eq.u1');
  assert.equal(api.calls[1].body.uid, undefined);   // the id is never changed
});

test('the whole board comes in one request, hidden entries left out by the query', async () => {
  const api = fakeApi().answer([{ uid: 'a', name: 'Asha', exp: 900, season: 3, season_exp: 50, past: { 2: 9 } }, { uid: 'b', name: 'Ravi', exp: 10, season: 2, season_exp: 10, past: {} }]);
  const got = await supa.boardList();
  assert.equal(api.calls.length, 1);
  assert.match(path(api.calls[0]), /^board\?hidden=eq\.false&.*order=exp\.desc/);
  assert.equal(got.snapshot, false);
  assert.deepEqual(got.rows[0], { id: 'a', name: 'Asha', exp: 900, season: 3, seasonExp: 50, past: { 2: 9 } });
});

test('profiles: publish, read a public one, a private one is null', async () => {
  const api = fakeApi();
  await supa.profileSet('u1', { name: 'Asha', totalExp: 5 });
  assert.equal(path(api.calls[0]), 'profiles?on_conflict=uid');
  assert.match(api.calls[0].headers.Prefer, /merge-duplicates/);
  assert.deepEqual(api.calls[0].body.data, { name: 'Asha', totalExp: 5 });
  api.answer([{ data: { name: 'Asha', totalExp: 5 } }]).answer([]);
  assert.deepEqual(await supa.profileGet('u1'), { name: 'Asha', totalExp: 5, public: true });
  assert.equal(await supa.profileGet('u2'), null);
  await supa.profileDelete('u1');
  assert.equal(api.calls.at(-1).method, 'DELETE');
});

test('an account id is escaped in the request', async () => {
  const api = fakeApi().answer([]);
  await supa.boardGet('a&uid=neq.x');
  assert.match(path(api.calls[0]), /^board\?uid=eq\.a%26uid%3Dneq\.x&/);
});

test('usage counts are read page by page', async () => {
  const page = n => Array.from({ length: n }, () => ({ day: '2026-11-10', dev: 'phone', v: {}, a: {} }));
  const api = fakeApi().answer(page(supa.USAGE_PAGE)).answer(page(3));
  assert.equal((await supa.usageSince('2026-11-01')).length, supa.USAGE_PAGE + 3);
  assert.match(path(api.calls[1]), /offset=1000$/);
  await supa.usageSend([{ day: '2026-11-10', dev: 'phone', v: { home: [1, 2, 3] }, a: { add: 2 } }]);
  assert.deepEqual(api.calls[2].body, [{ day: '2026-11-10', dev: 'phone', v: { home: [1, 2, 3] }, a: { add: 2 } }]);
});

test('a Terracove workspace in Supabase keeps the shared sign-in on account deletion', async () => {
  const api = fakeApi().answer([{ uid: 'u1' }]).answer([]).answer({ message: 'relation "sd_workspaces" does not exist' }, 404);
  assert.equal(await supa.hasTerracove('u1'), true);
  assert.equal(path(api.calls[0]), 'sd_workspaces?uid=eq.u1&select=uid');
  assert.equal(await supa.hasTerracove('u2'), false);
  assert.equal(await supa.hasTerracove('u3'), false);   // Terracove has not moved yet: no such table
});

test('push address and delete-account feedback go to their tables', async () => {
  const api = fakeApi();
  await supa.pushSave('u1', { endpoint: 'https://push.example/x', keys: { p256dh: 'a', auth: 'b' } });
  assert.equal(path(api.calls[0]), 'push_subs?on_conflict=uid');
  assert.equal(api.calls[0].body.endpoint, 'https://push.example/x');
  await supa.feedback('too busy', 'bye');
  assert.deepEqual(api.calls[1].body, { kind: 'account-deleted', reason: 'too busy', note: 'bye' });
});
