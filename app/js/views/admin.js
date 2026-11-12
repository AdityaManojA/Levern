// Owner-only admin screen (#/admin). Not linked anywhere. The database refuses everyone but the owner's
// accounts (is_admin in supabase/migrations/0003_levern_features.sql), so for anyone else this page says so.
//   Overview    how many people, how active, Plus, friends, guilds
//   Board       find an entry, then ban (hide for good), unban, rename, or reset its EXP; grant Plus
//   Board mode  whether EXP is sent by the app (with the growth cap) or worked out on the server
//   Feedback    what people wrote when deleting their account (anonymous)
import { rpc } from '../supa.js';
import { onSupabase } from '../remote.js';
import * as account from '../account.js';
import { swap } from '../motion.js';
import { esc, toast, confirmBox } from '../ui.js';

let state = { status: 'idle' }, over = null, rows = [], feedback = [], search = '', loadedFor = 0;
const fmt = n => Number(n || 0).toLocaleString();
// megabytes of stored data, from the count of base64 characters
export const megabytes = chars => Math.round((Number(chars) || 0) * 0.75 / 1048576 * 10) / 10;
// the tiles on the overview, from admin_overview's answer
export function tiles(o) {
  if (!o) return [];
  const pct = (a, b) => (b ? Math.round(a / b * 100) + '%' : '0%');
  return [
    ['People', fmt(o.people), `${fmt(o.new7)} new this week`],
    ['Active', fmt(o.active7), `7 days · ${pct(o.active7, o.people)} of everyone`],
    ['Active', fmt(o.active30), '30 days'],
    ['On the board', fmt(o.onBoard), `${fmt(o.banned)} banned`],
    ['Plus', fmt(o.plus), pct(o.plus, o.people) + ' of everyone'],
    ['Friendships', fmt(o.friendships), `${fmt(o.guilds)} guilds`],
    ['Notifications', fmt(o.push), 'devices'],
    ['Stored data', megabytes(o.dataBytes) + ' MB', `${fmt(o.profiles)} public profiles`],
  ];
}

async function load() {
  const n = ++loadedFor;
  if (state.status !== 'ok') state = { status: 'loading' };
  try {
    const [o, b, f] = await Promise.all([rpc('admin_overview'), rpc('admin_board', { p_search: search }), rpc('admin_feedback')]);
    if (n !== loadedFor) return;
    over = o; rows = b || []; feedback = f || []; state = { status: 'ok' };
  } catch (e) {
    if (n !== loadedFor) return;
    state = { status: e?.code === 'permission-denied' ? 'denied' : 'error' };
  }
  if (location.hash.startsWith('#/admin')) swap(render());
}

function body() {
  if (!onSupabase()) return '<div class="card"><div class="empty"><b>Not available</b><span class="small">The admin screen needs the Supabase backend.</span></div></div>';
  if (!account.user()) return '<div class="card"><div class="empty"><b>Sign in first</b></div></div>';
  if (state.status === 'denied') return '<div class="card"><div class="empty"><b>Owner only</b><span class="small">This page is for the app\'s owner.</span></div></div>';
  if (state.status === 'error') return '<div class="card"><div class="empty"><b>Could not load</b><span class="small">Check the connection and open this page again.</span></div></div>';
  if (state.status !== 'ok') return '<p class="sync-wait" role="status">Loading…</p>';
  return `
    <div class="grid2 grid4">${tiles(over).map(([k, v, s], i) => `<div class="stat" style="background:var(--${['mint', 'sky', 'sky', 'coral', 'mint', 'sky', 'coral', 'mint'][i]})"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`).join('')}</div>
    <div class="card">
      <div class="srow" style="border-top:none"><div class="l"><b>Board EXP comes from</b><small>${over.boardMode === 'server' ? 'The server works it out from each person\'s synced data' : 'Each person\'s app, limited by the growth cap'}</small></div>
        <button class="mini" data-act="ad-mode" data-mode="${over.boardMode === 'server' ? 'client' : 'server'}">Switch to ${over.boardMode === 'server' ? 'app' : 'server'}</button></div>
    </div>
    <div class="sec">Board</div>
    <form class="lb-name-edit" data-form="ad-search"><input class="field" name="q" value="${esc(search)}" placeholder="Part of a name, or an account id" aria-label="Search the board" autocomplete="off" enterkeyhint="search"><button class="btn white sm" type="submit">Search</button></form>
    <div class="card usage-t" role="region" aria-label="Board entries" tabindex="0"><table>
      <thead><tr><th scope="col">Name</th><th scope="col">EXP</th><th scope="col">Season</th><th scope="col">State</th><th scope="col">Actions</th></tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr><td>${esc(r.name || '(no name)')}${r.plus ? ' <span class="chip">Plus</span>' : ''}<br><small>${esc(r.uid)}</small></td><td>${fmt(r.exp)}</td><td>${fmt(r.seasonExp)} <small>S${r.season}</small></td>
        <td>${r.mod === 'banned' ? 'Banned' : r.mod === 'renamed' ? 'Renamed' : r.hidden ? 'Off the board' : 'Shown'}</td>
        <td>${r.mod === 'banned' ? `<button class="mini" data-act="ad-mod" data-do="unban" data-id="${esc(r.uid)}">Unban</button>` : `<button class="mini" data-act="ad-mod" data-do="ban" data-id="${esc(r.uid)}">Ban</button>`}
          <button class="mini" data-act="ad-mod" data-do="rename" data-id="${esc(r.uid)}">Rename</button>
          <button class="mini" data-act="ad-mod" data-do="reset-exp" data-id="${esc(r.uid)}">Reset EXP</button>
          <button class="mini" data-act="ad-plus" data-id="${esc(r.uid)}">Give Plus</button></td></tr>`).join('') : '<tr><td colspan="5">Nobody matches.</td></tr>'}</tbody>
    </table></div>
    <div class="sec">Why people left</div>
    <div class="card">${feedback.length ? feedback.map(f => `<div class="srow"><div class="l"><b>${esc(f.reason || 'No reason given')}</b><small>${esc(f.note || '')}</small></div><small>${esc(new Date(f.at).toLocaleDateString())}</small></div>`).join('') : '<div class="empty"><span class="small">No feedback yet.</span></div>'}</div>`;
}

export function render() {
  if (onSupabase() && account.user() && state.status === 'idle') { state = { status: 'loading' }; queueMicrotask(load); }
  return `
    <div class="h-sub">Owner only</div>
    <h1 class="h-title">Admin</h1>
    ${body()}`;
}

const act = async (ask, work, done) => {
  if (ask && !(await confirmBox(ask, 'Yes'))) return;
  try { await work(); toast(done, 'good'); } catch (e) { toast('That did not work.'); }
  load();
};
export const actions = {
  'ad-mode': el => act(el.dataset.mode === 'server' ? 'Work out EXP on the server? The board-sync function must be deployed, and the app\'s BOARD_SERVER_EXP turned on, or scores stop moving.' : 'Let each app send its own EXP again (with the growth cap)?',
    () => rpc('admin_set_board_mode', { p_mode: el.dataset.mode }), 'Board mode changed'),
  'ad-mod': async el => {
    const what = el.dataset.do, uid = el.dataset.id;
    if (what === 'rename') {
      const name = prompt('New board name (the person will not be able to change it):', 'Player');
      if (name === null) return;
      return act('', () => rpc('admin_moderate', { p_uid: uid, p_action: 'rename', p_name: name }), 'Renamed');
    }
    const ask = { ban: 'Ban this entry? It is hidden and the person cannot put it back.', unban: '', 'reset-exp': 'Set this entry\'s EXP to zero?' }[what];
    return act(ask, () => rpc('admin_moderate', { p_uid: uid, p_action: what, p_name: null }), 'Done');
  },
  'ad-plus': el => {
    const days = Number(prompt('Give Plus for how many days? (0 takes a gift away)', '30'));
    if (!Number.isFinite(days) || days < 0) return;
    return act('', () => rpc('admin_grant_plus', { p_uid: el.dataset.id, p_days: Math.floor(days) }), days ? 'Plus given' : 'Gift removed');
  },
};
if (typeof document !== 'undefined') document.addEventListener('submit', e => {
  const f = e.target.closest?.('[data-form="ad-search"]');
  if (!f) return;
  e.preventDefault();
  search = f.q.value.trim().slice(0, 60);
  load();
});
