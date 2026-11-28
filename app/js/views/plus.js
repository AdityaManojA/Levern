// Levern Plus (#/plus): what it is, whether you have it, and the buttons to subscribe or manage it. Paying
// and cancelling happen on Stripe's own pages; people come back here (#/plus?done=1 after paying).
import { PLUS } from '../../config.js';
import * as plus from '../plus.js';
import * as account from '../account.js';
import { swap } from '../motion.js';
import { esc, toast } from '../ui.js';

let busy = false, checkedAt = 0, waiting = 0, confirming = false;

// Back from Stripe: the webhook usually lands within a few seconds, so ask a few times before giving up.
async function afterPaying() {
  if (confirming) return;
  confirming = true;
  history.replaceState(null, '', '#/plus');
  for (waiting = 6; waiting > 0; waiting--) {
    const p = await plus.refreshPlan();
    if (p.plus) break;
    if (location.hash.startsWith('#/plus')) swap(render());
    await new Promise(r => setTimeout(r, 2500));
  }
  waiting = 0; confirming = false;
  toast(plus.isPlus() ? `${PLUS.name} is on. Thank you!` : 'Payment received. Plus will switch on in a moment.', 'good');
  if (location.hash.startsWith('#/plus')) swap(render());
}

// (called on every redraw, so the plan is asked for at most once a minute)
export function mount(_el, params = {}) {
  if (!plus.available() || !account.user()) return;
  if (params.done) afterPaying();
  else if (Date.now() - checkedAt > 60000) { checkedAt = Date.now(); plus.refreshPlan().then(() => { if (location.hash.startsWith('#/plus')) swap(render()); }); }
}

export function render() {
  const signed = !!account.user(), p = plus.myPlan(), on = plus.isPlus(), line = plus.planLine(p);
  const perks = (PLUS.perks || []).length ? `<ul class="plus-perks">${PLUS.perks.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="small">Plus supports Levern and keeps it free of ads.</p>';
  const body = !plus.available() ? '<div class="card lb-note"><b>Not available yet</b><p class="small">Levern Plus is not open yet.</p></div>'
    : !signed ? '<div class="card lb-note"><b>Sign in first</b><p class="small">Plus belongs to your account, so sign in with Google in Settings.</p><a class="btn white sm" href="#/settings">Open Settings</a></div>'
    : `<div class="card plus-card${on ? ' on' : ''}">
        <h2>${esc(PLUS.name)}${on ? ' <span class="chip">On</span>' : ''}</h2>
        ${PLUS.price && !on ? `<p class="plus-price">${esc(PLUS.price)}</p>` : ''}
        ${perks}
        ${waiting ? '<p class="small" role="status">Confirming your payment…</p>' : line ? `<p class="small">${esc(line)}</p>` : ''}
        ${on || p.status === 'past_due'
          ? (p.source === 'grant' ? '' : `<button class="btn white" data-act="plus-manage" ${busy ? 'disabled' : ''}>${p.status === 'past_due' ? 'Update payment' : 'Manage or cancel'}</button>`)
          : `<button class="btn" data-act="plus-buy" ${busy || waiting ? 'disabled' : ''}>${busy ? 'Opening…' : `Get ${esc(PLUS.name)}`}</button>`}
        <p class="small">Payments are handled by Stripe. Levern never sees your card. Cancel any time: Plus stays on until the end of what you paid for.</p>
      </div>`;
  return `
    <div class="h-sub">Support Levern</div>
    <h1 class="h-title">${esc(PLUS.name)}</h1>
    <a class="lb-back" href="#/settings">‹ Settings</a>
    ${body}`;
}

const go = async work => {
  if (busy) return;
  busy = true; swap(render());
  try { await work(); }
  catch (e) { busy = false; toast(e?.status === 409 ? 'You already have Plus.' : e?.status === 503 ? 'Payments are not set up yet.' : 'Could not reach the payment page. Check your connection.'); swap(render()); }
};
export const actions = {
  'plus-buy': () => go(plus.startCheckout),
  'plus-manage': () => go(plus.openPortal),
};
export function unmount() { busy = false; }
