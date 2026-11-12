// The server functions (supabase/functions): sign-in token check, Stripe signature and events, and the four
// handlers, with stand-ins for the database, Stripe and the clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyFirebaseToken, googleKeys, forgetKeys, bearer } from '../../supabase/functions/_shared/firebase-auth.js';
import { form, hmacHex, verifyStripeSignature, entitlementFromEvent, stripeClient } from '../../supabase/functions/_shared/stripe.js';
import { billingCheckout, billingPortal, stripeWebhook, boardSync, cors } from '../../supabase/functions/_shared/handlers.js';
import { serviceDb } from '../../supabase/functions/_shared/deps.js';
import { computeEntry, nextEntry, carryPast } from '../js/boardserver.js';
import { packBytes, unpackBytes, toB64, fromB64 } from '../js/pack.js';
import { summary, seasonExp, seasonOf } from '../js/stats.js';

const PROJECT = 'taskflow-dailytracker', NOW = Date.UTC(2026, 10, 12, 10);
const b64url = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

// a signing key of our own, standing in for Google's
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'key-1' };
async function token(claims = {}, { kid = 'key-1', alg = 'RS256', key = pair.privateKey } = {}) {
  const secs = Math.floor(NOW / 1000);
  const body = `${b64url({ alg, kid, typ: 'JWT' })}.${b64url({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'u1', iat: secs - 60, exp: secs + 3000, email: 'pat@acme.com', email_verified: true, ...claims })}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body));
  return `${body}.${Buffer.from(sig).toString('base64url')}`;
}
const check = (t, opts = {}) => verifyFirebaseToken(t, { projectId: PROJECT, keys: [jwk], now: NOW, ...opts });

test('a real sign-in token is accepted and gives the account', async () => {
  const c = await check(await token());
  assert.deepEqual([c.sub, c.email, c.email_verified], ['u1', 'pat@acme.com', true]);
});

test('tokens that are expired, for another project, unsigned or tampered with are refused', async () => {
  const secs = Math.floor(NOW / 1000);
  await assert.rejects(check(await token({ exp: secs - 1 })), /expired/);
  await assert.rejects(check(await token({ aud: 'other-project' })), /another project/);
  await assert.rejects(check(await token({ iss: 'https://securetoken.google.com/other' })), /another project/);
  await assert.rejects(check(await token({ sub: '' })), /no account/);
  await assert.rejects(check(await token({ iat: secs + 4000 })), /future/);
  await assert.rejects(check(await token({}, { kid: 'unknown' })), /unknown key/);
  await assert.rejects(check('abc'), /not a sign-in token/);
  await assert.rejects(check(''), /not a sign-in token/);
  // "none" algorithm, and a body changed after signing
  await assert.rejects(check(`${b64url({ alg: 'none', kid: 'key-1' })}.${b64url({ aud: PROJECT, sub: 'admin' })}.`), /not a sign-in token/);
  const [h, , s] = (await token()).split('.');
  const forged = `${h}.${b64url({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'someone-else', iat: secs - 60, exp: secs + 3000 })}.${s}`;
  await assert.rejects(check(forged), /signature is wrong/);
  // signed by someone else's key under our key id
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  await assert.rejects(check(await token({}, { key: other.privateKey })), /signature is wrong/);
  assert.equal((await check(await token()).catch(e => e)).status, undefined);
  assert.equal((await check('abc').catch(e => e)).status, 401);
});

test("Google's keys are fetched once and kept", async () => {
  forgetKeys();
  let calls = 0; const f = async () => { calls++; return { ok: true, json: async () => ({ keys: [jwk] }) }; };
  assert.equal((await googleKeys(f, NOW))[0].kid, 'key-1');
  await googleKeys(f, NOW + 60000);
  assert.equal(calls, 1);
  await googleKeys(f, NOW + 2 * 3600000);
  assert.equal(calls, 2);
  forgetKeys();
  assert.equal(bearer(new Request('https://x', { headers: { authorization: 'Bearer abc.def' } })), 'abc.def');
  assert.equal(bearer(new Request('https://x')), '');
});

test('Stripe parameters are written the way its API reads them', () => {
  assert.equal(form({ mode: 'subscription', line_items: [{ price: 'price_1', quantity: 1 }], metadata: { uid: 'a b' }, skip: undefined }),
    'mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5Buid%5D=a%20b');
});

test('a webhook is trusted only with our signature, and only for five minutes', async () => {
  const body = '{"id":"evt_1"}', t = Math.floor(NOW / 1000), sig = await hmacHex('whsec_x', `${t}.${body}`);
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_x', NOW), true);
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=deadbeef,v1=${sig}`, 'whsec_x', NOW), true);   // during a secret change Stripe sends two
  assert.equal(await verifyStripeSignature(body + ' ', `t=${t},v1=${sig}`, 'whsec_x', NOW), false);
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_other', NOW), false);
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_x', NOW + 6 * 60000), false);  // sent again later
  assert.equal(await verifyStripeSignature(body, '', 'whsec_x', NOW), false);
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=${sig}`, '', NOW), false);
});

test('what each Stripe event means for Plus', () => {
  const sub = (status, extra = {}) => ({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'cus_1', status, current_period_end: 1800000000, metadata: { uid: 'u1' }, ...extra } } });
  assert.deepEqual(entitlementFromEvent({ type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1', customer: 'cus_1', client_reference_id: 'u1' } } }),
    { uid: 'u1', customer: 'cus_1', subscription: 'sub_1', status: 'active', periodEnd: undefined });
  assert.equal(entitlementFromEvent({ type: 'checkout.session.completed', data: { object: { mode: 'payment' } } }), null);
  assert.deepEqual(entitlementFromEvent(sub('active')), { uid: 'u1', customer: 'cus_1', subscription: 'sub_1', status: 'active', periodEnd: new Date(1800000000000).toISOString() });
  assert.equal(entitlementFromEvent(sub('past_due')).status, 'past_due');
  assert.equal(entitlementFromEvent(sub('unpaid')).status, 'canceled');
  assert.equal(entitlementFromEvent(sub('incomplete')), null);
  assert.equal(entitlementFromEvent({ ...sub('active'), type: 'customer.subscription.deleted' }).status, 'canceled');
  // newer Stripe versions: the period is on the item
  assert.equal(entitlementFromEvent(sub('active', { current_period_end: undefined, items: { data: [{ current_period_end: 1800000500 }] } })).periodEnd, new Date(1800000500000).toISOString());
  // set to cancel at the end of the period: still on until then
  assert.equal(entitlementFromEvent(sub('active', { cancel_at: 1799999000 })).periodEnd, new Date(1799999000000).toISOString());
  assert.equal(entitlementFromEvent({ type: 'invoice.paid', data: { object: {} } }), null);
  assert.equal(entitlementFromEvent(sub('active', { metadata: {} })).uid, undefined);
});

// ---- stand-ins for the handlers
function fakeDb(tables = {}) {
  const calls = [];
  const f = async (url, init) => {
    const u = new URL(url), table = u.pathname.split('/').pop(), rows = (tables[table] ||= []);
    const body = init.body ? JSON.parse(init.body) : undefined, prefer = init.headers.Prefer || '';
    calls.push({ method: init.method, table, body });
    let hit = rows;
    for (const [k, v] of u.searchParams) if (v.startsWith('eq.')) hit = hit.filter(r => String(r[k]) === v.slice(3));
    const out = (data, status = 200) => ({ ok: true, status, json: async () => data });
    if (init.method === 'POST') {
      const key = u.searchParams.get('on_conflict'), i = key ? rows.findIndex(r => r[key] === body[key]) : -1, added = [];
      if (i < 0) { rows.push(body); added.push(body); } else if (prefer.includes('merge-duplicates')) { rows[i] = { ...rows[i], ...body }; added.push(rows[i]); }
      return prefer.includes('return=representation') ? out(added, 201) : out(null, 204);
    }
    if (init.method === 'PATCH') { hit.forEach(r => Object.assign(r, body)); return out(null, 204); }
    if (init.method === 'DELETE') { tables[table] = rows.filter(r => !hit.includes(r)); return out(null, 204); }
    return out(hit);
  };
  return { tables, calls, db: serviceDb({ url: 'https://x.supabase.co', key: 'service', fetch: f }) };
}
const ENV = { SITE_URL: 'https://getlevern.web.app/', STRIPE_SECRET_KEY: 'sk_test', STRIPE_PRICE_ID: 'price_1', STRIPE_WEBHOOK_SECRET: 'whsec_x' };
const post = (headers = {}, body) => new Request('https://x.supabase.co/functions/v1/f', { method: 'POST', headers: { origin: 'https://getlevern.web.app', ...headers }, body });
const verify = async t => { if (t !== 'good') throw Object.assign(new Error('not a sign-in token'), { status: 401 }); return { sub: 'u1', email: 'pat@acme.com' }; };
const stripeStub = () => { const calls = []; const fn = async (path, params) => { calls.push({ path, params }); return { url: `https://stripe.test/${path}` }; }; fn.calls = calls; return fn; };

test('functions answer only the app, only POST, only when signed in', async () => {
  const d = fakeDb(), deps = { env: ENV, db: d.db, stripe: stripeStub(), verify };
  assert.equal((await billingCheckout(post({ authorization: 'Bearer bad' }), deps)).status, 401);
  assert.equal((await billingCheckout(post({}), deps)).status, 401);
  assert.equal((await billingCheckout(new Request('https://x/f', { method: 'GET' }), deps)).status, 405);
  const pre = await billingCheckout(new Request('https://x/f', { method: 'OPTIONS', headers: { origin: 'https://getlevern.web.app' } }), deps);
  assert.deepEqual([pre.status, pre.headers.get('access-control-allow-origin')], [204, 'https://getlevern.web.app']);
  assert.equal(cors(new Request('https://x', { headers: { origin: 'https://evil.example' } }), ENV)['Access-Control-Allow-Origin'], undefined);
  assert.equal(cors(new Request('https://x', { headers: { origin: 'http://localhost:5190' } }), { ...ENV, ALLOWED_ORIGINS: 'https://getlevern.web.app, http://localhost:5190' })['Access-Control-Allow-Origin'], 'http://localhost:5190');
});

test('checkout: a new subscriber is sent to Stripe with their account attached', async () => {
  const d = fakeDb(), stripe = stripeStub();
  const r = await billingCheckout(post({ authorization: 'Bearer good' }), { env: ENV, db: d.db, stripe, verify });
  assert.deepEqual(await r.json(), { url: 'https://stripe.test/checkout/sessions' });
  const p = stripe.calls[0].params;
  assert.deepEqual([p.mode, p.line_items[0].price, p.client_reference_id, p.customer_email, p.metadata.uid, p.subscription_data.metadata.uid], ['subscription', 'price_1', 'u1', 'pat@acme.com', 'u1', 'u1']);
  assert.equal(p.success_url, 'https://getlevern.web.app/#/plus?done=1');
});

test('checkout: someone who already pays is not charged twice; a returning one keeps their customer', async () => {
  let d = fakeDb({ entitlements: [{ uid: 'u1', status: 'active', source: 'stripe', stripe_customer: 'cus_1' }] });
  let r = await billingCheckout(post({ authorization: 'Bearer good' }), { env: ENV, db: d.db, stripe: stripeStub(), verify });
  assert.equal(r.status, 409);
  d = fakeDb({ entitlements: [{ uid: 'u1', status: 'canceled', source: 'stripe', stripe_customer: 'cus_1' }] });
  const stripe = stripeStub();
  r = await billingCheckout(post({ authorization: 'Bearer good' }), { env: ENV, db: d.db, stripe, verify });
  assert.equal(r.status, 200);
  assert.deepEqual([stripe.calls[0].params.customer, stripe.calls[0].params.customer_email], ['cus_1', undefined]);
  // not set up yet: says so instead of failing oddly
  r = await billingCheckout(post({ authorization: 'Bearer good' }), { env: { SITE_URL: 'https://getlevern.web.app' }, db: d.db, stripe, verify });
  assert.deepEqual([r.status, (await r.json()).error], [503, 'STRIPE_SECRET_KEY is not set']);
});

test('portal: only for someone with a subscription', async () => {
  let d = fakeDb();
  assert.equal((await billingPortal(post({ authorization: 'Bearer good' }), { env: ENV, db: d.db, stripe: stripeStub(), verify })).status, 404);
  d = fakeDb({ entitlements: [{ uid: 'u1', stripe_customer: 'cus_1' }] });
  const stripe = stripeStub();
  assert.deepEqual(await (await billingPortal(post({ authorization: 'Bearer good' }), { env: ENV, db: d.db, stripe, verify })).json(), { url: 'https://stripe.test/billing_portal/sessions' });
  assert.deepEqual(stripe.calls[0].params, { customer: 'cus_1', return_url: 'https://getlevern.web.app/#/plus' });
});

async function hook(d, event, { secret = 'whsec_x', at = NOW } = {}) {
  const body = JSON.stringify(event), t = Math.floor(at / 1000);
  const r = await stripeWebhook(post({ 'stripe-signature': `t=${t},v1=${await hmacHex(secret, `${t}.${body}`)}` }, body), { env: ENV, db: d.db, now: () => NOW });
  return { ...(await r.json()), http: r.status };
}
test('webhook: a subscription turns Plus on, renews it and ends it; nothing is applied twice', async () => {
  const d = fakeDb();
  assert.equal((await hook(d, { id: 'evt_0', type: 'x' }, { secret: 'whsec_forged' })).http, 400);
  assert.equal(d.calls.length, 0);                                                    // an unsigned event never reaches the database
  let r = await hook(d, { id: 'evt_1', type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1', customer: 'cus_1', client_reference_id: 'u1' } } });
  assert.deepEqual([r.http, r.uid, r.status, d.tables.entitlements[0].status], [200, 'u1', 'active', 'active']);
  assert.equal((await hook(d, { id: 'evt_1', type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1', customer: 'cus_1', client_reference_id: 'u1' } } })).duplicate, true);
  // a renewal that doesn't carry the account id is matched by its Stripe customer
  await hook(d, { id: 'evt_2', type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: 1800000000, metadata: {} } } });
  assert.equal(d.tables.entitlements[0].period_end, new Date(1800000000000).toISOString());
  await hook(d, { id: 'evt_3', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled', current_period_end: 1800000000, metadata: {} } } });
  assert.deepEqual([d.tables.entitlements.length, d.tables.entitlements[0].status, d.tables.entitlements[0].period_end], [1, 'canceled', new Date(1800000000000).toISOString()]);
  assert.equal((await hook(d, { id: 'evt_4', type: 'invoice.paid', data: { object: {} } })).ignored, 'invoice.paid');
  assert.equal((await hook(d, { id: 'evt_5', type: 'customer.subscription.updated', data: { object: { id: 'sub_9', customer: 'cus_unknown', status: 'active', metadata: {} } } })).unmatched, true);
});

test('the server works out the same EXP as the app does', async () => {
  const day = d => Date.UTC(2026, 10, d, 9);
  const doc = { settings: { target: 3 }, quests: [], sessions: [{ at: day(11), minutes: 50 }],
    history: [1, 2, 3, 4].map(i => ({ id: 'h' + i, doneAt: day(11) + i * 60000, tier: 1 })).concat([{ id: 'h9', doneAt: day(1), tier: 2 }]) };
  const got = computeEntry(doc, NOW), season = seasonOf(NOW);
  assert.equal(got.exp, summary(doc.history, doc.sessions, 3, new Date(NOW), []).exp);
  assert.equal(got.seasonExp, seasonExp(doc.history, doc.sessions, 3, season, []));
  assert.equal(got.season, season);
  assert.ok(got.exp > 0 && got.seasonExp <= got.exp);
  assert.deepEqual(computeEntry(null, NOW), { exp: 0, season, seasonExp: 0 });
  assert.deepEqual(computeEntry({ history: 'nonsense' }, NOW).exp >= 0, true);
});

test('moving to a new season keeps the old score, and an unchanged entry is not rewritten', () => {
  assert.deepEqual(carryPast({ season: 2, seasonExp: 80, past: { 1: 40 } }, 3), { 1: 40, 2: 80 });
  assert.deepEqual(carryPast({ season: 3, seasonExp: 80, past: { 1: 40 } }, 3), { 1: 40 });
  const old = { exp: 500, season: 2, seasonExp: 80, past: {} };
  assert.deepEqual(nextEntry(old, { exp: 510, season: 3, seasonExp: 10 }), { exp: 510, season: 3, seasonExp: 10, past: { 2: 80 }, changed: true });
  assert.equal(nextEntry({ exp: 510, season: 3, seasonExp: 10, past: { 2: 80 } }, { exp: 510, season: 3, seasonExp: 10 }).changed, false);
  assert.equal(nextEntry(null, { exp: 1, season: 3, seasonExp: 1 }).changed, true);
});

test('board-sync writes the worked-out EXP for someone on the board, whatever the app claims', async () => {
  const doc = { settings: { target: 3 }, quests: [], sessions: [], history: [1, 2, 3].map(i => ({ id: 'h' + i, doneAt: NOW - i * 3600000, tier: 1 })) };
  const { bytes, z } = await packBytes(doc), want = computeEntry(doc, NOW);
  const d = fakeDb({ user_data: [{ uid: 'u1', z, data: toB64(bytes) }], board: [{ uid: 'u1', name: 'Pat', exp: 999999, season: want.season, season_exp: 5000, past: {}, hidden: false }] });
  const deps = { env: ENV, db: d.db, verify, computeEntry, nextEntry, unpack: (data, zz) => unpackBytes(fromB64(data), zz), now: () => NOW };
  const r = await (await boardSync(post({ authorization: 'Bearer good' }), deps)).json();
  assert.deepEqual([r.onBoard, r.exp, r.seasonExp, r.changed], [true, want.exp, want.seasonExp, true]);
  assert.deepEqual([d.tables.board[0].exp, d.tables.board[0].season_exp, d.tables.board[0].name], [want.exp, want.seasonExp, 'Pat']);
  const writes = d.calls.filter(c => c.method === 'PATCH').length;
  assert.equal((await (await boardSync(post({ authorization: 'Bearer good' }), deps)).json()).changed, false);
  assert.equal(d.calls.filter(c => c.method === 'PATCH').length, writes);             // nothing new: nothing written
});

test('board-sync never puts someone on the board who is not on it', async () => {
  const deps = d => ({ env: ENV, db: d.db, verify, computeEntry, nextEntry, unpack: async () => ({}), now: () => NOW });
  let d = fakeDb({ user_data: [{ uid: 'u1', z: false, data: '' }] });
  assert.deepEqual(await (await boardSync(post({ authorization: 'Bearer good' }), deps(d))).json(), { onBoard: false });
  d = fakeDb({ board: [{ uid: 'u1', exp: 5, season: 1, season_exp: 5, hidden: true }] });
  assert.deepEqual(await (await boardSync(post({ authorization: 'Bearer good' }), deps(d))).json(), { onBoard: false });
  assert.equal(d.calls.some(c => c.method !== 'GET'), false);
  assert.equal((await boardSync(post({}), deps(d))).status, 401);
});

test('the Stripe client sends the secret key and reports Stripe\'s own error', async () => {
  let seen;
  const ok = stripeClient({ secret: 'sk_test', fetch: async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ url: 'u' }) }; } });
  await ok('checkout/sessions', { mode: 'subscription' });
  assert.deepEqual([seen.url, seen.init.method, seen.init.headers.Authorization, seen.init.body], ['https://api.stripe.com/v1/checkout/sessions', 'POST', 'Bearer sk_test', 'mode=subscription']);
  const bad = stripeClient({ secret: 'sk', fetch: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'No such price' } }) }) });
  await assert.rejects(bad('checkout/sessions', {}), e => e.status === 502 && /No such price/.test(e.message));
});
