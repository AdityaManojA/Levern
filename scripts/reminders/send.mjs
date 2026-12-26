// Levern reminder job. Runs every 5 minutes from .github/workflows/reminders.yml.
//
// For each person who turned on notifications on a device (taskflowUsers/{uid}/push/sub), it works out what
// is due now and sends a web push. Nothing is sent twice: what was sent is recorded in taskflowUsers/{uid}/push/state.
//
// Reads quests and settings from the same encoded chunks the app saves (see app/js/cloud.js), so it needs
// a service account. Needs these environment variables:
//   FIREBASE_SERVICE_ACCOUNT  the service account JSON (a GitHub secret), while the data is in Firestore
//   SUPABASE_URL, SUPABASE_SERVICE_KEY  once the data is in Supabase (supa-store.mjs); these take over when set
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT  (GitHub secrets / variables)
import { inflateRawSync } from 'node:zlib';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import webpush from 'web-push';
import { usesAlerts, alertsOf, alertLabel } from '../../app/js/alerts.js';
import { supabaseConfigured, supabaseStore } from './supa-store.mjs';

const WINDOW_MIN = 5;                        // the job runs every 5 minutes
// GitHub often runs scheduled jobs late, so a quest reminder is still sent up to an hour after its moment.
// Each reminder is recorded once it is sent (the sent keys), so a later run never sends it twice.
const CATCHUP_MIN = 60;
// deadline reminders, in minutes before the deadline, by priority (tier 0 = P1). Adjust to taste.
export const LEADS = { 0: [20, 15, 10, 5], 1: [15, 10, 5], 2: [10, 5], 3: [5], 4: [], 5: [] };
const KEEP = 600;                            // how many sent-keys to remember per person

// ---- pure helpers (exported for tests) -------------------------------------------------------------

// local date and time of day (HH:MM) for a moment, in the person's time zone
export function localParts(ms, tz = 'UTC') {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, minutes: +p.hour * 60 + +p.minute };
}
export const toMinutes = hm => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + m; };
// is the time-of-day `hm` within the last WINDOW_MIN minutes (so each slot is handled by exactly one run)?
export function inWindow(nowMinutes, hm) {
  const d = (nowMinutes - toMinutes(hm) + 1440) % 1440;
  return d < WINDOW_MIN;
}
export const addDaysStr = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// the same default nudges the app uses (app/js/nudges.js)
export const NUDGE_DEFAULTS = {
  daily: { label: "Today's quests", defaults: ['09:00'], on: true },
  water: { label: 'Drink water', defaults: ['10:00', '12:00', '14:00', '16:00', '18:00'], on: false },
  eat: { label: 'Eat something', defaults: ['08:30', '13:00', '20:00'], on: false },
  walk: { label: 'Take a walk', defaults: ['11:00', '16:00'], on: false },
};

export function generateIntervalTimes(start = '10:00', end = '22:00', intervalMins = 60) {
  const [sh, sm] = (start || '10:00').split(':').map(Number);
  const [eh, em] = (end || '22:00').split(':').map(Number);
  const interval = Math.max(15, Number(intervalMins) || 60);

  let startTotalMins = (sh || 0) * 60 + (sm || 0);
  let endTotalMins = (eh || 0) * 60 + (em || 0);

  if (endTotalMins === 0 && startTotalMins > 0) {
    endTotalMins = 1440;
  } else if (endTotalMins < startTotalMins) {
    endTotalMins += 1440;
  }

  const times = [];
  const pad = n => String(n).padStart(2, '0');
  for (let m = startTotalMins; m <= endTotalMins; m += interval) {
    const wrappedM = m % 1440;
    const h = Math.floor(wrappedM / 60);
    const min = wrappedM % 60;
    times.push(`${pad(h)}:${pad(min)}`);
    if (m === endTotalMins) break;
  }

  return [...new Set(times)];
}

export function nudgeList(settings) {
  const s = settings?.nudges || {};
  return Object.entries(NUDGE_DEFAULTS).map(([k, d]) => {
    const raw = s[k] || {};
    let times = raw.times;
    if (raw.intervalMode && raw.start && raw.end && raw.interval) {
      times = generateIntervalTimes(raw.start, raw.end, raw.interval);
    } else if (!times || !times.length) {
      times = d.defaults;
    }
    return {
      kind: k, label: d.label,
      on: raw.on ?? d.on,
      times: (times || []).slice().sort(),
    };
  });
}

// the messages due right now for one person. Returns [{ key, title, body, url }]
export function dueNow({ quests = [], settings = {}, tz = 'UTC', now = Date.now() }) {
  const lp = localParts(now, tz), out = [];
  const open = quests.filter(q => !q.done);

  // 1. quest reminders at their exact moment (a reminder that came due in the last window)
  for (const q of open) {
    if (!usesAlerts(q) && q.remind && q.remind.at && q.remind.at <= now && q.remind.at > now - CATCHUP_MIN * 60000) {
      out.push({ key: `rem-${q.id}-${q.remind.at}`, title: `Reminder: ${q.title}`, body: q.due ? `Due ${q.due}${q.time ? ` at ${q.time}` : ''}` : 'Time for this one', url: `#/quest/${encodeURIComponent(q.id)}`, tier: q.tier ?? 3 });
    }
  }

  // 2. deadlines: upcoming within the next hour, due now, and overdue (once a day, at 9:00)
  for (const q of open) {
    if (!q.due) continue;
    if (usesAlerts(q)) {
      // the quest's own reminders: each one goes off at its moment (0 = the due time)
      const tier = q.tier ?? 3;
      for (const a of alertsOf(q)) {
        const diff = a.minutes - lp.minutes;
        if (a.date !== lp.date || diff > 0 || diff <= -CATCHUP_MIN) continue;
        const link = `#/quest/${encodeURIComponent(q.id)}`;
        if (a.m === 0) out.push({ key: `now-${q.id}-${q.due}-${q.time}`, title: `Due now: ${q.title}`, body: `It was due at ${q.time || '09:00'}`, url: link, tier });
        else out.push({ key: `alert-${q.id}-${q.due}-${q.time}-${a.m}`, title: `Reminder: ${q.title}`, body: `Due at ${q.time || '09:00'} · ${alertLabel(a.m).toLowerCase()}`, url: link, tier });
      }
    } else if (q.due === lp.date && q.time) {
      const t = toMinutes(q.time), diff = t - lp.minutes;
      const tier = q.tier ?? 3;
      for (const lead of LEADS[tier] || []) {
        if (diff > lead - WINDOW_MIN && diff <= lead) out.push({ key: `lead-${q.id}-${q.due}-${q.time}-${lead}`, title: `Due in ${lead} min: ${q.title}`, body: `P${tier + 1} · due at ${q.time}`, url: `#/quest/${encodeURIComponent(q.id)}`, tier });
      }
      if (diff <= 0 && diff > -CATCHUP_MIN) out.push({ key: `now-${q.id}-${q.due}-${q.time}`, title: `Due now: ${q.title}`, body: `It was due at ${q.time}`, url: `#/quest/${encodeURIComponent(q.id)}`, tier: q.tier ?? 3 });
    }
    if (q.due === lp.date && !q.time && !usesAlerts(q) && inWindow(lp.minutes, '09:00')) {
      out.push({ key: `today-${q.id}-${q.due}`, title: `Due today: ${q.title}`, body: 'Finish it, or move its date', url: `#/quest/${encodeURIComponent(q.id)}`, tier: q.tier ?? 3 });
    }
    if (q.due < lp.date && inWindow(lp.minutes, '09:00')) {
      out.push({ key: `overdue-${q.id}-${lp.date}`, title: `Overdue: ${q.title}`, body: `Was due ${q.due}`, url: `#/quest/${encodeURIComponent(q.id)}`, tier: q.tier ?? 3 });
    }
  }

  // 3. daily summary and the nudges (water, meals, walks) at the times each person picked
  for (const n of nudgeList(settings)) {
    if (!n.on) continue;
    for (const hm of n.times) {
      if (!inWindow(lp.minutes, hm)) continue;
      if (n.kind === 'daily') {
        const count = open.filter(q => q.due === lp.date || (q.due && q.due < lp.date)).length;
        out.push({ key: `daily-${lp.date}-${hm}`, title: count ? `${count} quest${count === 1 ? '' : 's'} for today` : 'Nothing due today', body: count ? 'Open Levern to see them' : 'A clear day', url: '#/home' });
      } else {
        out.push({ key: `${n.kind}-${lp.date}-${hm}`, title: n.label, body: NUDGE_BODY[n.kind], url: '#/home' });
      }
    }
  }
  // the most important first: when several arrive together, P1 goes out before P2, and so on
  return out.sort((a, b) => (a.tier ?? 9) - (b.tier ?? 9));
}
const NUDGE_BODY = { water: 'Time for a glass of water.', eat: 'Time to eat something.', walk: 'Stand up and move for a few minutes.' };

// decode the saved document: chunks are concatenated, then inflated when `z` is set (app/js/cloud.js pack/unpack)
export function decodeDoc(parts, z) {
  const all = Buffer.concat(parts.map(p => Buffer.from(p)));
  if (!all.length) return null;
  return JSON.parse((z ? inflateRawSync(all) : all).toString('utf8'));
}

// ---- the job ---------------------------------------------------------------------------------------

// Where the job reads people's data from. Both stores offer the same four calls:
//   people()            [{ uid, sub }]: everyone with a push address
//   load(uid)           { doc, tz }: their Levern data and time zone
//   sent(uid)           the keys already sent to them
//   saveSent(uid, keys) remember what was sent;  dropSub(uid): forget an address that no longer works
export function firestoreStore(db) {
  const refs = new Map();
  const user = uid => db.collection('taskflowUsers').doc(uid);
  return {
    async people() {
      const subs = await db.collectionGroup('push').get(), out = [];
      for (const snap of subs.docs) {
        if (snap.id !== 'sub') continue;
        const uid = snap.ref.parent.parent.id;
        // people can create nested docs under their own tree; only the real address counts, not .../x/<other uid>/push/sub
        if (snap.ref.path !== `taskflowUsers/${uid}/push/sub`) continue;
        refs.set(uid, snap.ref);
        out.push({ uid, sub: snap.data() });
      }
      return out;
    },
    async load(uid) {
      const metaSnap = await user(uid).get();
      const md = metaSnap.exists ? metaSnap.data() : {};
      const chunks = await Promise.all(Array.from({ length: md.chunks || 0 }, (_, i) => user(uid).collection('chunks').doc(String(i)).get()));
      return { doc: decodeDoc(chunks.map(c => (c.exists ? c.get('b') : Buffer.alloc(0))), md.z) || {}, tz: md.tz || 'UTC' };
    },
    async sent(uid) { return ((await user(uid).collection('push').doc('state').get()).data() || {}).sent || []; },
    saveSent: (uid, keys) => user(uid).collection('push').doc('state').set({ sent: keys, updatedAt: FieldValue.serverTimestamp() }, { merge: true }),
    dropSub: uid => refs.get(uid)?.delete(),
  };
}

// One run. send(sub, payload) delivers one notification (web push, or a stand-in in the tests).
export async function runJob(store, { now = Date.now(), send }) {
  let sent = 0, skipped = 0, failed = 0;
  for (const { uid, sub } of await store.people()) {
    if (!sub?.endpoint) continue;
    try {
      const { doc, tz } = await store.load(uid);
      const seen = new Set(await store.sent(uid));
      const items = dueNow({ quests: doc.quests || [], settings: doc.settings || {}, tz, now })
        .filter(m => !seen.has(m.key));
      skipped += items.length === 0 ? 1 : 0;
      for (const m of items) {
        try {
          await send(sub, { title: m.title, body: m.body, url: m.url, tag: m.key.split('-')[0] });
          seen.add(m.key); sent++;
        } catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) { await store.dropSub(uid); console.log('removed a subscription that is no longer valid'); break; }
          failed++; console.warn('send failed', e.statusCode || e.message);
        }
      }
      if (items.length) await store.saveSent(uid, [...seen].slice(-KEEP));
    } catch (e) { failed++; console.warn('person skipped:', e.message); }
  }
  return { sent, failed, peopleWithNothingDue: skipped };
}

async function main() {
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:taskflow@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const now = Date.now();
  // once the data has moved to Supabase (SUPABASE_URL and SUPABASE_SERVICE_KEY set), read it from there
  let store, from = 'firestore';
  if (supabaseConfigured()) { store = await supabaseStore(); from = 'supabase'; }
  else {
    const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null');
    if (!sa) throw new Error('FIREBASE_SERVICE_ACCOUNT is not set');
    initializeApp({ credential: cert(sa) });
    store = firestoreStore(getFirestore());
  }
  const out = await runJob(store, { now, send: (sub, payload) => webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 3600 }) });
  console.log(JSON.stringify({ at: new Date(now).toISOString(), from, ...out }));
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('send.mjs')) {
  main().catch(e => { console.error(e); process.exit(1); });
}
