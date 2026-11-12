// Friends and guilds (Supabase only: supabase/migrations/0003_levern_features.sql). Everything goes through
// database functions that check who is asking; the app never reads these tables directly.
//   friends: ask someone (from their profile, or an invite link), they accept; a friends board
//   guilds:  a small group joined with an invite code, with its own board and a place on the guild board
// Someone who isn't on the leaderboard shows to friends and guildmates without a name or EXP.
import { rpc } from './supa.js';
import { onSupabase } from './remote.js';
import { seasonOf } from './stats.js';
import { shownName } from './namefilter.js';

export const available = () => onSupabase();
export const MAX_GUILD_NAME = 24;

export const friends = async () => (await rpc('friends_list')) || [];
export const requestFriend = uid => rpc('friend_request', { p_uid: uid });   // 'pending' | 'friends' | 'unknown' | 'full' | 'too-many-pending'
export const acceptFriend = uid => rpc('friend_accept', { p_uid: uid });
export const removeFriend = uid => rpc('friend_remove', { p_uid: uid });
export const myGuild = () => rpc('guild_mine');
export const createGuild = name => rpc('guild_create', { p_name: name });
export const joinGuild = code => rpc('guild_join', { p_code: code });
export const leaveGuild = () => rpc('guild_leave');
export const kickMember = uid => rpc('guild_kick', { p_uid: uid });
export const topGuilds = async (season = seasonOf()) => (await rpc('guilds_top', { p_season: season })) || [];

// ---- pure helpers (tested in tests/social.test.js) ----------------------------------------------------

// what the server's answers mean, in words
const SAID = {
  pending: 'Request sent.', friends: 'You are friends now.', unknown: "That person hasn't used Levern yet.", full: 'Your friends list is full.',
  'too-many-pending': 'You have many requests waiting. Wait for some to be answered.',
  'in-a-guild': 'You are already in a guild. Leave it first.', 'bad-name': 'Pick a name of 3 to 24 letters and numbers. Swear words and slurs are not allowed.',
  'name-taken': 'A guild already has that name.', 'no-such-code': 'No guild has that code. Check it and try again.', full_guild: 'That guild is full.',
};
export const said = (code, guild = false) => SAID[guild && code === 'full' ? 'full_guild' : code] || 'That did not work. Try again.';

// the link that adds me as a friend when someone opens it
export const inviteLink = (uid, base = location.href.split('#')[0]) => `${base}#/friends?add=${encodeURIComponent(uid)}`;
// an invite code as typed: spaces and dashes dropped, upper case
export const tidyCode = raw => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
export const validCode = code => /^[A-HJ-NP-Z2-9]{8}$/.test(code);
export const tidyGuildName = raw => String(raw || '').replace(/\s+/g, ' ').trim().slice(0, MAX_GUILD_NAME);

// Friends split into the three lists the screen shows.
export function splitFriends(list) {
  const out = { friends: [], incoming: [], outgoing: [] };
  for (const f of list || []) (f.status === 'accepted' ? out.friends : f.incoming ? out.incoming : out.outgoing).push(f);
  return out;
}
// A board of people (friends plus me, or guild members), best first: this season's EXP (0 for someone whose
// entry is from an older season), ties by all-time EXP. People off the leaderboard come last, unnamed.
// me: { uid, name, exp, seasonExp } from this device, so my own row is always current.
export function socialBoard(people, me, season = seasonOf()) {
  const rows = (people || []).filter(p => !me || p.uid !== me.uid).map(p => ({
    uid: p.uid, name: p.onBoard ? shownName(p.name) : '', onBoard: !!p.onBoard, me: false, owner: !!p.owner,
    exp: Number(p.exp) || 0, seasonExp: Number(p.season) === Number(season) ? Number(p.seasonExp) || 0 : 0,
  }));
  if (me) rows.push({ uid: me.uid, name: me.name, onBoard: true, me: true, owner: !!me.owner, exp: Number(me.exp) || 0, seasonExp: Number(me.seasonExp) || 0 });
  return rows.sort((a, b) => (b.onBoard - a.onBoard) || b.seasonExp - a.seasonExp || b.exp - a.exp || (a.uid < b.uid ? -1 : 1));
}
// a guild's season total from its members, as the guild board counts it
export const guildTotal = (members, season = seasonOf()) => (members || []).reduce((n, m) => n + (m.onBoard && Number(m.season) === Number(season) ? Number(m.seasonExp) || 0 : 0), 0);
