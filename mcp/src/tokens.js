// Personal API tokens, made in the app (Settings > Connect to Claude, app/js/apitokens.js).
// A token reads  lvn.<uid>.<secret>  and only the SHA-256 of the secret is stored, at
//   taskflowUsers/{uid}/apiTokens/{sha256 hex of secret}   { name, scope: 'read' | 'write', createdAt, lastUsedAt?, revoked? }
// The existing database rules already let a signed-in person write anything under taskflowUsers/{uid}/**, so
// no rules change is needed. Revoking deletes the document; a token whose document is gone stops working at once.
import { fromFields, docName } from './firestore.js';

const TOKEN_RE = /^lvn\.([A-Za-z0-9]{10,128})\.([A-Za-z0-9_-]{32,128})$/;

export async function sha256Hex(s) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// -> { uid, scope, name, path, lastUsedAt } or null
export async function verifyToken(fs, token) {
  const m = TOKEN_RE.exec(String(token || '').trim());
  if (!m) return null;
  const [, uid, secret] = m;
  const path = `taskflowUsers/${uid}/apiTokens/${await sha256Hex(secret)}`;
  const d = await fs.get(path);
  if (!d.exists) return null;
  const t = fromFields(d.data);
  if (t.revoked) return null;
  return { uid, scope: t.scope === 'read' ? 'read' : 'write', name: t.name || 'API token', path, lastUsedAt: t.lastUsedAt || 0 };
}

// note when a token was last used (at most once an hour, so it costs nothing on busy days)
export async function touchToken(fs, tok) {
  if (Date.now() - (tok.lastUsedAt || 0) < 3600_000) return;
  await fs.commit([{ update: { name: docName(tok.path), fields: { lastUsedAt: { integerValue: String(Date.now()) } } }, updateMask: { fieldPaths: ['lastUsedAt'] }, currentDocument: { exists: true } }]).catch(() => {});
}
