// How a person's Levern data is packed for their account: JSON, deflated where the browser can (deflate-raw),
// as bytes. Firestore stores the bytes in chunks, Supabase as base64 text. The reminder job reads the same
// format (scripts/reminders/send.mjs decodeDoc).
const canZip = typeof CompressionStream === 'function';
async function zip(bytes, mode) {
  const s = new Blob([bytes]).stream().pipeThrough(mode === 'in' ? new CompressionStream('deflate-raw') : new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export async function packBytes(doc) {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  return { bytes: canZip ? await zip(bytes, 'in') : bytes, z: canZip };
}
// null when there is nothing to read
export async function unpackBytes(bytes, z) {
  if (!bytes || !bytes.length) return null;
  return JSON.parse(new TextDecoder().decode(z ? await zip(bytes, 'out') : bytes));
}
export function split(bytes, size) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += size) parts.push(bytes.subarray(i, i + size));
  return parts.length ? parts : [new Uint8Array(0)];
}
export function join(parts) {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  return all;
}
// bytes as base64 text and back (in pieces: a big array can't be spread into one call)
export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromB64 = b64 => Uint8Array.from(atob(b64 || ''), c => c.charCodeAt(0));
