// Which database the app talks to: Firestore (remote-firebase.js) or Supabase (remote-supabase.js). Both
// offer the same calls. Set by BACKEND in config.js; Supabase is only used once its address and key are filled in.
import { BACKEND, SUPABASE } from '../config.js';
import * as fire from './remote-firebase.js';
import * as supa from './remote-supabase.js';

export const onSupabase = () => BACKEND === 'supabase' && !!SUPABASE?.url && !!SUPABASE?.key;
export const remote = () => (onSupabase() ? supa : fire);
