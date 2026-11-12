// Friends and guilds (#/friends). Two tabs: Friends (requests, your friends ranked by this season's EXP, your
// invite link) and Guild (your guild's board and invite code, or create / join one, and the guild board).
// Opening #/friends?add=<id> asks to add that person. Needs the Supabase backend; otherwise it says so.
import * as social from '../social.js';
import * as account from '../account.js';
import * as board from '../board.js';
import { seasonOf } from '../stats.js';
import { swap } from '../motion.js';
import { esc, play, toast, confirmBox } from '../ui.js';
import { rankChip } from './common.js';

let tab = 'friends', state = { status: 'idle' }, list = [], guild = null, top = [], loadedFor = 0, loadedAt = 0, askedAdd = '';
const fmt = n => Number(n || 0).toLocaleString();
const me = () => { const u = account.user(); return u ? { uid: u.uid, name: board.myBoardName(), exp: board.myExp(), seasonExp: board.mySeasonExp() } : null; };

async function load() {
  const n = ++loadedFor;
  if (state.status !== 'ok') state = { status: 'loading' };
  try {
    const [f, g, t] = await Promise.all([social.friends(), social.myGuild(), social.topGuilds()]);
    if (n !== loadedFor) return;
    list = f; guild = g; top = t; state = { status: 'ok' }; loadedAt = Date.now();
  } catch (e) {
    if (n !== loadedFor) return;
    state = { status: 'error' };
  }
  if (location.hash.startsWith('#/friends')) swap(render());
}
// an invite link was opened: ask before adding
async function handleAdd(uid) {
  if (!uid || uid === askedAdd) return;
  askedAdd = uid;
  history.replaceState(null, '', '#/friends');
  if (uid === account.user()?.uid) { toast('That is your own invite link.'); return; }
  if (!(await confirmBox('Add this person as a friend? They will see your board name and EXP once they accept.', 'Send request'))) return;
  try { toast(social.said(await social.requestFriend(uid)), 'good'); } catch (e) { toast('Could not send the request. Check your connection.'); }
  load();
}

const row = (r, i, extra = '') => `<div class="lb-row${r.me ? ' me' : ''}">
  <span class="lb-rank">${i + 1}</span>
  ${r.onBoard ? `<a class="lb-n" href="#/profile/${r.me ? 'me' : esc(r.uid)}">${esc(r.name || 'Someone')}${r.owner ? ' <small>(leader)</small>' : ''}${r.me ? ' <small>(you)</small>' : ''}</a>${rankChip(r.seasonExp)}<span class="lb-x">${fmt(r.seasonExp)}</span>`
    : `<span class="lb-n">Not on the board${r.owner ? ' <small>(leader)</small>' : ''}</span><span class="lb-x small">hidden</span>`}
  ${extra}</div>`;

function friendsTab() {
  const { friends, incoming, outgoing } = social.splitFriends(list), mine = me();
  const rows = social.socialBoard(friends, board.isOn() ? mine : null);
  return `
    ${incoming.length ? `<div class="sec">Requests</div><div class="card">${incoming.map(f => `<div class="srow"><div class="l"><b>${esc(f.name || 'Someone')}</b><small>wants to be friends</small></div>
      <button class="mini" data-act="fr-accept" data-id="${esc(f.uid)}">Accept</button><button class="mini" data-act="fr-remove" data-id="${esc(f.uid)}">Decline</button></div>`).join('')}</div>` : ''}
    <div class="sec">Friends this season</div>
    ${rows.length ? `<div class="card lb-list">${rows.map((r, i) => row(r, i, r.me ? '' : `<button class="mini" data-act="fr-remove" data-id="${esc(r.uid)}" data-name="${esc(r.name || 'this friend')}" aria-label="Remove ${esc(r.name || 'friend')}">Remove</button>`)).join('')}</div>`
      : `<div class="card lb-note"><b>No friends yet</b><p class="small">Send your invite link to someone, or open a profile from the leaderboard and tap Add friend.</p></div>`}
    ${!board.isOn() ? '<p class="small">You are not on the leaderboard, so friends see you without a name or EXP.</p>' : ''}
    ${outgoing.length ? `<div class="sec">Waiting for an answer</div><div class="card">${outgoing.map(f => `<div class="srow"><div class="l"><b>${esc(f.name || 'Someone')}</b><small>request sent</small></div>
      <button class="mini" data-act="fr-remove" data-id="${esc(f.uid)}">Cancel</button></div>`).join('')}</div>` : ''}
    <div class="card"><div class="srow" style="border-top:none"><div class="l"><b>Your invite link</b><small>Anyone who opens it can ask to be your friend</small></div>
      <button class="mini" data-act="fr-copy">Copy</button></div></div>`;
}

function guildTab() {
  const mine = me();
  const head = guild ? (() => {
    const rows = social.socialBoard(guild.members, board.isOn() && mine ? { ...mine, owner: guild.mine } : null);
    return `<div class="card lb-season"><div class="lb-season-h"><b>${esc(guild.name)}</b><span class="small">${guild.members.length} of 30</span></div>
        <div class="lb-season-me"><span>${fmt(social.guildTotal(guild.members))} EXP this season</span></div>
        <div class="srow"><div class="l"><b>Invite code</b><small>${esc(guild.code)}</small></div><button class="mini" data-act="gd-copy">Copy</button></div>
        <div class="srow"><div class="l"><b>Leave guild</b><small>${guild.mine && guild.members.length > 1 ? 'The longest-standing member becomes leader' : guild.members.length === 1 ? 'You are the last member: this closes the guild' : 'You can join another one after'}</small></div><button class="mini" data-act="gd-leave">Leave</button></div>
      </div>
      <div class="card lb-list">${rows.map((r, i) => row(r, i, guild.mine && !r.me ? `<button class="mini" data-act="gd-kick" data-id="${esc(r.uid)}" data-name="${esc(r.name || 'this member')}">Remove</button>` : '')).join('')}</div>`;
  })() : `<div class="card">
      <form class="lb-name-edit" data-form="gd-create"><input class="field" name="name" maxlength="${social.MAX_GUILD_NAME}" placeholder="Guild name" aria-label="New guild name" autocomplete="off" enterkeyhint="done"><button class="btn sm" type="submit">Create</button></form>
      <div class="small">Up to 30 members. You can be in one guild at a time.</div>
      <form class="lb-name-edit" data-form="gd-join" style="margin-top:12px"><input class="field" name="code" maxlength="12" placeholder="Invite code" aria-label="Invite code" autocomplete="off" autocapitalize="characters" enterkeyhint="done"><button class="btn white sm" type="submit">Join</button></form>
    </div>`;
  return `${head}
    <div class="sec">Guild board · Season ${seasonOf()}</div>
    ${top.length ? `<div class="card lb-list">${top.map((g, i) => `<div class="lb-row${g.mine ? ' me' : ''}"><span class="lb-rank">${i + 1}</span><span class="lb-n">${esc(g.name)} <small>${g.members} member${g.members === 1 ? '' : 's'}${g.mine ? ' · yours' : ''}</small></span><span class="lb-x">${fmt(g.seasonExp)}</span></div>`).join('')}</div>`
      : '<div class="card lb-note"><b>No guilds yet</b><p class="small">Create the first one.</p></div>'}`;
}

// the app calls this on every redraw (any save redraws the screen), so it only reloads what has gone stale
export function mount(_el, params = {}) {
  if (!social.available() || !account.user()) return;
  if (params.add) handleAdd(params.add);
  if (state.status === 'ok' && Date.now() - loadedAt > 60000) load();
}
export function render(params = {}) {
  const signed = !!account.user();
  if (signed && social.available() && state.status === 'idle') { state = { status: 'loading' }; queueMicrotask(() => { load(); if (params.add) handleAdd(params.add); }); }
  const body = !social.available() ? '<div class="card lb-note"><b>Not available yet</b><p class="small">Friends and guilds arrive with the new Levern server.</p></div>'
    : !signed ? '<div class="card lb-note"><b>Sign in first</b><p class="small">Sign in with Google in Settings to add friends and join a guild.</p><a class="btn white sm" href="#/settings">Open Settings</a></div>'
    : state.status === 'error' ? '<div class="card lb-note"><b>Could not load</b><p class="small">Check your connection and try again.</p><button class="btn white sm" data-act="fr-refresh">Try again</button></div>'
    : state.status !== 'ok' ? '<p class="sync-wait" role="status">Loading…</p>'
    : tab === 'friends' ? friendsTab() : guildTab();
  return `
    <div class="h-sub">Play together</div>
    <h1 class="h-title">Friends &amp; guilds</h1>
    <a class="lb-back" href="#/leaderboard">‹ Leaderboard</a>
    <div class="seg lb-tabs" role="tablist">
      <button role="tab" aria-selected="${tab === 'friends'}" class="${tab === 'friends' ? 'on' : ''}" data-act="so-tab" data-tab="friends">Friends</button>
      <button role="tab" aria-selected="${tab === 'guild'}" class="${tab === 'guild' ? 'on' : ''}" data-act="so-tab" data-tab="guild">Guild</button>
    </div>
    ${body}`;
}

const copy = async (text, done) => { try { await navigator.clipboard.writeText(text); toast(done, 'good'); } catch (e) { toast(text); } };
const run = async (work, fail = 'That did not work. Check your connection.') => { try { await work(); } catch (e) { toast(fail); } load(); };

export const actions = {
  'so-tab': el => { if (el.dataset.tab === tab) return; tab = el.dataset.tab; play('click', 0.4); swap(render()); },
  'fr-refresh': () => load(),
  'fr-copy': () => copy(social.inviteLink(account.user().uid), 'Invite link copied'),
  'fr-accept': el => run(async () => { if (await social.acceptFriend(el.dataset.id)) toast('You are friends now.', 'good'); }),
  'fr-remove': async el => {
    if (el.dataset.name && !(await confirmBox(`Remove ${el.dataset.name} from your friends?`, 'Remove'))) return;
    run(() => social.removeFriend(el.dataset.id));
  },
  'gd-copy': () => copy(guild.code, 'Invite code copied'),
  'gd-leave': async () => {
    if (!(await confirmBox(guild.members.length === 1 ? `Leave ${guild.name}? You are the last member, so the guild closes.` : `Leave ${guild.name}?`, 'Leave'))) return;
    run(async () => { await social.leaveGuild(); toast('You left the guild.'); });
  },
  'gd-kick': async el => {
    if (!(await confirmBox(`Remove ${el.dataset.name} from the guild?`, 'Remove'))) return;
    run(() => social.kickMember(el.dataset.id));
  },
};

// the create and join forms submit (the button, or Enter on the keyboard)
if (typeof document !== 'undefined') document.addEventListener('submit', e => {
  const f = e.target.closest?.('[data-form^="gd-"]');
  if (!f) return;
  e.preventDefault();
  if (f.dataset.form === 'gd-create') {
    const name = social.tidyGuildName(f.name.value);
    if (name.length < 3) { toast('Pick a name of at least 3 characters.'); f.name.focus(); return; }
    run(async () => { const r = await social.createGuild(name); if (r?.error) toast(social.said(r.error, true)); else toast('Guild created', 'good'); });
  } else {
    const code = social.tidyCode(f.code.value);
    if (!social.validCode(code)) { toast('An invite code is 8 letters and numbers.'); f.code.focus(); return; }
    run(async () => { const r = await social.joinGuild(code); if (r?.error) toast(social.said(r.error, true)); else toast('You joined the guild', 'good'); });
  }
});
