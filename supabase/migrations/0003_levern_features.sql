-- Levern features that need a server: Levern Plus (billing), friends, guilds, the admin screen, and EXP
-- worked out on the server. Run after 0001_levern.sql. Safe to run again.
--
-- Nothing here is reachable by reading or writing a table directly: every table has row level security with
-- no rule (or a read-own rule), and the app goes through the functions below, which check who is asking.
--   entitlements          who has Levern Plus (written by the Stripe webhook, or granted by the owner)
--   stripe_events         webhook events already handled, so none is applied twice
--   friends               friend requests and friendships
--   guilds, guild_members small groups with their own board
--   app_config            switches (board_mode: 'client' or 'server')

-- ------------------------------------------------------------------------------------------------- owner
-- the same owner accounts as firestore.rules and 0001 (usage counts)
create or replace function public.is_admin() returns boolean
language sql stable
as $$
  select public.fb_uid() is not null and (auth.jwt()->>'email_verified')::boolean is true
    and auth.jwt()->>'email' in ('adityamanoja@gmail.com', 'aditya.dev.org@gmail.com')
$$;

create table if not exists public.app_config (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_config enable row level security;
insert into public.app_config (key, value) values ('board_mode', '"client"') on conflict (key) do nothing;
create or replace function public.config_text(p_key text) returns text
language sql stable security definer set search_path = public
as $$ select value #>> '{}' from public.app_config where key = p_key $$;

-- ------------------------------------------------------------------------------------------- Levern Plus
create table if not exists public.entitlements (
  uid                 text primary key,
  plan                text not null default 'plus' check (plan in ('plus')),
  status              text not null check (status in ('active', 'trialing', 'past_due', 'canceled')),
  source              text not null default 'stripe' check (source in ('stripe', 'grant')),
  stripe_customer     text,
  stripe_subscription text,
  period_end          timestamptz,           -- paid (or granted) until; null: no end
  updated_at          timestamptz not null default now()
);
create index if not exists entitlements_customer on public.entitlements (stripe_customer);
alter table public.entitlements enable row level security;
drop policy if exists entitlements_own on public.entitlements;
create policy entitlements_own on public.entitlements for select to anon, authenticated using (uid = public.fb_uid());

create table if not exists public.stripe_events (
  id text primary key,
  at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;

-- Plus is on while the subscription is active or trialing, or, once cancelled or unpaid, until the time
-- already paid for runs out
create or replace function public.has_plus(p_uid text) returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.entitlements e where e.uid = p_uid
    and (e.status in ('active', 'trialing') or (e.period_end is not null and e.period_end > now()))
    and (e.period_end is null or e.period_end > now() - interval '3 days'))
$$;
-- what the app asks on start: { plus, status, until }
create or replace function public.my_plan() returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('plus', public.has_plus(public.fb_uid()),
    'status', (select status from public.entitlements where uid = public.fb_uid()),
    'until', (select period_end from public.entitlements where uid = public.fb_uid()),
    'source', (select source from public.entitlements where uid = public.fb_uid()))
$$;

-- ------------------------------------------------------------------------------ board: moderation, server EXP
alter table public.board add column if not exists mod text check (mod in ('banned', 'renamed'));

-- Replaces 0001's guard. As before it caps how fast an entry can grow. Added:
--   * moderation: a banned entry stays hidden with no name; a renamed one keeps the name the owner gave it
--   * board_mode 'server': EXP comes only from the server (the board-sync function reads the person's own
--     synced data and works it out with the app's own maths). The app can still join, leave and rename, but
--     any numbers it sends are ignored, so they can't be made up by calling the database directly.
create or replace function public.board_guard() returns trigger
language plpgsql
as $$
declare
  v_now    timestamptz := now();
  v_season integer := floor((extract(epoch from v_now) * 1000 - 1791743400000) / 1209600000)::integer + 1;
  v_server boolean := coalesce(public.config_text('board_mode'), 'client') = 'server';
  v_room   numeric;
  v_same   boolean;
  v_gain   integer;
  v_key    text;
begin
  if public.fb_uid() is null then return new; end if;   -- the server's own writes
  new.updated_at := v_now;
  if tg_op = 'INSERT' then new.mod := null; else new.mod := old.mod; end if;
  if new.mod = 'banned' then new.hidden := true; new.name := ''; end if;
  if new.mod = 'renamed' then new.name := old.name; end if;
  if length(new.name) > 30
     or lower(new.name) ~ '(fuck|cunt|nigg|fagg|whore|bitch|motherf|asshole|dickhead|cocksuck|retard|tranny|chutiya|madarchod|bhenchod|behenchod|bhosdi|thayoli|thaayoli|thallipoli|pundachi|kandaroli|poorimon|pulayadi|thevidiya)' then
    raise exception 'board entry not allowed' using errcode = '42501';
  end if;
  if v_server then
    if tg_op = 'INSERT' then
      new.exp := 0; new.season := v_season; new.season_exp := 0; new.bank := 0; new.past := '{}'::jsonb;
    else
      new.exp := old.exp; new.season := old.season; new.season_exp := old.season_exp; new.bank := old.bank; new.past := old.past;
    end if;
    return new;
  end if;
  if jsonb_typeof(new.past) <> 'object' or (select count(*) from jsonb_object_keys(new.past)) > 60
     or new.exp < 0 or new.season_exp < 0 or new.season_exp > new.exp
     or new.season not in (v_season, v_season - 1)
     or new.bank < 0 or new.bank > 60 then
    raise exception 'board entry not allowed' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.exp > 3000 or new.season_exp > 420 or new.bank <> 0 or new.past <> '{}'::jsonb then
      raise exception 'board entry starts too high' using errcode = '42501';
    end if;
    return new;
  end if;
  v_room := old.bank + 60 * extract(epoch from (v_now - old.updated_at)) / 3600;
  v_same := new.season = old.season;
  v_key  := old.season::text;
  if new.past <> old.past and not (not v_same and (new.past - v_key) = (old.past - v_key) and new.past -> v_key = to_jsonb(old.season_exp)) then
    raise exception 'past seasons cannot be changed' using errcode = '42501';
  end if;
  v_gain := case when v_same then new.season_exp - old.season_exp else new.season_exp end;
  if new.season < old.season or new.bank > v_room - greatest(new.exp - old.exp, v_gain, 0) then
    raise exception 'board entry grew too fast' using errcode = '42501';
  end if;
  return new;
end
$$;

-- ----------------------------------------------------------------------------------------------- friends
-- one row per pair, a < b. requested_by asked; the other one accepts.
create table if not exists public.friends (
  a            text not null,
  b            text not null,
  status       text not null default 'pending' check (status in ('pending', 'accepted')),
  requested_by text not null,
  created_at   timestamptz not null default now(),
  primary key (a, b),
  check (a < b and requested_by in (a, b))
);
create index if not exists friends_b on public.friends (b);
alter table public.friends enable row level security;

create or replace function public.friend_request(p_uid text) returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_me text := public.fb_uid();
  v_a  text; v_b text; v_row public.friends;
begin
  if v_me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if p_uid is null or p_uid = v_me or length(p_uid) > 128 then raise exception 'not a person you can add' using errcode = '22023'; end if;
  -- only people who have used Levern (have data, or are on the board) can be added: no fishing for ids
  if not exists (select 1 from public.user_data where uid = p_uid) and not exists (select 1 from public.board where uid = p_uid) then return 'unknown'; end if;
  v_a := least(v_me, p_uid); v_b := greatest(v_me, p_uid);
  select * into v_row from public.friends where a = v_a and b = v_b for update;
  if found then
    if v_row.status = 'accepted' then return 'friends'; end if;
    if v_row.requested_by = v_me then return 'pending'; end if;
    update public.friends set status = 'accepted' where a = v_a and b = v_b;   -- they had already asked me
    return 'friends';
  end if;
  if (select count(*) from public.friends where a = v_me or b = v_me) >= 200 then return 'full'; end if;
  if (select count(*) from public.friends where requested_by = v_me and status = 'pending') >= 30 then return 'too-many-pending'; end if;
  insert into public.friends (a, b, requested_by) values (v_a, v_b, v_me);
  return 'pending';
end
$$;
create or replace function public.friend_accept(p_uid text) returns boolean
language plpgsql security definer set search_path = public
as $$
declare v_me text := public.fb_uid();
begin
  if v_me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  update public.friends set status = 'accepted'
    where a = least(v_me, p_uid) and b = greatest(v_me, p_uid) and status = 'pending' and requested_by <> v_me;
  return found;
end
$$;
-- unfriend, decline a request, or take back my own
create or replace function public.friend_remove(p_uid text) returns boolean
language plpgsql security definer set search_path = public
as $$
declare v_me text := public.fb_uid();
begin
  if v_me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  delete from public.friends where a = least(v_me, p_uid) and b = greatest(v_me, p_uid);
  return found;
end
$$;
-- My friends and requests: [{ uid, status, incoming, name, exp, season, seasonExp }]. A friend who is not on
-- the board (or left it) has no name or EXP: being friends does not override their choice to stay off it.
create or replace function public.friends_list() returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'uid', o.uid, 'status', o.status, 'incoming', o.incoming,
      'name', coalesce(b.name, ''), 'onBoard', b.uid is not null,
      'exp', coalesce(b.exp, 0), 'season', coalesce(b.season, 0), 'seasonExp', coalesce(b.season_exp, 0)) order by o.status, o.created_at), '[]'::jsonb)
  from (select case when f.a = public.fb_uid() then f.b else f.a end as uid, f.status, f.requested_by <> public.fb_uid() as incoming, f.created_at
        from public.friends f where public.fb_uid() in (f.a, f.b)) o
  left join public.board b on b.uid = o.uid and not b.hidden
$$;

-- ------------------------------------------------------------------------------------------------ guilds
create table if not exists public.guilds (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 3 and 24),
  owner_uid  text not null,
  code       text not null unique,          -- the invite code members share
  created_at timestamptz not null default now()
);
create unique index if not exists guilds_name on public.guilds (lower(name));
create table if not exists public.guild_members (
  uid       text primary key,               -- one guild per person
  guild_id  uuid not null references public.guilds (id) on delete cascade,
  joined_at timestamptz not null default now()
);
create index if not exists guild_members_guild on public.guild_members (guild_id);
alter table public.guilds enable row level security;
alter table public.guild_members enable row level security;

create or replace function public.guild_create(p_name text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_me   text := public.fb_uid();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_id   uuid; v_code text;
begin
  if v_me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if exists (select 1 from public.guild_members where uid = v_me) then return jsonb_build_object('error', 'in-a-guild'); end if;
  if length(v_name) not between 3 and 24 or v_name !~ '^[[:alnum:] _.''-]+$'
     or lower(v_name) ~ '(fuck|cunt|nigg|fagg|whore|bitch|motherf|asshole|dickhead|cocksuck|retard|tranny|chutiya|madarchod|bhenchod|behenchod|bhosdi|thayoli|thaayoli|thallipoli|pundachi|kandaroli|poorimon|pulayadi|thevidiya)' then
    return jsonb_build_object('error', 'bad-name');
  end if;
  if exists (select 1 from public.guilds where lower(name) = lower(v_name)) then return jsonb_build_object('error', 'name-taken'); end if;
  -- 8 characters, no look-alikes (0/O, 1/I/L)
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '') into v_code from generate_series(1, 8);
  insert into public.guilds (name, owner_uid, code) values (v_name, v_me, v_code) returning id into v_id;
  insert into public.guild_members (uid, guild_id) values (v_me, v_id);
  return jsonb_build_object('id', v_id, 'code', v_code);
end
$$;
create or replace function public.guild_join(p_code text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_me text := public.fb_uid();
  v_id uuid;
begin
  if v_me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if exists (select 1 from public.guild_members where uid = v_me) then return jsonb_build_object('error', 'in-a-guild'); end if;
  select id into v_id from public.guilds where code = upper(btrim(coalesce(p_code, ''))) for update;
  if not found then return jsonb_build_object('error', 'no-such-code'); end if;
  if (select count(*) from public.guild_members where guild_id = v_id) >= 30 then return jsonb_build_object('error', 'full'); end if;
  insert into public.guild_members (uid, guild_id) values (v_me, v_id);
  return jsonb_build_object('id', v_id);
end
$$;
-- Leave my guild. If the owner leaves, the longest-standing member takes over; the last one out closes it.
create or replace function public.guild_leave() returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_me text := public.fb_uid();
  v_id uuid; v_next text;
begin
  if v_me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  delete from public.guild_members where uid = v_me returning guild_id into v_id;
  if v_id is null then return false; end if;
  select uid into v_next from public.guild_members where guild_id = v_id order by joined_at, uid limit 1;
  if v_next is null then delete from public.guilds where id = v_id;
  else update public.guilds set owner_uid = v_next where id = v_id and owner_uid = v_me;
  end if;
  return true;
end
$$;
-- the guild's owner removes a member
create or replace function public.guild_kick(p_uid text) returns boolean
language plpgsql security definer set search_path = public
as $$
declare v_me text := public.fb_uid();
begin
  if v_me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  delete from public.guild_members m using public.guilds g
    where m.guild_id = g.id and g.owner_uid = v_me and m.uid = p_uid and p_uid <> v_me;
  return found;
end
$$;
-- My guild, with its members' board entries (a member who is off the board shows without a name or EXP).
-- null when I'm not in one. The invite code is only ever returned to members.
create or replace function public.guild_mine() returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'code', g.code, 'owner', g.owner_uid, 'mine', g.owner_uid = public.fb_uid(),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('uid', m.uid, 'name', coalesce(b.name, ''), 'onBoard', b.uid is not null,
        'exp', coalesce(b.exp, 0), 'season', coalesce(b.season, 0), 'seasonExp', coalesce(b.season_exp, 0), 'owner', m.uid = g.owner_uid) order by m.joined_at, m.uid), '[]'::jsonb)
      from public.guild_members m left join public.board b on b.uid = m.uid and not b.hidden where m.guild_id = g.id))
  from public.guild_members me join public.guilds g on g.id = me.guild_id
  where me.uid = public.fb_uid()
$$;
-- The guild board: this season's EXP of each guild's members who are on the board, best first.
create or replace function public.guilds_top(p_season integer) returns jsonb
language sql stable security definer set search_path = public
as $$
  select case when public.fb_uid() is null then '[]'::jsonb else coalesce(jsonb_agg(to_jsonb(t) order by t."seasonExp" desc, t.exp desc, t.name), '[]'::jsonb) end
  from (select g.id, g.name, count(m.uid)::int as members,
          coalesce(sum(case when b.season = p_season then b.season_exp else 0 end), 0)::int as "seasonExp",
          coalesce(sum(b.exp), 0)::int as exp,
          exists (select 1 from public.guild_members x where x.guild_id = g.id and x.uid = public.fb_uid()) as mine
        from public.guilds g join public.guild_members m on m.guild_id = g.id
        left join public.board b on b.uid = m.uid and not b.hidden
        group by g.id, g.name order by 4 desc, 5 desc limit 100) t
$$;

-- ------------------------------------------------------------------------------------------------- admin
-- Owner only (is_admin). Counts for the admin screen.
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'owner only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'people', (select count(*) from public.user_data),
    'active7', (select count(*) from public.user_data where updated_at > now() - interval '7 days'),
    'active30', (select count(*) from public.user_data where updated_at > now() - interval '30 days'),
    'new7', (select count(*) from public.user_data where rev <= 3 and updated_at > now() - interval '7 days'),
    'onBoard', (select count(*) from public.board where not hidden),
    'banned', (select count(*) from public.board where mod = 'banned'),
    'profiles', (select count(*) from public.profiles where public),
    'push', (select count(*) from public.push_subs),
    'plus', (select count(*) from public.entitlements e where public.has_plus(e.uid)),
    'friendships', (select count(*) from public.friends where status = 'accepted'),
    'guilds', (select count(*) from public.guilds),
    'feedback', (select count(*) from public.feedback),
    'boardMode', coalesce(public.config_text('board_mode'), 'client'),
    'dataBytes', (select coalesce(sum(length(data)), 0) from public.user_data));
end
$$;
-- board entries for moderation, hidden ones too; p_search matches part of a name (empty: the top by EXP)
create or replace function public.admin_board(p_search text) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'owner only' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (
    select b.uid, b.name, b.exp, b.season, b.season_exp as "seasonExp", b.hidden, b.mod, b.updated_at as "updatedAt", public.has_plus(b.uid) as plus
    from public.board b
    where coalesce(btrim(p_search), '') = '' or b.name ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%' or b.uid = btrim(p_search)
    order by b.exp desc limit 200) t);
end
$$;
-- ban (hide for good), unban, or rename (the person can't change it back)
create or replace function public.admin_moderate(p_uid text, p_action text, p_name text) returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'owner only' using errcode = '42501'; end if;
  -- the guard leaves the server's own writes alone; this function runs for a signed-in owner, so it says so
  perform set_config('request.jwt.claims', '', true);
  if p_action = 'ban' then update public.board set mod = 'banned', hidden = true, name = '' where uid = p_uid;
  elsif p_action = 'unban' then update public.board set mod = null where uid = p_uid;
  elsif p_action = 'rename' then update public.board set mod = 'renamed', name = left(btrim(coalesce(p_name, 'Player')), 30) where uid = p_uid;
  elsif p_action = 'reset-exp' then update public.board set exp = 0, season_exp = 0, bank = 0 where uid = p_uid;
  else raise exception 'unknown action' using errcode = '22023';
  end if;
  return found;
end
$$;
create or replace function public.admin_feedback() returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'owner only' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('reason', f.reason, 'note', f.note, 'at', f.at) order by f.at desc), '[]'::jsonb)
          from (select * from public.feedback order by at desc limit 200) f);
end
$$;
-- give someone Plus for a number of days without a payment (0 takes a grant away)
create or replace function public.admin_grant_plus(p_uid text, p_days integer) returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'owner only' using errcode = '42501'; end if;
  if coalesce(p_days, 0) <= 0 then
    delete from public.entitlements where uid = p_uid and source = 'grant';
    return found;
  end if;
  insert into public.entitlements (uid, status, source, period_end) values (p_uid, 'active', 'grant', now() + make_interval(days => least(p_days, 3650)))
    on conflict (uid) do update set status = 'active', period_end = greatest(coalesce(public.entitlements.period_end, now()), now()) + make_interval(days => least(p_days, 3650)), updated_at = now()
    where public.entitlements.source = 'grant' or not public.has_plus(p_uid);
  return true;
end
$$;
create or replace function public.admin_set_board_mode(p_mode text) returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'owner only' using errcode = '42501'; end if;
  if p_mode not in ('client', 'server') then raise exception 'unknown mode' using errcode = '22023'; end if;
  insert into public.app_config (key, value) values ('board_mode', to_jsonb(p_mode)) on conflict (key) do update set value = excluded.value, updated_at = now();
  return true;
end
$$;

-- deleting an account also leaves friends, the guild and Plus behind (replaces 0001's)
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid text := public.fb_uid();
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  perform public.guild_leave();
  delete from public.friends where a = v_uid or b = v_uid;
  delete from public.user_data where uid = v_uid;
  delete from public.board where uid = v_uid;
  delete from public.profiles where uid = v_uid;
  delete from public.push_subs where uid = v_uid;
  delete from public.push_state where uid = v_uid;
  -- the Plus record stays while a subscription is running: it is how the Stripe webhook finds the account to
  -- end it. A free grant has nothing to cancel, so it goes.
  delete from public.entitlements where uid = v_uid and (source = 'grant' or status = 'canceled');
end
$$;

-- --------------------------------------------------------------------------------------------------- grants
revoke all on public.app_config, public.stripe_events, public.friends, public.guilds, public.guild_members from anon, authenticated;
grant select on public.entitlements to anon, authenticated;
grant execute on function public.is_admin(), public.config_text(text), public.has_plus(text), public.my_plan(),
  public.friend_request(text), public.friend_accept(text), public.friend_remove(text), public.friends_list(),
  public.guild_create(text), public.guild_join(text), public.guild_leave(), public.guild_kick(text), public.guild_mine(), public.guilds_top(integer),
  public.admin_overview(), public.admin_board(text), public.admin_moderate(text, text, text), public.admin_feedback(),
  public.admin_grant_plus(text, integer), public.admin_set_board_mode(text) to anon, authenticated;
