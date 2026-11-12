// What the handlers need, built from the function's environment. Used by every ../<name>/index.ts.
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   set by Supabase for every function
//   FIREBASE_PROJECT_ID                       taskflow-dailytracker
//   SITE_URL                                  https://getlevern.web.app (where Stripe sends people back to)
//   ALLOWED_ORIGINS                           optional, comma separated; SITE_URL when unset
//   STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET   for Levern Plus
import { verifyFirebaseToken } from './firebase-auth.js';
import { stripeClient } from './stripe.js';

// the database with the service key (past the row rules: these functions decide who may do what)
export function serviceDb({ url, key, fetch: f = fetch }) {
  const base = String(url).replace(/\/+$/, '') + '/rest/v1/';
  /** @param {string} path @param {{ method?: string, body?: unknown, prefer?: string }} [opts] */
  return async function db(path, { method = 'GET', body, prefer } = {}) {
    const r = await f(base + path, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(prefer ? { Prefer: prefer } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    if (!r.ok) { let detail = ''; try { detail = JSON.stringify(await r.json()); } catch (e) {} throw new Error(`database ${method} ${path.split('?')[0]} failed (${r.status}) ${detail}`.trim()); }
    if (r.status === 204) return null;
    try { return await r.json(); } catch (e) { return null; }
  };
}

export function makeDeps(env, extra = {}) {
  const projectId = env.FIREBASE_PROJECT_ID || 'taskflow-dailytracker';
  return {
    env,
    db: serviceDb({ url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY }),
    stripe: stripeClient({ secret: env.STRIPE_SECRET_KEY }),
    verify: token => verifyFirebaseToken(token, { projectId }),
    now: () => Date.now(),
    ...extra,
  };
}
