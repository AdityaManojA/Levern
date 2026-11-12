// Bring quests in from other apps: a Todoist export or template (CSV), a Notion database export (CSV), any
// spreadsheet saved as CSV, or a plain list with one task per line. Everything here is pure: text in, quest
// drafts out ({ title, tier, due, time, notes, subtasks, repeat }); Settings shows how many it found and adds
// them with the usual addQuest. Finished tasks are left behind. Covered by tests/importers.test.js.
import { parseQuest } from './parse.js';
import { toStr } from './dates.js';

export const MAX_IMPORT = 500;

// ---- CSV ------------------------------------------------------------------------------------------------
// Rows of cells. Handles quoted cells, doubled quotes, commas and line breaks inside quotes, a leading BOM,
// Windows line endings, and semicolons or tabs as the separator (spreadsheets in many countries save those).
export function parseCSV(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] || '';
  const count = ch => { let n = 0, inQ = false; for (const c of first) { if (c === '"') inQ = !inQ; else if (c === ch && !inQ) n++; } return n; };
  const sep = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [], cell = '', inQ = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQ) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else cell += c;
    } else if (c === '"' && cell === '') inQ = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows;
}
// rows as objects keyed by the header, lower-cased and trimmed
export function table(rows) {
  if (!rows.length) return { head: [], items: [] };
  const head = rows[0].map(h => h.trim().toLowerCase());
  return { head, items: rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()]))) };
}

// ---- dates ----------------------------------------------------------------------------------------------
const pad = n => String(n).padStart(2, '0');
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const clock = (h, m, ap) => { h = +h; if (ap) { ap = ap.toLowerCase(); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; } return h < 24 && +m < 60 ? `${pad(h)}:${pad(+m || 0)}` : null; };
// A date as other apps write it → { due: 'YYYY-MM-DD', time: 'HH:MM' | null, repeat }. Understands ISO
// (2026-11-20, 2026-11-20T15:30), "November 20, 2026 3:30 PM" (Notion), "20 Nov 2026", 20/11/2026 and
// 11/20/2026 (day first unless that can't be), a range (the start is used), and, last, the words Levern
// itself understands ("tomorrow 5pm", "every monday"). null when it is not a date.
export function readDate(raw, now = new Date()) {
  let s = String(raw || '').trim();
  if (!s) return null;
  s = s.split(/\s*(?:→|->|–|—)\s*/)[0].trim();
  const timeOf = rest => { const t = /(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap]m)?|(\d{1,2})\s*([ap]m)/i.exec(rest || ''); return t ? (t[4] ? clock(t[4], 0, t[5]) : clock(t[1], t[2], t[3])) : null; };
  const ok = (y, m, d, rest) => { const dt = new Date(+y, +m - 1, +d); return dt.getFullYear() === +y && dt.getMonth() === +m - 1 && dt.getDate() === +d ? { due: toStr(dt), time: timeOf(rest), repeat: null } : null; };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(.*))?$/.exec(s);
  if (m) {
    // a time with a zone ("...T10:00:00Z", "+05:30") is that moment in this device's own time
    if (m[4] && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(m[4])) { const dt = new Date(s.replace(' ', 'T')); if (!isNaN(+dt)) return { due: toStr(dt), time: `${pad(dt.getHours())}:${pad(dt.getMinutes())}`, repeat: null }; }
    return ok(m[1], m[2], m[3], m[4]);
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(.*)$/.exec(s);          // November 20, 2026
  if (m) { const i = MONTHS.findIndex(x => x.startsWith(m[1].toLowerCase().slice(0, 3))); if (i >= 0) return ok(m[3], i + 1, m[2], m[4]); }
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})(.*)$/.exec(s);          // 20 Nov 2026
  if (m) { const i = MONTHS.findIndex(x => x.startsWith(m[2].toLowerCase().slice(0, 3))); if (i >= 0) return ok(m[3], i + 1, m[1], m[4]); }
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(.*)$/.exec(s);                                    // 20/11/2026 or 11/20/2026
  if (m) return +m[2] > 12 ? ok(m[3], m[1], m[2], m[4]) : ok(m[3], m[2], m[1], m[4]);
  const p = parseQuest('x ' + s, now);
  return p.due ? { due: p.due, time: p.time || null, repeat: p.repeat || null } : null;
}

// ---- which app wrote this -------------------------------------------------------------------------------
const TITLE = ['title', 'name', 'task', 'task name', 'content', 'summary', 'subject', 'to do', 'todo', 'item', 'quest'];
const DATE = ['due', 'due date', 'date', 'deadline', 'do date', 'when', 'start', 'start date'];
const TIME = ['time', 'due time'];
const NOTES = ['notes', 'note', 'description', 'details', 'comment', 'comments'];
const PRIORITY = ['priority', 'prio', 'importance'];
const DONE = ['done', 'completed', 'complete', 'status', 'checked', 'finished'];
const pick = (item, names) => { for (const n of names) if (item[n]) return item[n]; return ''; };
const isDone = v => /^(yes|true|done|complete|completed|checked|x|✓|✔|1|finished|closed|archived)$/i.test(String(v || '').trim());

export function detect(text) {
  const rows = parseCSV(String(text || '').split(/\r?\n/).slice(0, 5).join('\n'));
  const head = (rows[0] || []).map(h => h.trim().toLowerCase());
  if (head.includes('type') && head.includes('content') && head.includes('priority')) return 'todoist';
  if (head.length > 1 && head.some(h => TITLE.includes(h))) return 'csv';
  return 'list';
}

// Todoist's priority column: 1 is the most urgent. Levern has six (P1 … P6, tier 0 … 5); Todoist's
// "no priority" (4) lands on Levern's everyday tier.
const todoistTier = p => ({ 1: 0, 2: 1, 3: 2, 4: 3 })[+p] ?? 3;
// words → tier: "high", "p1", "urgent", "2", "low" …
export function readTier(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 3;
  const p = /^p?\s*([1-6])$/.exec(s);
  if (p) return +p[1] - 1;
  if (/urgent|critical|highest|asap/.test(s)) return 0;
  if (/high|important/.test(s)) return 1;
  if (/medium|normal|mid/.test(s)) return 3;
  if (/lowest|someday|none/.test(s)) return 5;
  if (/low/.test(s)) return 4;
  return 3;
}

function fromTodoist(items, now) {
  const out = [];
  let last = null;
  for (const it of items) {
    const type = (it.type || '').toLowerCase(), content = (it.content || '').replace(/^\*\s+/, '').trim();
    if (type === 'note') { if (last && content) last.notes = last.notes ? last.notes + '\n' + content : content; continue; }
    if (type !== 'task' || !content) continue;
    // an indented task belongs to the one above it
    if (+it.indent > 1 && last) { last.subtasks.push(content); continue; }
    const d = readDate(it.date, now);
    last = { title: content, tier: todoistTier(it.priority), due: d?.due || null, time: d?.time || null, repeat: d?.repeat || null, notes: it.description || '', subtasks: [] };
    out.push(last);
  }
  return out;
}
function fromTable(items, now) {
  const out = [];
  for (const it of items) {
    const title = pick(it, TITLE);
    if (!title || isDone(pick(it, DONE))) continue;
    const d = readDate(pick(it, DATE), now), t = pick(it, TIME), time = t ? readDate('2000-01-01 ' + t)?.time : null;
    out.push({ title, tier: readTier(pick(it, PRIORITY)), due: d?.due || null, time: time || d?.time || null, repeat: d?.repeat || null, notes: pick(it, NOTES), subtasks: [] });
  }
  return out;
}
// one task per line; "- [x] done ones" and empty lines are skipped; the words Levern understands are read
// ("Call mum tomorrow 5pm p1")
function fromList(text, now) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^\s*(?:[-*+]\s*)?\[[xX✓]\]/.test(line)) continue;
    const s = line.replace(/^\s*(?:[-*+•]|\d+[.)])\s*/, '').replace(/^\[\s?\]\s*/, '').trim();
    if (!s) continue;
    const p = parseQuest(s, now);
    out.push({ title: p.title || s, tier: p.tier ?? 3, due: p.due || null, time: p.time || null, repeat: p.repeat || null, notes: '', subtasks: [] });
  }
  return out;
}

const clean = q => ({ ...q, title: q.title.replace(/\s+/g, ' ').trim().slice(0, 200), notes: String(q.notes || '').slice(0, 5000), subtasks: q.subtasks.map(s => s.slice(0, 200)).slice(0, 50) });
const keyOf = q => `${q.title.toLowerCase()}|${q.due || ''}`;

// The whole import: { kind, quests, skipped }. existing: the quests already in Levern, so the same task (same
// title and date, still open) is not added twice; skipped counts those plus anything over the limit.
export function importQuests(text, { existing = [], now = new Date() } = {}) {
  const kind = detect(text);
  const found = (kind === 'list' ? fromList(text, now) : (kind === 'todoist' ? fromTodoist : fromTable)(table(parseCSV(text)).items, now)).map(clean).filter(q => q.title);
  const seen = new Set(existing.filter(q => !q.done).map(q => keyOf({ title: String(q.title || ''), due: q.due })));
  const quests = [];
  let skipped = 0;
  for (const q of found) {
    if (seen.has(keyOf(q)) || quests.length >= MAX_IMPORT) { skipped++; continue; }
    seen.add(keyOf(q)); quests.push(q);
  }
  return { kind, quests, skipped };
}
export const KIND_LABEL = { todoist: 'Todoist', csv: 'spreadsheet', list: 'list' };
