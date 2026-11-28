// Stripe, without a library: the three calls Levern makes, the check that a webhook really came from Stripe,
// and what a webhook event means for someone's Plus. Plain JavaScript with fetch and Web Crypto.
const API = 'https://api.stripe.com/v1/';

// { a: 1, b: { c: 2 }, d: [{ e: 3 }] } → a=1&b[c]=2&d[0][e]=3 (how Stripe's API takes its parameters)
export function form(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') out.push(form(v, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.filter(Boolean).join('&');
}

export function stripeClient({ secret, fetch: f = fetch }) {
  return async function stripe(path, params) {
    const r = await f(API + path, {
      method: params ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${secret}`, ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: params ? form(params) : undefined,
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.error?.message || `Stripe error ${r.status}`), { status: 502 });
    return data;
  };
}

const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
export async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// Stripe signs each webhook: "t=<time>,v1=<hmac of 'time.body'>". True only for a body signed with our secret
// in the last five minutes (so a captured request can't be sent again later).
export async function verifyStripeSignature(body, header, secret, now = Date.now(), toleranceSecs = 300) {
  const parts = Object.fromEntries(String(header || '').split(',').map(p => p.trim().split('=')).filter(p => p.length === 2).map(([k, v]) => [k, v]));
  const all = String(header || '').split(',').map(p => p.trim()).filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  const t = Number(parts.t);
  if (!secret || !t || !all.length) return false;
  if (Math.abs(Math.floor(now / 1000) - t) > toleranceSecs) return false;
  const want = await hmacHex(secret, `${t}.${body}`);
  return all.some(sig => same(sig, want));
}

const STATUS = { active: 'active', trialing: 'trialing', past_due: 'past_due', canceled: 'canceled', unpaid: 'canceled', incomplete_expired: 'canceled', paused: 'canceled' };
const when = secs => (secs ? new Date(secs * 1000).toISOString() : null);

// What an event means: null (nothing to do), or
//   { uid?, customer, subscription, status, periodEnd }   uid is missing when the event doesn't carry it:
//   the webhook then finds the account by its Stripe customer.
export function entitlementFromEvent(event) {
  const o = event?.data?.object;
  if (!o) return null;
  if (event.type === 'checkout.session.completed') {
    if (o.mode !== 'subscription' || !o.subscription) return null;
    return { uid: o.client_reference_id || o.metadata?.uid || undefined, customer: o.customer, subscription: o.subscription, status: 'active', periodEnd: undefined };
  }
  if (['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'].includes(event.type)) {
    const status = event.type.endsWith('deleted') ? 'canceled' : STATUS[o.status];
    if (!status) return null;   // "incomplete": the first payment hasn't gone through yet
    // newer Stripe versions keep the period on the subscription's item
    const end = o.current_period_end ?? o.items?.data?.[0]?.current_period_end;
    return { uid: o.metadata?.uid || undefined, customer: o.customer, subscription: o.id, status, periodEnd: when(o.cancel_at && status !== 'canceled' ? Math.min(o.cancel_at, end || o.cancel_at) : end) };
  }
  return null;
}
