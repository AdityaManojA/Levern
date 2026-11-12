// Copies the app modules the server functions share with the app (the EXP maths and the data packing) into
// supabase/functions/_shared/app, because a deployed function can only use files inside supabase/functions.
// Run before `supabase functions deploy` (npm run functions:prepare). The copies are not committed.
import { mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'supabase', 'functions', '_shared', 'app');
export const SHARED = ['boardserver.js', 'stats.js', 'dates.js', 'pack.js'];
mkdirSync(out, { recursive: true });
for (const f of SHARED) copyFileSync(join(root, 'app', 'js', f), join(out, f));
console.log(`copied ${SHARED.length} shared modules to supabase/functions/_shared/app`);
