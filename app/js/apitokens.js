// Personal API tokens for the Levern MCP server (mcp/), so Claude can read and change this person's quests.
// A token reads  lvn.<uid>.<secret>  and is shown once. Only the SHA-256 of the secret is saved, at
//   taskflowUsers/{uid}/apiTokens/{sha256 hex}   { name, scope: 'read' | 'write', createdAt, lastUsedAt? }
// which the existing database rules already allow (each person owns taskflowUsers/{uid}/**). Revoking deletes
// the document, and the server stops accepting the token straight away.
import * as account from './account.js';
import { FIRESTORE_COLLECTIONS as C } from './constants.js';
import { MCP_URL } from '../config.js';

export const mcpUrl = () => String(MCP_URL || '').replace(/\/+$/, '');
export const available = () => !!mcpUrl() && !!account.user();

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function sha256Hex(s) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

let cache = null;   // [{ id, name, scope, createdAt, lastUsedAt }] once loaded
export const cached = () => cache;

export async function list() {
  const u = account.user(); if (!u) return (cache = []);
  const { db, F } = await account.database();
  await account.firebaseUser();
  const snap = await F.getDocs(F.collection(db, C.USERS, u.uid, 'apiTokens'));
  cache = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return cache;
}

// -> { token, url, header } (the token is never shown again)
export async function create(name, scope) {
  const u = account.user(); if (!u) throw new Error('Sign in first.');
  const secret = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const { db, F } = await account.database();
  await account.firebaseUser();
  await F.setDoc(F.doc(db, C.USERS, u.uid, 'apiTokens', await sha256Hex(secret)), {
    name: String(name || 'Claude').trim().slice(0, 40) || 'Claude', scope: scope === 'read' ? 'read' : 'write', createdAt: Date.now(),
  });
  const token = `lvn.${u.uid}.${secret}`;
  await list().catch(() => {});
  return { token, url: `${mcpUrl()}/mcp/${token}`, endpoint: `${mcpUrl()}/mcp` };
}

export async function revoke(id) {
  const u = account.user(); if (!u) return;
  const { db, F } = await account.database();
  await F.deleteDoc(F.doc(db, C.USERS, u.uid, 'apiTokens', id));
  await list().catch(() => {});
}
