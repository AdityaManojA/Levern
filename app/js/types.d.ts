// Types for Levern's JavaScript. Nothing here ships to the browser: the app is plain .js with no build step,
// and TypeScript only reads the code to report mistakes (npm run typecheck, tsconfig.json).
//
// Part 1 is the data model: what a quest, a finished-quest record, a focus session and the settings look
// like, wherever they are stored (this device, the account, a backup file). Use them from JSDoc:
//   /** @param {import('./types').Quest} q */
// Part 2 tells TypeScript about browser features and loose habits this codebase relies on.

/* ------------------------------------------------------------------ 1. the data model */

/** Priority tier: 0 is P1 (most urgent) … 5 is P6. */
export type Tier = 0 | 1 | 2 | 3 | 4 | 5;
/** A calendar day as text, 'YYYY-MM-DD', in the device's own time zone. */
export type DayStr = string;
/** A time of day as text, 'HH:MM' (24 hour). */
export type TimeStr = string;
/** Milliseconds since 1970 (Date.now()). */
export type Millis = number;

export interface Subtask { id: string; title: string; done: boolean; tier?: Tier; doneAt?: Millis | null; }

export interface Repeat {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'weekdays';
  interval?: number;
  /** Days of the week, 0 = Sunday. */
  days?: number[];
  until?: DayStr | null;
}

/** A reminder: at a moment, or a number of milliseconds before the due time. */
export interface Remind { at?: Millis; offset?: number; dismissed?: boolean; multi?: boolean; times?: TimeStr[]; }

/** A weekly goal ("gym 3 times a week"): no due day, counts completions in the week. */
export interface Goal { target: number; log: Millis[]; }

export interface Sketch { id: string; createdAt: Millis; kind: 'sketch' | 'text'; data?: string; text?: string; }

export interface Quest {
  id: string;
  title: string;
  tier: Tier;
  due: DayStr | null;
  time: TimeStr | null;
  /** Planned length in minutes. */
  duration: number | null;
  notes: string;
  subtasks: Subtask[];
  repeat: Repeat | null;
  remind: Remind | null;
  /** Minutes before the due time at which to remind (0 = at the due time). */
  alerts?: number[];
  goal?: Goal;
  sketches?: Sketch[];
  done: boolean;
  doneAt: Millis | null;
  createdAt: Millis;
  updatedAt?: Millis;
  /** How many times the deadline was moved; after the free ones, finishing earns half EXP. */
  timingChanges: number;
  timeChanged: boolean;
  lastTimingChangeAt: Millis | null;
}

/** What importers and the add sheet hand to addQuest. */
export interface QuestDraft {
  title: string;
  tier?: Tier | number;
  due?: DayStr | null;
  time?: TimeStr | null;
  duration?: number | null;
  notes?: string;
  subtasks?: (string | Subtask)[];
  repeat?: Repeat | null;
  remind?: Remind | null;
  alerts?: number[];
  goal?: { target: number };
}

/** One finished quest. EXP is worked out from these (stats.js). */
export interface HistoryEntry { id: string; questId?: string; title?: string; doneAt: Millis; tier: Tier; late?: boolean; due?: DayStr | null; penalised?: boolean; }

/** One focus session. 5 minutes of focus is 1 EXP. */
export interface Session { id?: string; at: Millis; minutes: number; questId?: string | null; }

export interface Settings {
  name?: string;
  boardName?: string;
  /** Quests a day that count as a full day. */
  target?: number;
  tierNames?: string[];
  /** "Show me on the board". */
  board?: boolean;
  profilePublic?: boolean;
  mochi?: boolean;
  mochiColor?: 'black' | 'orange';
  volume?: number;
  theme?: string;
  nudges?: Record<string, { on?: boolean; times?: TimeStr[]; intervalMode?: boolean; start?: TimeStr; end?: TimeStr; interval?: number }>;
  rankHistory?: Record<string, { rank: string; exp: number }>;
  [key: string]: unknown;
}

/** Google Calendar connection. map remembers, per quest, the event it became and what was last sent. */
export interface GcalState { connected: boolean; calendarId?: string; map: Record<string, { eventId: string; hash: string }>; twoWay?: boolean; lastSync?: Millis; lastCounts?: Record<string, number>; eventsError?: string | null; eventsAt?: Millis; eventsCount?: number; }

/** Everything on the device (store.js). The synced part is SyncDoc. */
export interface State extends SyncDoc { seeded?: boolean; gcal?: GcalState; }

/** What is kept in the account and merged between devices (syncmerge.js). */
export interface SyncDoc {
  quests: Quest[];
  /** Ids of deleted quests, so a deletion wins over an older copy. */
  tombstones: { id: string; at: Millis }[];
  history: HistoryEntry[];
  historyUpdatedAt?: Millis;
  sessions: Session[];
  sessionsUpdatedAt?: Millis;
  settings: Settings;
  settingsUpdatedAt?: Millis;
  settingsStamps?: Record<string, Millis>;
  eventMeta?: Record<string, { tier?: Tier }>;
}

/** A leaderboard entry as the app reads it (remote-*.js boardGet). */
export interface BoardEntry { name: string; exp: number; season: number; seasonExp: number; bank: number; updatedMs: Millis; hidden: boolean; past: Record<string, number>; }
/** A row on a board screen. */
export interface BoardRow { id: string; name: string; exp: number; season: number; seasonExp: number; past: Record<string, number>; me: boolean; og: boolean; }

/** Levern Plus as remembered on the device (plus.js). */
export interface Plan { plus: boolean; status: 'active' | 'trialing' | 'past_due' | 'canceled' | null; until: string | null; source: 'stripe' | 'grant' | null; at: Millis; uid: string | null; }

/** A friend or request (social.js friends()), and a guild (myGuild()). */
export interface Friend { uid: string; status: 'pending' | 'accepted'; incoming: boolean; name: string; onBoard: boolean; exp: number; season: number; seasonExp: number; }
export interface GuildMember { uid: string; name: string; onBoard: boolean; exp: number; season: number; seasonExp: number; owner: boolean; }
export interface Guild { id: string; name: string; code: string; owner: string; mine: boolean; members: GuildMember[]; }

/** Options for a request to Supabase (supa.js rest, and the server's own clients). */
export interface RestOptions { method?: string; body?: unknown; prefer?: string; anon?: boolean; }

/* ------------------------------------------------------------------ 2. the browser, as this app uses it */

declare global {
  // Features with a vendor prefix, or not in TypeScript's own list yet.
  interface Window {
    webkitAudioContext?: typeof AudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
    SpeechRecognition?: any;
    webkitSpeechRecognition?: any;
    HandwritingStroke?: any;
    /** Google Identity Services, loaded on demand (calendars.js). */
    google?: any;
    /** Handles for debugging from the console (main.js). */
    TaskFlow?: any;
    Levern?: any;
  }
  const google: any;
  interface Navigator { standalone?: boolean; brave?: any; }

  // Errors carry extra facts here: an HTTP status, a short code, what a half-finished sync had done.
  interface Error { status?: number; code?: string; reason?: string; statusCode?: number; mapping?: any; counts?: any; }

  // The app builds its screens from HTML strings and finds things with querySelector and event.target, so
  // what it holds is always an HTML element even though the DOM types only promise an Element, a Node or an
  // EventTarget. These say so once, here, instead of a cast at every call. The cost: TypeScript will not catch
  // a property used on the wrong kind of element.
  interface EventTarget { closest(selector: string): any; classList: any; dataset: any; type?: any; open?: any; }
  interface Node { tagName: any; className: any; style: any; hasAttribute(name: string): boolean; removeAttribute(name: string): void; remove(): void; close?: any; }
  interface Element { focus(options?: FocusOptions): void; blur(): void; value: any; hidden: any; tabIndex: number; inert: boolean; offsetWidth: number; offsetHeight: number; offsetTop: number; }
  interface HTMLElement { returnValue: any; showModal?: any; }
  // the date and list pickers keep their own handlers on their element (controls.js)
  interface HTMLDivElement { focusDay?: any; select?: any; ready?: any; focusList?: any; }
}
