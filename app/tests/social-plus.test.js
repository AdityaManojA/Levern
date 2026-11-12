// Friends, guilds, Plus and the admin screen: the parts that decide things, without a server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configure } from '../js/supa.js';
import * as social from '../js/social.js';
import { stillPlus, planLine, OFFLINE_DAYS } from '../js/plus.js';
import { tiles, megabytes } from '../js/views/admin.js';
import { fn } from '../js/supa.js';

const DAY = 86400000, NOW = Date.UTC(2026, 10, 12, 10);

test('server answers read as plain sentences', () => {
  assert.equal(social.said('pending'), 'Request sent.');
  assert.equal(social.said('full'), 'Your friends list is full.');
  assert.equal(social.said('full', true), 'That guild is full.');
  assert.match(social.said('no-such-code', true), /No guild has that code/);
  assert.equal(social.said('something-new'), 'That did not work. Try again.');
});

test('invite links and codes', () => {
  assert.equal(social.inviteLink('ab/c d', 'https://getlevern.web.app/'), 'https://getlevern.web.app/#/friends?add=ab%2Fc%20d');
  assert.equal(social.tidyCode(' abcd-2345 '), 'ABCD2345');
  assert.equal(social.validCode('ABCD2345'), true);
  assert.equal(social.validCode('ABCD234'), false);
  assert.equal(social.validCode('ABCD2O45'), false);   // no look-alike letters in codes
  assert.equal(social.tidyGuildName('  Night    Owls  '), 'Night Owls');
  assert.equal(social.tidyGuildName('x'.repeat(40)).length, social.MAX_GUILD_NAME);
});

test('friends are sorted into friends, requests to answer, and requests sent', () => {
  const got = social.splitFriends([{ uid: 'a', status: 'accepted' }, { uid: 'b', status: 'pending', incoming: true }, { uid: 'c', status: 'pending', incoming: false }]);
  assert.deepEqual([got.friends.map(f => f.uid), got.incoming.map(f => f.uid), got.outgoing.map(f => f.uid)], [['a'], ['b'], ['c']]);
  assert.deepEqual(social.splitFriends(null), { friends: [], incoming: [], outgoing: [] });
});

test('a friends board ranks by this season, with me from this device and off-board people last', () => {
  const people = [
    { uid: 'a', name: 'Asha', onBoard: true, exp: 900, season: 3, seasonExp: 50 },
    { uid: 'b', name: 'Ravi', onBoard: true, exp: 2000, season: 2, seasonExp: 400 },   // last season's score doesn't count now
    { uid: 'c', name: '', onBoard: false, exp: 0, season: 0, seasonExp: 0 },
    { uid: 'me', name: 'Stale', onBoard: true, exp: 1, season: 3, seasonExp: 1 },      // the server's copy of me is replaced
  ];
  const rows = social.socialBoard(people, { uid: 'me', name: 'Me', exp: 700, seasonExp: 60 }, 3);
  assert.deepEqual(rows.map(r => [r.uid, r.seasonExp, r.me]), [['me', 60, true], ['a', 50, false], ['b', 0, false], ['c', 0, false]]);
  assert.equal(rows.at(-1).name, '');                     // someone off the board stays unnamed
  assert.equal(rows.filter(r => r.uid === 'me').length, 1);
  // not on the board myself: I'm left out, friends still show
  assert.deepEqual(social.socialBoard(people.slice(0, 2), null, 3).map(r => r.uid), ['a', 'b']);
  // ties go to all-time EXP
  assert.deepEqual(social.socialBoard([{ uid: 'x', onBoard: true, exp: 5, season: 3, seasonExp: 10 }, { uid: 'y', onBoard: true, exp: 9, season: 3, seasonExp: 10 }], null, 3).map(r => r.uid), ['y', 'x']);
});

test('a guild total counts this season, from members on the board', () => {
  assert.equal(social.guildTotal([{ onBoard: true, season: 3, seasonExp: 40 }, { onBoard: true, season: 2, seasonExp: 99 }, { onBoard: false, season: 3, seasonExp: 7 }], 3), 40);
  assert.equal(social.guildTotal(null, 3), 0);
});

test('Plus remembered on the device: mine only, for a week offline, never past what was paid for', () => {
  const p = { plus: true, uid: 'u1', at: NOW, until: new Date(NOW + 20 * DAY).toISOString() };
  assert.equal(stillPlus(p, 'u1', NOW), true);
  assert.equal(stillPlus(p, 'u2', NOW), false);                                  // someone else signed in on this device
  assert.equal(stillPlus(p, null, NOW), false);
  assert.equal(stillPlus(p, 'u1', NOW + (OFFLINE_DAYS - 1) * DAY), true);
  assert.equal(stillPlus(p, 'u1', NOW + (OFFLINE_DAYS + 1) * DAY), false);       // not checked for too long
  assert.equal(stillPlus({ ...p, until: new Date(NOW - 4 * DAY).toISOString() }, 'u1', NOW), false);
  assert.equal(stillPlus({ ...p, until: new Date(NOW - DAY).toISOString() }, 'u1', NOW), true);   // a late renewal: a few days' grace
  assert.equal(stillPlus({ ...p, until: null }, 'u1', NOW), true);
  assert.equal(stillPlus({ ...p, plus: false }, 'u1', NOW), false);
});

test('the plan reads clearly in each state', () => {
  const until = '2026-12-01T00:00:00Z';
  assert.match(planLine({ plus: true, status: 'active', until }), /^Plus is on\. Renews on /);
  assert.match(planLine({ plus: true, status: 'canceled', until }), /^Cancelled\. Plus stays on until /);
  assert.match(planLine({ plus: true, status: 'past_due', until }), /did not go through/);
  assert.match(planLine({ plus: true, status: 'trialing', until }), /^Free trial until /);
  assert.match(planLine({ plus: true, status: 'active', source: 'grant', until }), /as a gift/);
  assert.equal(planLine({ plus: false, status: 'canceled' }), 'Your Plus has ended.');
  assert.equal(planLine({ plus: false, status: null }), '');
  assert.equal(planLine(null), '');
});

test('admin tiles and sizes', () => {
  assert.equal(megabytes(1398102), 1);
  assert.equal(megabytes(0), 0);
  const t = tiles({ people: 200, new7: 12, active7: 50, active30: 120, onBoard: 40, banned: 1, plus: 10, friendships: 30, guilds: 4, push: 25, dataBytes: 13981013, profiles: 9 });
  assert.deepEqual(t[0], ['People', '200', '12 new this week']);
  assert.deepEqual(t[1], ['Active', '50', '7 days · 25% of everyone']);
  assert.deepEqual(t[4], ['Plus', '10', '5% of everyone']);
  assert.equal(t[7][1], '10 MB');
  assert.deepEqual(tiles(null), []);
  assert.equal(tiles({ people: 0, active7: 0, plus: 0 })[1][2], '7 days · 0% of everyone');
});

test('a server function is called with the key and the sign-in token, and its error message comes back', async () => {
  const calls = [];
  const answers = [{ ok: true, status: 200, body: { url: 'https://stripe.test/x' } }, { ok: false, status: 409, body: { error: 'You already have Levern Plus.' } }, { ok: false, status: 401, body: { error: 'token has expired' } }];
  configure({ url: 'https://x.supabase.co', key: 'pub', token: async () => 'tok', fetch: async (url, init) => { calls.push({ url, init }); const a = answers.shift(); return { ok: a.ok, status: a.status, json: async () => a.body }; } });
  assert.deepEqual(await fn('billing-checkout'), { url: 'https://stripe.test/x' });
  assert.deepEqual([calls[0].url, calls[0].init.method, calls[0].init.headers.apikey, calls[0].init.headers.Authorization], ['https://x.supabase.co/functions/v1/billing-checkout', 'POST', 'pub', 'Bearer tok']);
  await assert.rejects(fn('billing-checkout'), e => e.status === 409 && /already have/.test(e.message));
  await assert.rejects(fn('board-sync'), e => e.code === 'permission-denied');
});
