// Firestore over REST, with no SDK, so it runs in a Cloudflare Worker (or Node 22) as it is.
// The project is on the free Spark plan (no Cloud Functions), so this server signs in as the project's
// service account: a JWT signed with WebCrypto is exchanged for an OAuth access token.
// The service account can reach any document; the server only ever touches taskflowUsers/{uid} for the
// uid a valid API token belongs to (tokens.js).

const PROJECT = 'taskflow-dailytracker';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
export const docName = path => `projects/${PROJECT}/databases/(default)/documents/${path}`;

const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlStr = s => b64url(new TextEncoder().encode(s));

// Access token from a service account JSON ({ client_email, private_key }). Cached until shortly before expiry.
export function serviceAccountAuth(sa, fetchFn = fetch) {
  let cached = null, key = null;
  return async () => {
    if (cached && cached.exp > Date.now() + 60_000) return cached.token;
    if (!key) {
      const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
      const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
      key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    }
    const now = Math.floor(Date.now() / 1000);
    const head = b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = b64urlStr(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${claim}`));
    const res = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${head}.${claim}.${b64url(sig)}`,
    });
    if (!res.ok) throw new Error(`service account sign-in failed (${res.status})`);
    const j = await res.json();
    cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
    return cached.token;
  };
}

// typed Firestore values <-> plain JS (only the types Levern's documents use)
export function fromValue(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('bytesValue' in v) return Uint8Array.from(atob(v.bytesValue), c => c.charCodeAt(0));
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  return null;
}
export const fromFields = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, fromValue(v)]));
export function toValue(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (x instanceof Uint8Array) return { bytesValue: btoa(String.fromCharCode(...x)) };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  return { mapValue: { fields: toFields(x) } };
}
export const toFields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toValue(v)]));

// btoa over a big byte array: String.fromCharCode(...bytes) overflows the stack past ~100k, so go in slices
export function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// getToken: async () => OAuth access token (service account) or a Firebase ID token (tests, own account only)
export function firestore(getToken, fetchFn = fetch) {
  const call = async (method, url, body) => {
    const res = await fetchFn(url, {
      method, headers: { Authorization: `Bearer ${await getToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    return { status: res.status, json };
  };
  return {
    // -> { exists, data, updateTime }
    async get(path) {
      const { status, json } = await call('GET', `${BASE}/${path}`);
      if (status === 404) return { exists: false, data: null, updateTime: null };
      if (status !== 200) throw new Error(`Firestore read ${path}: ${json.error?.message || status}`);
      return { exists: true, data: json.fields || {}, updateTime: json.updateTime };
    },
    // writes: Firestore REST Write objects. -> { ok, conflict }
    async commit(writes) {
      const { status, json } = await call('POST', `${BASE}:commit`, { writes });
      if (status === 200) return { ok: true };
      const msg = json.error?.message || String(status);
      if (status === 409 || json.error?.status === 'FAILED_PRECONDITION' || /precondition/i.test(msg)) return { ok: false, conflict: true };
      throw new Error(`Firestore write: ${msg}`);
    },
  };
}
