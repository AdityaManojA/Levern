// The MCP tools. Descriptions are short on purpose: a client sends the whole tool list to the model with every
// conversation, so each word here is paid for again and again. Answers are short text lines for the same reason.
import { readAccount, mutate } from './account.js';
import * as Q from './quests.js';
import { dueStatus } from '../../app/js/dates.js';

const REF = { type: 'string', description: 'Quest id, or a unique part of its title' };
const FIELDS = {
  title: { type: 'string' },
  priority: { type: 'string', description: '1-6: 1 Critical, 2 High, 3 Medium, 4 Normal (default), 5 Low, 6 Someday' },
  due: { type: 'string', description: 'YYYY-MM-DD, today, tomorrow, +3, friday, next monday... or "none"' },
  time: { type: 'string', description: '18:30 or 6:30pm, or "none"' },
  duration_min: { type: 'number' },
  notes: { type: 'string' },
  repeat: { type: 'string', description: 'daily, weekdays, weekly, alternate, monthly, yearly, "mon,wed,fri", or "none"' },
};
const ADD = {
  text: { type: 'string', description: 'Plain English, parsed like the app\'s quick add: "Call bank tomorrow 5pm p2 for 30 min". Other fields override it.' },
  ...FIELDS,
  steps: { type: 'array', items: { type: 'string' }, description: 'Sub-steps' },
  times_per_week: { type: 'number', description: 'Makes it a weekly goal (no date), 1-14' },
};
const CHANGE = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['add', 'update', 'complete', 'reopen', 'delete', 'step'] },
    quest: REF, ...ADD,
    step_action: { type: 'string', enum: ['add', 'toggle', 'remove'] },
    step: { type: 'string', description: 'Step text (add) or its number / text (toggle, remove)' },
  },
  required: ['action'],
};

export const TOOLS = [
  { name: 'get_brief', write: false, description: 'Today at a glance: progress vs daily target, streak, and open quests grouped (overdue, today, weekly goals, next 7 days, no date, later). Start here.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_quests', write: false, description: 'List quests, smart-sorted.', inputSchema: { type: 'object', properties: {
    filter: { type: 'string', enum: ['open', 'overdue', 'today', 'upcoming', 'undated', 'goals', 'done', 'all'], description: 'Default open' },
    search: { type: 'string', description: 'Only titles containing this' }, limit: { type: 'number', description: 'Default 50' } } } },
  { name: 'get_quest', write: false, description: 'One quest with its notes and numbered steps.', inputSchema: { type: 'object', properties: { quest: REF }, required: ['quest'] } },
  { name: 'add_quest', write: true, description: 'Add a quest.', inputSchema: { type: 'object', properties: ADD } },
  { name: 'update_quest', write: true, description: 'Change a quest. Only the fields given change; "none" clears a date, time or repeat.', inputSchema: { type: 'object', properties: { quest: REF, ...FIELDS }, required: ['quest'] } },
  { name: 'complete_quest', write: true, description: 'Tick a quest done (a repeating one moves to its next date; a weekly goal logs one more time). undo: true reopens it.', inputSchema: { type: 'object', properties: { quest: REF, undo: { type: 'boolean' } }, required: ['quest'] } },
  { name: 'delete_quest', write: true, description: 'Delete a quest.', inputSchema: { type: 'object', properties: { quest: REF }, required: ['quest'] } },
  { name: 'edit_steps', write: true, description: 'Add, toggle or remove a sub-step of a quest.', inputSchema: { type: 'object', properties: { quest: REF, step_action: { type: 'string', enum: ['add', 'toggle', 'remove'] }, step: { type: 'string', description: 'Text to add, or the step\'s number / text' } }, required: ['quest', 'step_action', 'step'] } },
  { name: 'apply_changes', write: true, description: 'Several changes in one save (cheaper than one call each). Each change has an action plus the same fields as the single tools.', inputSchema: { type: 'object', properties: { changes: { type: 'array', items: CHANGE } }, required: ['changes'] } },
];

/* ---------- one change ---------- */
function fieldsToPatch(a, c, { forAdd = false } = {}) {
  const p = {};
  if (a.title != null && a.title !== '') p.title = String(a.title);
  if (a.priority != null && a.priority !== '') p.tier = Q.parseTier(a.priority);
  if (a.notes != null) p.notes = String(a.notes).slice(0, 10000);
  if (a.duration_min != null) p.duration = +a.duration_min > 0 ? Math.round(+a.duration_min) : null;
  const none = v => ['none', 'clear', '-', ''].includes(String(v).trim().toLowerCase());
  if (a.due != null) { if (none(a.due)) { p.due = null; if (!forAdd) p.repeat = null; } else p.due = Q.parseDate(a.due, c); }
  if (a.time != null) p.time = none(a.time) ? null : Q.parseTime(a.time, c);
  if (a.repeat != null) p.repeat = none(a.repeat) ? null : Q.parseRepeat(a.repeat);
  return p;
}

function applyOne(doc, a, c) {
  switch (a.action) {
    case 'add': {
      let base = {};
      if (a.text) {
        const r = Q.parseQuest(String(a.text), c.wall);
        base = { title: r.title, due: r.due, time: r.time, duration: r.duration, tier: r.tier, repeat: r.repeat };
      }
      const data = { ...base, ...fieldsToPatch(a, c, { forAdd: true }) };
      if (!data.title) throw new Q.UserError('a new quest needs a title or text');
      data.steps = Array.isArray(a.steps) ? a.steps : [];
      if (a.times_per_week) data.goal = a.times_per_week;
      const q = Q.addQuest(doc, data, c);
      return `added: ${Q.line(q, c)}`;
    }
    case 'update': {
      const q = Q.findQuest(doc, a.quest);
      const p = fieldsToPatch(a, c);
      if (!Object.keys(p).length) return `nothing to change for "${q.title}"`;
      Q.updateQuest(q, p, c);
      return `updated: ${Q.line(q, c)}`;
    }
    case 'complete': {
      const q = Q.findQuest(doc, a.quest);
      if (q.done && !q.goal) return `already done: ${q.title}`;
      const r = Q.toggleDone(doc, q, c);
      if (r.blocked) return `already done for now: ${q.title} (next ${r.next})`;
      if (r.goal) return `logged: ${q.title} (${r.count}/${r.target} this week)`;
      return `done: ${q.title}${r.next ? ` (next ${r.next})` : ''}${r.half ? ' (late: half EXP)' : ''}`;
    }
    case 'reopen': {
      const q = Q.findQuest(doc, a.quest, { openFirst: false });
      if (!q.done) return `not done: ${q.title}`;
      Q.toggleDone(doc, q, c);
      return `reopened: ${q.title}`;
    }
    case 'delete': {
      const q = Q.findQuest(doc, a.quest);
      Q.deleteQuest(doc, q);
      return `deleted: ${q.title}`;
    }
    case 'step': {
      const q = Q.findQuest(doc, a.quest);
      return Q.stepChange(q, a.step_action, a.step);
    }
    default: throw new Q.UserError(`unknown action "${a.action}"`);
  }
}

/* ---------- calls ---------- */
const READ_FILTERS = {
  open: (q) => !q.done, done: q => q.done, all: () => true,
  overdue: (q, c) => !q.done && q.due && dueOf(q, c) === 'overdue',
  today: (q, c) => !q.done && q.due && dueOf(q, c) === 'today',
  upcoming: (q, c) => !q.done && q.due && ['soon', 'week', 'later'].includes(dueOf(q, c)),
  undated: q => !q.done && !q.due && !q.goal, goals: q => !q.done && !!q.goal,
};
const dueOf = (q, c) => dueStatus(q, c.wall);

// -> text. Throws Q.UserError for mistakes the model can fix.
export async function callTool(name, args, { fs, uid, scope }) {
  const tool = TOOLS.find(t => t.name === name);
  if (!tool) throw new Q.UserError(`unknown tool ${name}`);
  if (tool.write && scope !== 'write') throw new Q.UserError('this API token is read-only. Make a read & write token in Levern > Settings > Connect to Claude.');
  args ||= {};
  if (!tool.write) {
    const { doc, meta } = await readAccount(fs, uid);
    const c = Q.clock(meta.tz);
    if (name === 'get_brief') return Q.brief(doc, c);
    if (name === 'get_quest') return Q.detail(Q.findQuest(doc, args.quest, { openFirst: true }), c);
    const f = READ_FILTERS[args.filter || 'open'] || READ_FILTERS.open;
    const s = (args.search || '').toLowerCase();
    let list = doc.quests.filter(q => f(q, c) && (!s || q.title.toLowerCase().includes(s)));
    list = args.filter === 'done' ? list.sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)) : Q.sortSmart(list, c);
    const lim = Math.max(1, Math.min(200, +args.limit || 50));
    return list.length ? list.slice(0, lim).map(q => Q.line(q, c)).join('\n') + (list.length > lim ? `\n...${list.length - lim} more` : '') : 'No quests match.';
  }
  const changes = name === 'apply_changes' ? (Array.isArray(args.changes) ? args.changes : [])
    : [{ ...args, action: { add_quest: 'add', update_quest: 'update', delete_quest: 'delete', edit_steps: 'step', complete_quest: args.undo ? 'reopen' : 'complete' }[name] }];
  if (!changes.length) throw new Q.UserError('no changes given');
  if (changes.length > 50) throw new Q.UserError('at most 50 changes at once');
  const { result } = await mutate(fs, uid, (doc, ctx) => {
    const c = Q.clock(ctx.tz);
    if (name !== 'apply_changes') return [applyOne(doc, changes[0], c)];   // a mistake throws: nothing saved, isError
    return changes.map(ch => { try { return applyOne(doc, ch, c); } catch (e) { if (e instanceof Q.UserError) return `error (${ch.action}): ${e.message}`; throw e; } });
  });
  return result.join('\n');
}
