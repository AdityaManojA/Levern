// Levern's server functions, as plain functions of (request, deps) so they can be tested without a server:
//   billingCheckout   start a Levern Plus subscription: returns the Stripe Checkout address to send the person to
//   billingPortal     manage or cancel it: returns the Stripe customer portal address
//   stripeWebhook     Stripe tells us a subscription started, renewed, failed or ended
//   boardSync         work out the person's leaderboard EXP from their own synced data and write it
// deps: { env, db, stripe, verify, computeEntry, nextEntry, unpack, now }. The Deno entry files
// (../<name>/index.ts) build deps from the environment; the tests pass stand-ins.
import { bearer } from './firebase-auth.js';
import { verifyStripeSignature, entitlementFromEvent } from './stripe.js';

const q = v => encodeURIComponent(String(v));
const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

// browsers call these from the app's own address only
export function cors(req, env) {
  const origin = req.headers.get('origin') || '', allowed = String(env.ALLOWED_ORIGINS || env.SITE_URL || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' } : { Vary: 'Origin' };
}
// wraps a handler: preflight, POST only, errors as JSON with their status
export const serve = (handler, { signedIn = true } = {}) => async (req, deps) => {
  const headers = cors(req, deps.env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply(405, { error: 'POST only' }, headers);
  try {
    const user = signedIn ? await deps.verify(bearer(req)) : null;
    return reply(200, await handler(req, deps, user), headers);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    return reply(status, { error: status >= 500 && status !== 502 && status !== 503 ? 'Something went wrong.' : e.message }, headers);
  }
};
const need = (env, ...names) => { for (const n of names) if (!env[n]) throw Object.assign(new Error(`${n} is not set`), { status: 503 }); };
const site = env => String(env.SITE_URL || '').replace(/\/+$/, '');

/* ---------- Levern Plus ---------- */
export const billingCheckout = serve(async (req, { env, db, stripe }, user) => {
  need(env, 'STRIPE_SECRET_KEY', 'STRIPE_PRICE_ID', 'SITE_URL');
  const have = (await db(`entitlements?uid=eq.${q(user.sub)}&select=status,source,stripe_customer,period_end`))?.[0];
  if (have && have.source === 'stripe' && ['active', 'trialing', 'past_due'].includes(have.status)) throw Object.assign(new Error('You already have Levern Plus.'), { status: 409 });
  const session = await stripe('checkout/sessions', {
    mode: 'subscription',
    line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
    success_url: `${site(env)}/#/plus?done=1`, cancel_url: `${site(env)}/#/plus`,
    client_reference_id: user.sub,
    // an earlier customer is reused, so a returning subscriber keeps one billing history
    ...(have?.stripe_customer ? { customer: have.stripe_customer } : (user.email ? { customer_email: user.email } : {})),
    metadata: { uid: user.sub }, subscription_data: { metadata: { uid: user.sub } },
    allow_promotion_codes: true,
  });
  return { url: session.url };
});

export const billingPortal = serve(async (req, { env, db, stripe }, user) => {
  need(env, 'STRIPE_SECRET_KEY', 'SITE_URL');
  const have = (await db(`entitlements?uid=eq.${q(user.sub)}&select=stripe_customer`))?.[0];
  if (!have?.stripe_customer) throw Object.assign(new Error('There is no subscription to manage.'), { status: 404 });
  const session = await stripe('billing_portal/sessions', { customer: have.stripe_customer, return_url: `${site(env)}/#/plus` });
  return { url: session.url };
});

export const stripeWebhook = async (req, { env, db, now = Date.now }) => {
  if (req.method !== 'POST') return reply(405, { error: 'POST only' });
  const body = await req.text();
  if (!(await verifyStripeSignature(body, req.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET, now()))) return reply(400, { error: 'bad signature' });
  let event;
  try { event = JSON.parse(body); } catch (e) { return reply(400, { error: 'bad body' }); }
  try {
    const e = entitlementFromEvent(event);
    if (!e) return reply(200, { ok: true, ignored: event.type });
    // each event once: Stripe sends some more than once
    const first = await db('stripe_events?on_conflict=id', { method: 'POST', body: { id: event.id }, prefer: 'resolution=ignore-duplicates,return=representation' });
    if (!first?.length) return reply(200, { ok: true, duplicate: true });
    let uid = e.uid;
    if (!uid && e.customer) uid = (await db(`entitlements?stripe_customer=eq.${q(e.customer)}&select=uid`))?.[0]?.uid;
    if (!uid) return reply(200, { ok: true, unmatched: true });
    const row = { uid, plan: 'plus', status: e.status, source: 'stripe', stripe_customer: e.customer, stripe_subscription: e.subscription, updated_at: new Date(now()).toISOString(), ...(e.periodEnd !== undefined ? { period_end: e.periodEnd } : {}) };
    try { await db('entitlements?on_conflict=uid', { method: 'POST', body: row, prefer: 'resolution=merge-duplicates,return=minimal' }); }
    catch (err) { await db(`stripe_events?id=eq.${q(event.id)}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {}); throw err; }   // let Stripe's retry apply it
    return reply(200, { ok: true, uid, status: e.status });
  } catch (err) { console.error(err); return reply(500, { error: 'could not apply' }); }
};

/* ---------- leaderboard EXP, worked out here ---------- */
// Only for someone already on the board (joining, leaving and the name stay the app's): reads their synced
// data, runs the app's own EXP maths on it, and writes the numbers. In "server" board mode this is the only
// way EXP reaches the board.
export const boardSync = serve(async (req, { db, computeEntry, nextEntry, unpack, now = Date.now }, user) => {
  const uid = user.sub;
  const b = (await db(`board?uid=eq.${q(uid)}&select=exp,season,season_exp,past,hidden,updated_at`))?.[0];
  if (!b || b.hidden) return { onBoard: false };
  const old = { exp: b.exp, season: b.season, seasonExp: b.season_exp, past: b.past || {} };
  const data = (await db(`user_data?uid=eq.${q(uid)}&select=z,data`))?.[0];
  if (!data) return { onBoard: true, ...old, changed: false };
  const doc = await unpack(data.data, data.z);
  const next = nextEntry(old, computeEntry(doc, now()));
  if (next.changed) {
    await db(`board?uid=eq.${q(uid)}`, { method: 'PATCH', prefer: 'return=minimal',
      body: { exp: next.exp, season: next.season, season_exp: next.seasonExp, past: next.past, bank: 0, updated_at: new Date(now()).toISOString() } });
  }
  return { onBoard: true, exp: next.exp, season: next.season, seasonExp: next.seasonExp, past: next.past, changed: next.changed };
});
