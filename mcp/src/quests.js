// Quest changes for the MCP server, written to match app/js/store.js (addQuest, updateQuest, toggleDone,
// subtasks) so a change made through Claude looks exactly like one made in the app. The date maths, repeats,
// alerts, goals, natural-language parsing and stats are the app's own modules, imported as they are.
//
// Time zones: the app works in the device's local time. A Worker's clock is UTC, so every call gets a clock for
// the person's time zone (the tz the app saves on their account): `wall` is a Date whose local getters read the
// person's wall-clock time, and real = wall - off converts a wall-clock timestamp back to a real one.
import { todayStr, addDays, at, dueStatus, dueTimestamp, fmtTime } from '../../app/js/dates.js';
import { anchored, rollForward, repeatShort } from '../../app/js/recur.js';
import { cleanAlerts, DEFAULT_ALERTS } from '../../app/js/alerts.js';
import { clampGoal, weekStart } from '../../app/js/goals.js';
import { nextMultiAt } from '../../app/js/multi.js';
import { parseQuest } from '../../app/js/parse.js';
import { countsByDay, streaks } from '../../app/js/stats.js';
import { sanitizeQuest } from '../../app/js/syncmerge.js';

export const TIER_NAMES = ['Critical', 'High', 'Medium', 'Normal', 'Low', 'Someday'];
export class UserError extends Error {}

/* ---------- clock ---------- */
function tzOffset(tz, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
export function clock(tz = 'Asia/Kolkata', ms = Date.now()) {
  let zone = tz;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = 'Asia/Kolkata'; }
  // the shift from this runtime's local time to the person's (0 when the server already runs in their zone)
  const off = tzOffset(zone, ms) + new Date(ms).getTimezoneOffset() * 60000;
  const wall = new Date(ms + off);
  return { tz: zone, off, now: ms, wall, today: todayStr(wall), real: wallMs => wallMs - off };
}

/* ---------- reading what people type ---------- */
export function parseTier(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim().toLowerCase().replace(/^p/, '');
  if (/^[1-6]$/.test(s)) return +s - 1;
  const i = TIER_NAMES.findIndex(n => n.toLowerCase() === s);
  if (i >= 0) return i;
  throw new UserError(`priority must be 1-6 (1 = Critical, 6 = Someday), got "${v}"`);
}
const isNone = v => v === null || ['none', 'clear', '-', ''].includes(String(v).trim().toLowerCase());
// "2026-12-01", "today", "tomorrow", "+3", "friday", "next monday", "in 2 weeks"... -> 'YYYY-MM-DD'
export function parseDate(v, c) {
  const s = String(v).trim().toLowerCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (s === 'today') return c.today;
  if (s === 'tomorrow') return addDays(c.today, 1);
  if (/^\+\d+$/.test(s)) return addDays(c.today, +s.slice(1));
  const p = parseQuest(`x ${s}`, c.wall);
  if (p.due) return p.due;
  throw new UserError(`couldn't read the date "${v}" (use YYYY-MM-DD, today, tomorrow, +3, friday...)`);
}
export function parseTime(v, c) {
  const s = String(v).trim().toLowerCase();
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(s);
  if (m) {
    let h = +m[1]; const min = +(m[2] || 0);
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    if (h < 24 && min < 60) return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  const p = parseQuest(`x at ${s}`, c.wall);
  if (p.time) return p.time;
  throw new UserError(`couldn't read the time "${v}" (use 18:30 or 6:30pm)`);
}
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const FREQS = ['daily', 'alternate', 'weekdays', 'weekly', 'monthly', 'yearly'];
// "daily", "weekdays", "weekly", "monthly", "yearly", "alternate", "mon,wed,fri" -> repeat object
export function parseRepeat(v) {
  const s = String(v).trim().toLowerCase();
  if (FREQS.includes(s)) return { freq: s };
  if (s === 'every day') return { freq: 'daily' };
  const days = s.split(/[\s,]+/).filter(Boolean).map(d => DAY_KEYS.indexOf(d.slice(0, 3)));
  if (days.length && days.every(d => d >= 0)) return { freq: 'custom', days: [...new Set(days)].sort((a, b) => a - b) };
  throw new UserError(`repeat must be one of ${FREQS.join(', ')}, or days like "mon,wed,fri", or "none"`);
}

/* ---------- finding a quest ---------- */
export function findQuest(doc, ref, { openFirst = true } = {}) {
  const r = String(ref || '').trim();
  if (!r) throw new UserError('say which quest (its id or part of its title)');
  const byId = doc.quests.find(q => q.id === r || q.id === r.replace(/^#/, ''));
  if (byId) return byId;
  const low = r.toLowerCase();
  const hits = doc.quests.filter(q => q.title.toLowerCase().includes(low));
  const pick = list => (list.length === 1 ? list[0] : null);
  const found = pick(hits.filter(q => q.title.toLowerCase() === low)) || (openFirst && pick(hits.filter(q => !q.done))) || pick(hits);
  if (found) return found;
  if (!hits.length) throw new UserError(`no quest matches "${r}"`);
  throw new UserError(`"${r}" matches ${hits.length} quests: ${hits.slice(0, 6).map(q => `${q.id} (${q.title})`).join(', ')}. Use the id.`);
}
function findStep(q, ref) {
  const r = String(ref ?? '').trim();
  const s = q.subtasks.find(x => x.id === r) || (/^\d+$/.test(r) ? q.subtasks[+r - 1] : null);
  if (s) return s;
  const hits = q.subtasks.filter(x => x.title.toLowerCase().includes(r.toLowerCase()));
  if (hits.length === 1) return hits[0];
  throw new UserError(`no single step "${r}" in "${q.title}" (use its number, 1 = first)`);
}

/* ---------- reminders (store.js syncNearest / reminderBase, in the person's time zone) ---------- */
const reminderBase = (q, c) => (q.due ? c.real(at(q.due, q.time || '09:00')) : null);
function syncNearest(q, c, now = Date.now()) {
  if (!q.alerts) return;
  if (!q.due) { q.remind = null; return; }
  const base = reminderBase(q, c);
  const next = q.alerts.map(m => ({ m, at: base - m * 60000 })).filter(x => x.at > now).sort((a, b) => a.at - b.at)[0];
  if (!next) { if (q.remind && !q.remind.fired) q.remind = null; return; }
  if (q.remind && q.remind.at === next.at && q.remind.offset === next.m * 60000) return;
  q.remind = { at: next.at, offset: next.m * 60000, fired: false, dismissed: false };
}

/* ---------- changes (store.js) ---------- */
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// data: { title, tier, due, time, duration, notes, steps[], repeat, goal } (already parsed)
export function addQuest(doc, data, c) {
  const tier = data.tier ?? 3;
  const q = {
    id: newId(), title: String(data.title).slice(0, 500), tier, due: data.due || null, time: data.time || null,
    duration: data.duration ? +data.duration : null, notes: data.notes || '',
    subtasks: (data.steps || []).map(s => ({ id: newId(), title: String(s).slice(0, 200), done: false, tier })),
    repeat: anchored(data.repeat, data.due) || null, remind: null, done: false, doneAt: null, createdAt: Date.now(),
    timingChanges: 0, timeChanged: false, lastTimingChangeAt: null,
  };
  if (q.repeat && !q.due) q.due = c.today;
  if (q.due) { q.alerts = cleanAlerts(DEFAULT_ALERTS); syncNearest(q, c); }
  if (data.goal) { q.goal = { target: clampGoal(data.goal), log: [] }; q.due = null; q.time = null; q.repeat = null; delete q.alerts; q.remind = null; }
  doc.quests.push(q);
  return q;
}

export function updateQuest(q, patch, c) {
  const dueChanged = ('due' in patch && patch.due !== q.due) || ('time' in patch && patch.time !== q.time);
  if (dueChanged) {
    const now = Date.now();
    if (!q.lastTimingChangeAt || now - q.lastTimingChangeAt > 10000) q.timingChanges = (q.timingChanges || 0) + 1;
    q.lastTimingChangeAt = now;
    if (q.timingChanges > 2) q.timeChanged = true;
  }
  Object.assign(q, patch);
  if (q.repeat && !q.due) q.due = c.today;
  if ('due' in patch || 'repeat' in patch) q.repeat = anchored(q.repeat, q.due);
  if (q.due && !q.alerts && !q.remind && !q.goal) q.alerts = cleanAlerts(DEFAULT_ALERTS);
  if (dueChanged && q.remind && q.remind.offset != null && !q.alerts) {
    if (q.due) q.remind = { ...q.remind, at: reminderBase(q, c) - q.remind.offset, fired: false, dismissed: false };
    else q.remind.offset = null;
  }
  if ((dueChanged || 'due' in patch) && q.alerts) syncNearest(q, c);
  Object.assign(q, sanitizeQuest(q));
}

export function goalCount(q, c) {
  const start = c.real(weekStart(c.wall.getTime())), end = start + 7 * 86400000;
  return (q.goal?.log || []).filter(t => t >= start && t < end).length;
}

// store.js toggleDone -> { done, next, late, blocked, goal, count }
export function toggleDone(doc, q, c) {
  const now = Date.now();
  if (q.goal) {
    q.goal.log.push(now);
    doc.history.push({ questId: q.id, title: q.title, tier: q.tier, doneAt: now });
    return { goal: true, count: goalCount(q, c), target: q.goal.target };
  }
  if (q.done) {
    q.done = false; q.doneAt = null;
    const i = doc.history.map(h => h.questId).lastIndexOf(q.id);
    if (i >= 0) doc.history.splice(i, 1);
    return { done: false };
  }
  if (q.repeat && q.due && q.due > c.today) return { blocked: true, next: q.due };
  const late = dueStatus(q, c.wall) === 'overdue';
  const timeChanged = Boolean(q.timeChanged || (q.timingChanges && q.timingChanges > 2));
  doc.history.push({ questId: q.id, title: q.title, tier: q.tier, doneAt: now, ...(late ? { late: true } : {}), ...(timeChanged ? { timeChanged: true, half: true } : {}) });
  if (q.repeat && q.due) {
    q.due = rollForward(q.due, q.repeat, c.wall);
    q.timingChanges = 0; q.timeChanged = false; q.lastTimingChangeAt = null;
    q.subtasks.forEach(s => { s.done = false; });
    const dayStart = c.real(at(q.due, '00:00')) - 1;
    if (q.remind) q.remind = q.remind.multi ? { ...q.remind, at: c.real(nextMultiAt(q.remind.multi, at(q.due, '00:00') - 1)), fired: false, dismissed: false }
      : q.remind.offset != null ? { ...q.remind, at: reminderBase(q, c) - q.remind.offset, fired: false, dismissed: false } : null;
    if (q.alerts) { q.remind = null; syncNearest(q, c, dayStart); }
    return { done: true, next: q.due, late, half: late || timeChanged };
  }
  q.done = true; q.doneAt = now;
  if (q.remind) q.remind.dismissed = true;
  return { done: true, late, half: late || timeChanged };
}

export function deleteQuest(doc, q) { doc.quests = doc.quests.filter(x => x.id !== q.id); }

export function stepChange(q, action, step) {
  if (action === 'add') { const s = { id: newId(), title: String(step).slice(0, 200), done: false, tier: q.tier }; q.subtasks.push(s); return `step added to "${q.title}": ${s.title}`; }
  const s = findStep(q, step);
  if (action === 'toggle') { s.done = !s.done; return `step ${s.done ? 'done' : 'reopened'}: ${s.title}`; }
  if (action === 'remove') { q.subtasks = q.subtasks.filter(x => x.id !== s.id); return `step removed: ${s.title}`; }
  throw new UserError('step action must be add, toggle or remove');
}

/* ---------- reading out (short lines: every word costs the model tokens) ---------- */
const RANK = { overdue: 0, today: 1, soon: 2, week: 3, later: 4, none: 5 };
export const sortSmart = (list, c) => list.slice().sort((a, b) =>
  RANK[dueStatus(a, c.wall)] - RANK[dueStatus(b, c.wall)] || a.tier - b.tier || (dueTimestamp(a) ?? Infinity) - (dueTimestamp(b) ?? Infinity));

export function line(q, c) {
  const bits = [`P${q.tier + 1}`];
  if (q.due) bits.push(`${dueStatus(q, c.wall) === 'overdue' && !q.done ? 'OVERDUE ' : ''}${q.due}${q.time ? ' ' + q.time : ''}`);
  if (q.duration) bits.push(`${q.duration}m`);
  if (q.repeat) bits.push(`repeats ${repeatShort(q.repeat)}`);
  if (q.goal) bits.push(`goal ${goalCount(q, c)}/${q.goal.target} this week`);
  if (q.subtasks.length) bits.push(`${q.subtasks.filter(s => s.done).length}/${q.subtasks.length} steps`);
  return `${q.done ? '[x]' : '[ ]'} ${q.title} | ${bits.join(' | ')} | id:${q.id}`;
}
export function detail(q, c) {
  const out = [line(q, c)];
  if (q.notes) out.push(`notes: ${q.notes}`);
  q.subtasks.forEach((s, i) => out.push(`  ${i + 1}. [${s.done ? 'x' : ' '}] ${s.title}`));
  return out.join('\n');
}

export function summary(doc, c) {
  const target = doc.settings?.target || 5;
  const by = countsByDay(doc.history);
  const istToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(c.now));
  const st = streaks(doc.history, target, new Date(c.now));
  return { target, doneToday: by.get(istToday) || 0, streak: st.current, best: st.best };
}

export function brief(doc, c) {
  const open = sortSmart(doc.quests.filter(q => !q.done), c);
  const g = { overdue: [], today: [], next7: [], later: [], undated: [], goals: [] };
  for (const q of open) {
    if (q.goal) { g.goals.push(q); continue; }
    const st = dueStatus(q, c.wall);
    (st === 'overdue' ? g.overdue : st === 'today' ? g.today : st === 'soon' || st === 'week' ? g.next7 : st === 'later' ? g.later : g.undated).push(q);
  }
  const s = summary(doc, c);
  const out = [`${c.today} (${c.tz}) | done today ${s.doneToday}/${s.target} | streak ${s.streak} (best ${s.best}) | open ${open.length}`];
  const sec = (name, list, max = 12) => {
    if (!list.length) return;
    out.push(`${name} (${list.length}):`);
    for (const q of list.slice(0, max)) out.push('- ' + line(q, c).slice(4));
    if (list.length > max) out.push(`- ...${list.length - max} more`);
  };
  sec('OVERDUE', g.overdue); sec('TODAY', g.today); sec('WEEKLY GOALS', g.goals); sec('NEXT 7 DAYS', g.next7);
  sec('NO DATE', g.undated, 10); sec('LATER', g.later, 6);
  if (!open.length) out.push('All clear: nothing open.');
  return out.join('\n');
}

export { fmtTime, parseQuest };
