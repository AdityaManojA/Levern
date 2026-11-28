// The leaderboard: people who choose to show up on it, ranked by EXP. Off by default. When someone turns it
// on, their name and EXP go to one public document, taskflowBoard/{uid}. Anyone signed in can read the
// board; only the owner can write their own entry (firestore.rules). Turning it off hides the entry: the name
// is cleared and it's marked hidden (the rules don't allow deleting it, see below).
// Two boards come from the same documents: this season's (two weeks, see stats.js) and Legacy (all-time EXP).
// The name shown is the person's own board name (or their name), run through the swear filter.
// Past seasons: when an entry moves to a new season, its final score for the season before is kept in past
// ({ '1': 120 }), so every finished season keeps its full standings (the rules only let that score be copied).
//
// EXP is worked out here in the app (the free Firebase plan has no server code), so firestore.rules limit how
// fast an entry's EXP can grow: a bucket of up to 60 EXP that refills 60 an hour, and at most 3000 EXP for a
// new entry. Honest use never gets near that (30 a day from quests, 12 an hour from nonstop focus). The app
// sends what the rules will accept, so a big jump (lowering the daily target raises past days' EXP) shows up
// over the following hours instead of being refused.
import * as account from './account.js';
import { getState, onSave, setSetting } from './store.js';
import { summary, seasonExp, seasonOf } from './stats.js';
import { shownName, isClean, tidyName } from './namefilter.js';
import { remote, onSupabase } from './remote.js';
import { fn } from './supa.js';
import { BOARD_SERVER_EXP } from '../config.js';
import { carryPast } from './boardserver.js';

export const BUCKET = 60, REFILL = 60, START_CAP = 3000, START_SEASON_CAP = 420;
export const isOn = () => !!getState().settings.board;
export const myExp = () => { const st = getState(); return summary(st.history, st.sessions, st.settings.target, new Date(), st.quests).exp; };
export const mySeasonExp = () => { const st = getState(); return seasonExp(st.history, st.sessions, st.settings.target, seasonOf(), st.quests); };
// the name that goes on the board: the board name if one is set, otherwise the greeting name
export const myBoardName = () => { const s = getState().settings; return shownName(s.boardName || s.name); };

// What the rules will accept, from my entry as it is now (o: { exp, season, seasonExp, bank, updatedMs } or null).
// Mirrors tfBoardGrowth in firestore.rules, a little on the safe side for clock differences.
export function allowed(o, want, nowMs = Date.now()) {
  if (!o) {
    const exp = Math.min(want.exp, START_CAP);
    return { exp, seasonExp: Math.min(want.seasonExp, START_SEASON_CAP, exp), bank: 0 };
  }
  const hrs = Math.max(0, (nowMs - o.updatedMs - 45000) / 3600000);   // 45 s for clock differences
  const room = Math.floor(Math.min(BUCKET, (o.bank || 0) + REFILL * hrs) * 100) / 100;
  let exp = want.exp;
  if (exp - o.exp > room) exp = o.exp + Math.floor(room);
  // season EXP grows from where it was this season (or from 0 in a new one), at most as far as the bucket allows,
  // and never past all-time EXP. It can catch up on its own: when the season's EXP is worked out again (the
  // season's start moved, the daily target changed), all-time EXP stays put while season EXP rises.
  const same = (o.season || 0) === want.season, base = same ? (o.seasonExp || 0) : 0;
  const sExp = Math.max(0, Math.min(want.seasonExp, base + Math.floor(room), exp));
  const used = Math.max(0, exp - o.exp, sExp - base);
  return { exp, seasonExp: sExp, bank: Math.max(0, Math.min(BUCKET, Math.floor((room - used) * 100) / 100)) };
}

let lastSent = '', pushT = null, catchUpT = null;
// how long until the bucket holds what's still to send (at least 30 s, at most an hour)
export function waitForRoom(o, want, bank) {
  const need = Math.max(want.exp - o.exp, want.seasonExp - (o.season === want.season ? o.seasonExp : 0), 0);
  const ms = (Math.min(need, BUCKET) - bank) / REFILL * 3600000 + 20000;
  return Math.min(3600000, Math.max(30000, Math.ceil(ms)));
}

// (carryPast, the past scores to write when an entry moves to a new season, lives in boardserver.js: the server uses it too)
export { carryPast };

// write (or refresh) my entry, only when something on it changed
export async function publish() {
  const fu = await account.firebaseUser();
  if (!fu) return false;
  if (!isOn()) return unpublish();
  const name = myBoardName(), want = { exp: myExp(), season: seasonOf(), seasonExp: mySeasonExp() };
  const sig = [name, want.exp, want.season, want.seasonExp].join('|');
  if (sig === lastSent) return true;
  const db = remote();
  const o = await db.boardGet(fu.uid), got = allowed(o, want), past = carryPast(o, want.season);
  clearTimeout(catchUpT);
  const done = got.exp === want.exp && got.seasonExp === want.seasonExp;
  // nothing new can go up yet: leave the entry alone (writing would restart the bucket's refill clock and lose it)
  const same = o && !o.hidden && o.name === name && o.season === want.season && o.exp === got.exp && o.seasonExp === got.seasonExp && JSON.stringify(o.past) === JSON.stringify(past);
  if (!same) await db.boardSet(fu.uid, { name, exp: got.exp, season: want.season, seasonExp: got.seasonExp, bank: got.bank, hidden: false, past }, !!o);
  if (serverExp()) return serverSync(sig);
  // all of it went up: done until something changes. Otherwise send the rest as soon as the bucket has room for it.
  if (done) lastSent = sig;
  else { lastSent = ''; catchUpT = setTimeout(publishSoon, waitForRoom(same ? o : { ...got, updatedMs: Date.now() }, want, same ? o.bank : got.bank)); }
  return true;
}

// off the board: hide my entry (name cleared), keeping its EXP so the growth limit still applies if I come back
export async function unpublish() {
  const fu = await account.firebaseUser();
  if (!fu) return false;
  const db = remote(), o = await db.boardGet(fu.uid);
  if (!o || o.hidden) { lastSent = ''; return true; }
  const season = seasonOf(), got = allowed(o, { exp: o.exp, season, seasonExp: o.season === season ? o.seasonExp : 0 });
  const past = carryPast(o, season);
  await db.boardSet(fu.uid, { name: '', exp: got.exp, season, seasonExp: got.seasonExp, bank: got.bank, hidden: true, past }, true);
  lastSent = '';
  return true;
}

// EXP worked out on the server (config BOARD_SERVER_EXP, Supabase only): the app has put my name on the board
// above; the board-sync function reads my synced data and writes the numbers. It runs a little after the save,
// so the account sync (cloud.js) has sent the data it reads.
export const serverExp = () => !!BOARD_SERVER_EXP && onSupabase();
async function serverSync(sig) {
  clearTimeout(catchUpT);
  catchUpT = setTimeout(async () => {
    try { await fn('board-sync'); lastSent = sig; }
    catch (e) { console.warn('[Levern board] server EXP not updated', e?.code || e?.message || e); lastSent = ''; }
  }, 4000);
  return true;
}

// saves come in bursts while someone works: send once things settle. A refused or failed send (most often another
// device writing the entry at the same moment, so this one's copy was out of date) is read again and retried,
// a little later each time, instead of waiting for the next change.
let retries = 0, retryT = null;
export function publishSoon(delay = 2500) {
  clearTimeout(pushT); clearTimeout(retryT);
  pushT = setTimeout(async () => {
    try { await publish(); retries = 0; }
    catch (e) {
      console.warn('[Levern board] upload failed, retrying', e?.code || e?.message || e);
      lastSent = '';
      if (retries < 6) retryT = setTimeout(() => publishSoon(0), 15000 * 2 ** retries++);
    }
  }, delay);
}

export async function setOn(on) {
  setSetting('board', !!on);
  return on ? publish() : unpublish();
}

// Set the board name. Returns false (and keeps the old one) when it doesn't pass the swear filter.
export function setBoardName(raw) {
  const name = tidyName(raw);
  if (name && !isClean(name)) return false;
  setSetting('boardName', name, { quiet: true });
  publishSoon();
  return true;
}

// Everyone on the board (people who left it are skipped), loaded once for all the boards: this season, Legacy
// and every past season are worked out from these entries (standings). Normally one read (the snapshot).
let lastLoad = null;   // { at, list }: the board as last loaded, for a profile opened right after
export async function entries({ fresh = true } = {}) {
  if (!fresh && lastLoad && Date.now() - lastLoad.at < 120000) return lastLoad.list;
  const fu = await account.firebaseUser();
  // On Firestore this is normally one read: the snapshot the scheduled job keeps (boardsnap.js). It can be a
  // few minutes behind for other people, so my own entry is put in from this device.
  const got = await remote().boardList();
  const raw = got.snapshot ? withMine(got.rows, fu?.uid, isOn() ? { name: myBoardName(), exp: myExp(), season: seasonOf(), seasonExp: mySeasonExp() } : null) : got.rows;
  const list = raw.map(x => ({ id: x.id, name: shownName(x.name), exp: x.exp || 0, season: x.season || 0, seasonExp: x.seasonExp || 0, past: x.past || {}, me: !!fu && x.id === fu.uid, og: isOg(x) }));
  lastLoad = { at: Date.now(), list };
  return list;
}
// The snapshot's rows with my own entry as this device has it (mine: { name, exp, season, seasonExp }), or
// without it when I'm not on the board (mine: null). A finished season's score is kept, as publish() does.
export function withMine(rows, uid, mine) {
  if (!uid) return rows;
  const old = rows.find(r => r.id === uid), rest = rows.filter(r => r.id !== uid);
  return mine ? [...rest, { id: uid, ...mine, past: carryPast(old, mine.season) }] : rest;
}
// Last season's top three ({ id: place }, people with EXP only): they wear an aura (a colour ring, a shimmering name
// and a sparkle) for the whole of this season, then it passes to the next season's top three.
export function topThreeFrom(list, now = seasonOf()) {
  const currentSeason = Number(now);
  if (currentSeason < 2) return {};
  const prevSeason = currentSeason - 1;
  return Object.fromEntries(
    standings(list, prevSeason, currentSeason)
      .filter(r => (Number(r.exp) || 0) > 0)
      .slice(0, 3)
      .map((r, i) => [r.id, i + 1])
  );
}
// OG: someone who was on the board in the first seasons, while Levern was still being tested (Seasons 1 to 3, OG_UNTIL):
// a season's score is kept in past when the entry moves on, and an entry nobody has opened since still says its
// season. People who join after that don't get it; the ones who have it keep it. Shown as a small badge by the name.
export const OG_UNTIL = 3;
export const isOg = e => !!e && (!e.season || e.season <= OG_UNTIL || Object.keys(e.past || {}).some(k => +k >= 1 && +k <= OG_UNTIL));
// One board, best first: [{ id, name, exp, me }]. which: 'legacy' (all-time EXP), 'season' (this season: everyone on
// the board, starting from 0 until they earn some, so a new season shows everyone at Iron) or a past season's number
// (its final scores: kept in past, or still the season's score if the entry hasn't moved on).
export function standings(list, which, now = seasonOf()) {
  const isSeason = which === 'season';
  const isLegacy = which === 'legacy';
  const targetSeason = !isSeason && !isLegacy ? Number(which) : null;
  const score = isLegacy ? r => (Number(r.exp) || 0)
    : isSeason ? r => (Number(r.season) === Number(now) ? (Number(r.seasonExp) || 0) : 0)
    : r => {
        const pVal = r.past?.[which] ?? r.past?.[String(which)] ?? (targetSeason != null ? r.past?.[targetSeason] : undefined);
        if (pVal !== undefined && pVal !== null) return Number(pVal) || 0;
        if (targetSeason != null && Number(r.season) === targetSeason) return Number(r.seasonExp) || 0;
        return null;
      };
  // a tie goes to the one with more all-time EXP (a new season starts with everyone on 0)
  return (list || []).map(r => ({ id: r.id, name: r.name, me: r.me, og: r.og, exp: score(r), total: Number(r.exp) || 0 }))
    .filter(r => r.exp != null && (isLegacy || isSeason || r.exp > 0 || r.me))
    .sort((a, b) => b.exp - a.exp || b.total - a.total);
}

export function startBoard() {
  onSave(() => publishSoon());
  account.onAccount(() => publishSoon());
  // back in the app (another tab, the phone unlocked): make sure the board has what this device has
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { retries = 0; publishSoon(); } });
}
