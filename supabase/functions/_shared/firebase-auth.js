// Checks a Firebase ID token on the server: signed by Google for this Firebase project, and not expired.
// Plain JavaScript with Web Crypto, so the same file runs in Supabase's functions (Deno) and in the tests.
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const b64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
const json = part => JSON.parse(new TextDecoder().decode(b64url(part)));
const fail = message => Object.assign(new Error(message), { status: 401 });

let cache = { at: 0, keys: [] };
// Google's current signing keys, kept for an hour
export async function googleKeys(fetchFn = fetch, now = Date.now()) {
  if (cache.keys.length && now - cache.at < 3600000) return cache.keys;
  const r = await fetchFn(JWKS_URL);
  if (!r.ok) throw Object.assign(new Error('could not load sign-in keys'), { status: 503 });
  cache = { at: now, keys: (await r.json()).keys || [] };
  return cache.keys;
}
export const forgetKeys = () => { cache = { at: 0, keys: [] }; };

// Returns the token's claims ({ sub, email, email_verified, ... }) or throws (status 401).
// keys: a list of JWKs, or a function that returns one (googleKeys by default).
/** @param {string} token @param {{ projectId?: string, keys?: any, now?: number }} [opts] */
export async function verifyFirebaseToken(token, { projectId, keys = googleKeys, now = Date.now() } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw fail('not a sign-in token');
  let header, claims;
  try { header = json(parts[0]); claims = json(parts[1]); } catch (e) { throw fail('not a sign-in token'); }
  if (header.alg !== 'RS256' || !header.kid) throw fail('not a sign-in token');
  const secs = Math.floor(now / 1000);
  if (claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`) throw fail('token is for another project');
  if (!claims.sub || typeof claims.sub !== 'string' || claims.sub.length > 128) throw fail('token has no account');
  if (!(claims.exp > secs)) throw fail('token has expired');
  if (!(claims.iat <= secs + 300)) throw fail('token is from the future');
  const list = typeof keys === 'function' ? await keys() : keys;
  const jwk = list.find(k => k.kid === header.kid);
  if (!jwk) throw fail('token was signed with an unknown key');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw fail('token signature is wrong');
  return claims;
}
// the token from an "Authorization: Bearer ..." header
export const bearer = req => /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '')?.[1] || '';
