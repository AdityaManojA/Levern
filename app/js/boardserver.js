// A person's leaderboard numbers worked out from their own synced data, with the same maths the app uses
// (stats.js). The app shows these on the device; the board-sync server function runs this same file on the
// server, so in "server" board mode nobody can put made-up EXP on the board by calling the database directly.
// No browser-only code here, or in what it imports: it runs in the app, in the tests and on the server.
import { summary, seasonExp, seasonOf } from './stats.js';

// what the board should say for this data, at this moment: { exp, season, seasonExp }
export function computeEntry(doc, now = Date.now()) {
  // the data comes from a device: anything that isn't the list it should be counts as empty
  const d = doc && typeof doc === 'object' ? doc : {}, list = v => (Array.isArray(v) ? v : []);
  const history = list(d.history), sessions = list(d.sessions), quests = list(d.quests), target = d.settings?.target;
  const season = seasonOf(now);
  const exp = Math.max(0, Math.floor(summary(history, sessions, target, new Date(now), quests).exp || 0));
  return { exp, season, seasonExp: Math.max(0, Math.min(exp, Math.floor(seasonExp(history, sessions, target, season, quests) || 0))) };
}

// the past scores to write: as they are, plus the season just finished when the entry moves on to a new one
export function carryPast(o, season) {
  const past = { ...(o?.past || {}) };
  if (o && o.season && o.season !== season && past[o.season] === undefined) past[o.season] = o.seasonExp || 0;
  return past;
}

// The entry as the server writes it, from the entry as it is (old: { exp, season, seasonExp, past } or null)
// and the numbers just worked out. changed: false when there is nothing to write.
export function nextEntry(old, computed) {
  const past = carryPast(old, computed.season);
  const next = { exp: computed.exp, season: computed.season, seasonExp: computed.seasonExp, past };
  const changed = !old || old.exp !== next.exp || old.season !== next.season || old.seasonExp !== next.seasonExp || JSON.stringify(old.past || {}) !== JSON.stringify(past);
  return { ...next, changed };
}
