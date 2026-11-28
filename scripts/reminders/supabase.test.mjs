// Run: node --test scripts/reminders/supabase.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { supabaseApi, supabaseStore, supabaseConfigured, decodeData, batches, readAll } from './supa-store.mjs';
import { runJob } from './send.mjs';
import { userRow, boardRow, profileRow, pushSubRow, pushStateRow, usageRow, feedbackRow, migrate, verify } from './migrate-to-supabase.mjs';

const ts = ms => ({ toMillis: () => ms });
const packed = doc => deflateRawSync(Buffer.from(JSON.stringify(doc)));
const NOW = Date.UTC(2026, 9, 20, 12, 35);   // 18:05 in Asia/Kolkata

// ---- a stand-in for Supabase's REST API: tables in memory, enough of the query language for these jobs
function fakeSupabase(tables = {}) {
  const calls = [];
  const f = async (url, init) => {
    const u = new URL(url), table = u.pathname.split('/').pop(), rows = (tables[table] ||= []);
    const body = init.body ? JSON.parse(init.body) : undefined, prefer = init.headers.Prefer || '';
    calls.push({ method: init.method, table, query: u.search, body, key: init.headers.apikey, auth: init.headers.Authorization });
    const reply = (data, status = 200) => ({ ok: true, status, json: async () => data });
    if (init.method === 'POST') {
      for (const r of [].concat(body)) {
        const key = u.searchParams.get('on_conflict'), i = key ? rows.findIndex(x => x[key] === r[key]) : -1;
        if (i < 0) rows.push({ ...r, ...(table === 'feedback' || table === 'usage' ? { id: rows.length + 1 } : {}) });
        else if (prefer.includes('merge-duplicates')) rows[i] = { ...rows[i], ...r };
      }
      return reply(null, 204);
    }
    let out = rows;
    for (const [k, v] of u.searchParams) {
      if (v.startsWith('eq.')) out = out.filter(r => String(r[k]) === v.slice(3));
      else if (v.startsWith('in.(')) { const ids = v.slice(4, -1).split(',').map(s => s.replace(/"/g, '')); out = out.filter(r => ids.includes(r[k])); }
    }
    if (init.method === 'DELETE') { tables[table] = rows.filter(r => !out.includes(r)); return reply(null, 204); }
    const from = +(u.searchParams.get('offset') || 0), n = +(u.searchParams.get('limit') || 1000);
    return reply(out.slice(from, from + n));
  };
  return { tables, calls, api: supabaseApi({ url: 'https://x.supabase.co/', key: 'service-key', fetch: f }) };
}

// ---- a stand-in for Firestore (admin): collections of documents, with subcollections under paths
function fakeFirestore(data) {
  const snap = (path, d) => ({ id: path.split('/').pop(), exists: d !== undefined, data: () => d, get: k => d?.[k], ref: ref(path) });
  const ref = path => ({
    path, parent: { parent: path.split('/').length >= 4 ? { id: path.split('/').at(-3) } : null },
    get: async () => snap(path, data[path]),
    collection: name => col(`${path}/${name}`),
  });
  const col = prefix => ({
    doc: id => ref(`${prefix}/${id}`),
    get: async () => ({ docs: Object.keys(data).filter(p => p.startsWith(prefix + '/') && p.split('/').length === prefix.split('/').length + 1).map(p => snap(p, data[p])) }),
  });
  return {
    collection: name => col(name),
    collectionGroup: name => ({ get: async () => ({ docs: Object.keys(data).filter(p => p.split('/').at(-2) === name).map(p => snap(p, data[p])) }) }),
  };
}

test('the service key goes with every request, and the address is tidied', async () => {
  const s = fakeSupabase({ board: [{ uid: 'a' }] });
  assert.deepEqual(await s.api('board?select=uid'), [{ uid: 'a' }]);
  assert.equal(s.calls[0].key, 'service-key');
  assert.equal(s.calls[0].auth, 'Bearer service-key');
  assert.equal(supabaseConfigured({ SUPABASE_URL: 'x', SUPABASE_SERVICE_KEY: 'y' }), true);
  assert.equal(supabaseConfigured({ SUPABASE_URL: 'x' }), false);
});

test('a refusal from Supabase stops the job with the reason', async () => {
  const api = supabaseApi({ url: 'https://x.supabase.co', key: 'k', fetch: async () => ({ ok: false, status: 401, json: async () => ({ message: 'Invalid API key' }) }) });
  await assert.rejects(api('board'), /failed \(401\).*Invalid API key/);
});

test('batches and paged reads', async () => {
  assert.deepEqual(batches([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  const s = fakeSupabase({ usage: Array.from({ length: 25 }, (_, i) => ({ id: i })) });
  assert.equal((await readAll(s.api, 'usage?select=id', 10)).length, 25);
  assert.equal(s.calls.length, 3);
});

test('the reminder job reads Supabase in three requests and sends what is due', async () => {
  const doc = { quests: [{ id: 'q1', title: 'Call mum', due: '2026-10-20', time: '18:05', tier: 0 }], settings: {} };
  const s = fakeSupabase({
    push_subs: [{ uid: 'u1', endpoint: 'https://push.example/1', keys: { auth: 'a' } }, { uid: 'u2', endpoint: 'https://push.example/2', keys: {} }],
    user_data: [{ uid: 'u1', z: true, tz: 'Asia/Kolkata', data: packed(doc).toString('base64') }],
    push_state: [{ uid: 'u2', sent: ['old'] }],
  });
  const store = await supabaseStore({ api: s.api });
  assert.equal(s.calls.length, 3);
  const pushed = [];
  const out = await runJob(store, { now: NOW, send: async (sub, payload) => { pushed.push([sub.endpoint, payload.title]); } });
  assert.deepEqual(pushed, [['https://push.example/1', 'Due now: Call mum']]);
  assert.deepEqual(out, { sent: 1, failed: 0, peopleWithNothingDue: 1 });
  assert.deepEqual(s.tables.push_state.find(r => r.uid === 'u1').sent, ['now-q1-2026-10-20-18:05']);
  // the next run sends nothing twice
  const again = await runJob(await supabaseStore({ api: s.api }), { now: NOW, send: async () => { throw new Error('sent twice'); } });
  assert.equal(again.sent, 0);
});

test('a push address that no longer works is removed', async () => {
  const doc = { quests: [{ id: 'q1', title: 'Call mum', due: '2026-10-20', time: '18:05' }] };
  const s = fakeSupabase({ push_subs: [{ uid: 'u1', endpoint: 'https://push.example/gone', keys: {} }], user_data: [{ uid: 'u1', z: true, tz: 'Asia/Kolkata', data: packed(doc).toString('base64') }] });
  await runJob(await supabaseStore({ api: s.api }), { now: NOW, send: async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); } });
  assert.deepEqual(s.tables.push_subs, []);
});

test('a person\'s data is copied byte for byte, and checked before it is written', () => {
  const doc = { quests: [{ id: 'a', title: 'मोची ✓' }], settings: { target: 30 } };
  const bytes = packed(doc), half = Math.floor(bytes.length / 2);
  const row = userRow('u1', { rev: 12, chunks: 2, z: true, tz: 'Asia/Kolkata', updatedAt: NOW }, [bytes.subarray(0, half), bytes.subarray(half)]);
  assert.equal(row.rev, 12);
  assert.equal(row.tz, 'Asia/Kolkata');
  assert.equal(row.updated_at, new Date(NOW).toISOString());
  assert.deepEqual(decodeData(row.data, row.z), doc);
  assert.equal(userRow('u2', { rev: 0 }, []), null);                        // never saved anything
  assert.throws(() => userRow('u3', { rev: 2, chunks: 1, z: true }, [Buffer.from('not deflated')]));
  // saved by a browser that couldn't compress
  assert.deepEqual(decodeData(userRow('u4', { rev: 1, chunks: 1, z: false }, [Buffer.from(JSON.stringify(doc))]).data, false), doc);
});

test('board, profile, push and usage rows', () => {
  assert.deepEqual(boardRow('u1', { name: 'Asha', exp: 500, season: 3, seasonExp: 100, bank: 12.5, hidden: false, updated: ts(NOW), past: { 2: 80 } }),
    { uid: 'u1', name: 'Asha', exp: 500, season: 3, season_exp: 100, bank: 12.5, hidden: false, past: { 2: 80 }, updated_at: new Date(NOW).toISOString() });
  assert.equal(boardRow('_snapshot', { hidden: true, rows: [] }), null);
  assert.equal(boardRow('u2', { name: '', exp: 40, seasonExp: 90, hidden: true, updated: ts(NOW) }).season_exp, 40);
  const p = profileRow('u1', { name: 'Asha', totalExp: 9, public: true, updated: ts(NOW) });
  assert.deepEqual(p.data, { name: 'Asha', totalExp: 9 });
  assert.equal(profileRow('u2', { name: 'x', public: false }), null);
  assert.deepEqual(pushSubRow('u1', { endpoint: 'https://p/1', keys: { auth: 'a' }, updated: ts(NOW) }).keys, { auth: 'a' });
  assert.equal(pushSubRow('u1', {}), null);
  assert.deepEqual(pushStateRow('u1', { sent: ['a', 'b'] }).sent, ['a', 'b']);
  assert.equal(usageRow({ day: 'nope', dev: 'phone', v: {} }), null);
  assert.equal(usageRow({ day: '2026-11-10', dev: 'phone', v: { home: [1, 2, 3] }, at: ts(NOW) }).at, new Date(NOW).toISOString());
  assert.equal(feedbackRow({ reason: 'x'.repeat(100), note: 'bye' }).reason.length, 60);
});

const firestoreData = () => {
  const doc = { quests: [{ id: 'a', title: 'One' }] }, bytes = packed(doc);
  return {
    'taskflowUsers/u1': { rev: 5, chunks: 1, z: true, tz: 'Asia/Kolkata', updatedAt: NOW },
    'taskflowUsers/u1/chunks/0': { b: bytes },
    'taskflowUsers/u1/push/sub': { endpoint: 'https://p/1', keys: { auth: 'a' }, updated: ts(NOW) },
    'taskflowUsers/u1/push/state': { sent: ['k1'] },
    'taskflowUsers/u1/share/open': { quests: [] },
    'taskflowUsers/u2': { rev: 0 },
    'taskflowUsers/u3': { rev: 2, chunks: 1, z: true },
    'taskflowUsers/u3/chunks/0': { b: Buffer.from('broken') },
    'taskflowBoard/u1': { name: 'Asha', exp: 500, season: 3, seasonExp: 100, bank: 0, hidden: false, updated: ts(NOW) },
    'taskflowBoard/_snapshot': { hidden: true, rows: [] },
    'taskflowProfiles/u1': { name: 'Asha', public: true, updated: ts(NOW) },
    'taskflowFeedback/f1': { kind: 'account-deleted', reason: 'busy', note: '', at: ts(NOW) },
    'levernUsage/x1': { day: '2026-10-19', dev: 'phone', v: { home: [1, 2, 3] }, a: {}, at: ts(NOW) },
  };
};

test('a dry run counts everything and writes nothing', async () => {
  const s = fakeSupabase(), db = fakeFirestore(firestoreData());
  const out = await migrate(db, s.api, { dry: true, log: () => {} });
  assert.deepEqual([out.users, out.usersEmpty, out.usersUnreadable, out.board, out.profiles, out.pushSubs, out.pushState, out.feedback, out.usage], [1, 1, ['u3'], 1, 1, 1, 1, 1, 1]);
  assert.equal(s.calls.filter(c => c.method !== 'GET').length, 0);
});

test('the copy moves every table, and a second run changes nothing', async () => {
  const s = fakeSupabase(), data = firestoreData(), db = fakeFirestore(data);
  await migrate(db, s.api, { log: () => {} });
  assert.deepEqual(decodeData(s.tables.user_data[0].data, true), { quests: [{ id: 'a', title: 'One' }] });
  assert.equal(s.tables.user_data[0].rev, 5);
  assert.deepEqual(s.tables.board.map(r => r.uid), ['u1']);                 // the snapshot is not an entry
  assert.equal(s.tables.profiles.length + s.tables.push_subs.length + s.tables.push_state.length + s.tables.feedback.length + s.tables.usage.length, 5);

  // the app has switched and u1 kept working: Supabase is now ahead of the old Firestore copy
  s.tables.user_data[0] = { ...s.tables.user_data[0], rev: 9, data: 'newer' };
  const out = await migrate(db, s.api, { log: () => {} });
  assert.equal(s.tables.user_data[0].data, 'newer');
  assert.equal(s.tables.user_data.length, 1);
  assert.deepEqual(out.skipped, ['feedback', 'usage']);
  assert.equal(s.tables.usage.length, 1);
  // --force copies over what is there
  await migrate(db, s.api, { force: true, log: () => {} });
  assert.equal(s.tables.user_data[0].rev, 5);
});

test('verify finds anyone missing or behind', async () => {
  const s = fakeSupabase(), data = firestoreData();
  delete data['taskflowUsers/u3']; delete data['taskflowUsers/u3/chunks/0'];
  const db = fakeFirestore(data);
  assert.equal((await verify(db, s.api, { log: () => {} })).clean, false);
  await migrate(db, s.api, { log: () => {} });
  assert.deepEqual(await verify(db, s.api, { log: () => {} }), { ok: 1, missing: [], behind: [], boardMissing: [], clean: true });
  s.tables.user_data[0].rev = 4;
  assert.deepEqual((await verify(db, s.api, { log: () => {} })).behind, ['u1']);
});
