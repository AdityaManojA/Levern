// Levern settings that differ per install. Not secret: a Google OAuth *client ID* is public by design
// (it only works from the origins you list in Google Cloud).
//
// Google Calendar sync: paste your OAuth Web client ID below. Steps in app/CALENDAR_SETUP.md.
// Leave it empty and the "Connect Google Calendar" button stays disabled with an explanation.
export const GOOGLE_CLIENT_ID = '';

// Firebase web app (project taskflow-dailytracker): used for "Sign in with Google".
// Also public by design; access is limited by the authorised domains in Firebase Authentication.
export const FIREBASE = {
  apiKey: 'AIzaSyD7EE6-jpfNsSaMF1jVTYl19-5JCSR62bo',
  // Keep the sign-in helper on the app's domain so redirect sign-in works with storage partitioning.
  authDomain: 'getlevern.web.app',
  projectId: 'taskflow-dailytracker',
  storageBucket: 'taskflow-dailytracker.firebasestorage.app',
  messagingSenderId: '1033081200615',
  appId: '1:1033081200615:web:8890deabb080b7044a6742',
};

// Which database holds people's data: 'firebase' (Firestore) or 'supabase' (Postgres). Sign-in is Firebase
// either way. Switch to 'supabase' only after the steps in docs/SUPABASE_MIGRATION.md (tables created, Firebase
// sign-in trusted, data copied across).
/** @type {'firebase' | 'supabase'} */
export const BACKEND = 'firebase';
// Supabase project address and its publishable (anon) key. Public by design: the database rules decide what
// each signed-in person can reach. Never put the service_role key here.
export const SUPABASE = {
  url: '',   // https://<project-ref>.supabase.co
  key: '',
};

// The leaderboard's EXP worked out on the server (the board-sync function) instead of sent by the app. Turn on
// together with the admin screen's "server" board mode, once the functions are deployed. Supabase only.
// Connect to Claude (Settings): the address of the Levern MCP server (mcp/, a Cloudflare Worker), for example
// 'https://levern-mcp.<your-subdomain>.workers.dev'. Empty: the Settings card stays hidden.
export const MCP_URL = 'https://levern-mcp.thewhiskybusiness.workers.dev';

export const BOARD_SERVER_EXP = false;

// Levern Plus (a paid subscription through Stripe; Supabase only). `price` and `perks` are what the Plus screen
// shows; `features` names what is locked for people without Plus (plus.js `locked('name')`). With nothing in
// `features`, Plus unlocks nothing and is purely a way to support the app. The Plus screen stays hidden until
// `enabled` is true.
export const PLUS = {
  enabled: false,
  name: 'Levern Plus',
  price: '',          // shown as written, for example '$3 a month'
  perks: [],          // short lines shown on the Plus screen
  features: [],       // names of locked features
};

// Web push (reminders): the public half of the VAPID key pair. The private half is a GitHub secret.
export const VAPID_PUBLIC_KEY = 'BFFYPUwZevP1hkruSRWVdhcjH8aI0oBBRj_wtq8IJSneQZ90C1BZ5znqAE0bSSkg7PB98E4c1Gng4yJiTw1RCVs';
