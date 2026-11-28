// Levern Plus: whether this person has it, and the way in and out of the subscription. Paying happens on
// Stripe's pages (billing-checkout and billing-portal, supabase/functions); the Stripe webhook writes who
// has Plus, and the app only ever reads it (my_plan). Needs the Supabase backend and PLUS.enabled in config.js.
// The answer is remembered on the device so the app starts without waiting, and so Plus still works offline.
import { PLUS } from '../config.js';
import { onSupabase } from './remote.js';
import { rpc, fn } from './supa.js';
import * as account from './account.js';

const KEY = 'levern-plus';
const none = () => ({ plus: false, status: null, until: null, source: null, at: 0, uid: null });
const read = () => { try { return { ...none(), ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch (e) { return none(); } };
let plan = typeof localStorage !== 'undefined' ? read() : none();
const listeners = new Set();
export const onPlan = f => { listeners.add(f); return () => listeners.delete(f); };

export const available = () => !!PLUS?.enabled && onSupabase();
// The remembered answer is trusted for a while past its date (the app may be offline), never past what was
// paid for plus a few days, and never for another account.
export const OFFLINE_DAYS = 7;
export function stillPlus(p, uid, now = Date.now()) {
  if (!p?.plus || !uid || p.uid !== uid) return false;
  if (p.until && now > Date.parse(p.until) + 3 * 86400000) return false;
  return now - (p.at || 0) < OFFLINE_DAYS * 86400000;
}
export const isPlus = (now = Date.now()) => available() && stillPlus(plan, account.user()?.uid, now);
export const myPlan = () => plan;
// is this feature locked for the person? (false for everything while Plus is off)
export const locked = (feature, now = Date.now()) => available() && (PLUS.features || []).includes(feature) && !isPlus(now);

function keep(next) {
  plan = next;
  try { localStorage.setItem(KEY, JSON.stringify(plan)); } catch (e) {}
  listeners.forEach(f => f(plan));
}
// ask the server (on start, on sign-in, and after coming back from Stripe)
export async function refreshPlan() {
  const u = account.user();
  if (!available() || !u) { if (plan.plus || plan.uid) keep(none()); return plan; }
  try {
    const p = await rpc('my_plan');
    keep({ plus: !!p?.plus, status: p?.status || null, until: p?.until || null, source: p?.source || null, at: Date.now(), uid: u.uid });
  } catch (e) { /* offline: the remembered answer stands */ }
  return plan;
}
// both send the person to Stripe; they come back to #/plus
export async function startCheckout() { const r = await fn('billing-checkout'); if (!r?.url) throw new Error('Could not start the checkout.'); location.assign(r.url); }
export async function openPortal() { const r = await fn('billing-portal'); if (!r?.url) throw new Error('Could not open billing.'); location.assign(r.url); }

// how the plan reads on the Plus screen
export function planLine(p, now = Date.now()) {
  const day = p?.until ? new Date(p.until).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  if (!p?.plus) return p?.status === 'canceled' ? 'Your Plus has ended.' : '';
  if (p.source === 'grant') return day ? `Plus is on until ${day}, as a gift.` : 'Plus is on, as a gift.';
  if (p.status === 'canceled') return day ? `Cancelled. Plus stays on until ${day}.` : 'Cancelled.';
  if (p.status === 'past_due') return 'The last payment did not go through. Update your card to keep Plus.';
  if (p.status === 'trialing') return day ? `Free trial until ${day}.` : 'Free trial.';
  return day ? `Plus is on. Renews on ${day}.` : 'Plus is on.';
}

export function startPlus() {
  if (!available()) return;
  account.onAccount(() => refreshPlan());
  setTimeout(refreshPlan, 4000);   // after start-up, out of the way of the account sync
}
