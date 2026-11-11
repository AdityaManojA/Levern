-- Levern on Supabase (Postgres). Run once in the Supabase SQL editor, or with `supabase db push`.
--
-- Sign-in stays with Firebase Authentication ("Continue with Google"): Supabase is set to trust this Firebase
-- project's ID tokens (Authentication > Third-Party Auth > Firebase, project id taskflow-dailytracker), so
-- everyone keeps their account id and nobody signs in again. The app sends the Firebase ID token with each
-- request; the rules below read the account id from it (fb_uid()).
--
-- A Firebase token has no "role" claim, so Supabase runs these requests as the `anon` database role. That is
-- why every rule checks fb_uid() rather than the role: without a valid token from this Firebase project
-- fb_uid() is null and nothing is readable or writable.
--
-- These mirror firestore.rules (the taskflow* and levernUsage parts), which they replace:
--   user_data   one row per person: their Levern data, deflated and base64 encoded (app/js/cloud.js)
--   board       the leaderboard, with the same growth limits as tfBoardShape / tfBoardGrowth
--   profiles    public profiles
--   push_subs   a device's web push address;  push_state  what the reminder job already sent (server only)
--   feedback    anonymous notes left when deleting an account (server only to read)
--   usage       anonymous daily usage counts (owner only to read)

-- the signed-in person's Firebase account id, or null
create or replace function public.fb_uid() returns text
language sql stable
as $$
  select case
    when auth.jwt()->>'iss' = 'https://securetoken.google.com/taskflow-dailytracker'
     and auth.jwt()->>'aud' = 'taskflow-dailytracker'
    then nullif(auth.jwt()->>'sub', '')
  end
$$;

-- ---------------------------------------------------------------------------------------------- user_data
create table if not exists public.user_data (
  uid        text primary key,
  rev        bigint not null default 1,
  z          boolean not null default true,       -- data is deflated (deflate-raw) before base64
  tz         text not null default 'UTC',
  data       text not null default '',
  updated_at timestamptz not null default now(),
  constraint user_data_size check (length(data) <= 12000000)
);
alter table public.user_data enable row level security;
drop policy if exists user_data_own on public.user_data;
create policy user_data_own on public.user_data for all to anon, authenticated
  using (uid = public.fb_uid()) with check (uid = public.fb_uid());

-- Save my data, only if nobody else saved since I read it (p_expected: the rev I read, 0 for a first save).
-- Returns the new rev, or -1 when another device got there first (the app reads again and merges).
create or replace function public.save_user_data(p_expected bigint, p_data text, p_z boolean, p_tz text) returns bigint
language plpgsql security invoker
as $$
declare
  v_uid text := public.fb_uid();
  v_rev bigint;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if coalesce(p_expected, 0) = 0 then
    insert into public.user_data (uid, rev, data, z, tz) values (v_uid, 1, p_data, p_z, coalesce(p_tz, 'UTC'))
      on conflict (uid) do nothing returning rev into v_rev;
  else
    update public.user_data set rev = rev + 1, data = p_data, z = p_z, tz = coalesce(p_tz, 'UTC'), updated_at = now()
      where uid = v_uid and rev = p_expected returning rev into v_rev;
  end if;
  return coalesce(v_rev, -1);
end
$$;

-- -------------------------------------------------------------------------------------------------- board
create table if not exists public.board (
  uid        text primary key,
  name       text not null default '',
  exp        integer not null default 0,
  season     integer not null default 0,
  season_exp integer not null default 0,
  bank       numeric not null default 0,
  hidden     boolean not null default false,
  past       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists board_shown on public.board (exp desc) where not hidden;
alter table public.board enable row level security;
drop policy if exists board_read on public.board;
drop policy if exists board_insert on public.board;
drop policy if exists board_update on public.board;
drop policy if exists board_delete on public.board;
create policy board_read on public.board for select to anon, authenticated using (public.fb_uid() is not null);
create policy board_insert on public.board for insert to anon, authenticated with check (uid = public.fb_uid());
create policy board_update on public.board for update to anon, authenticated using (uid = public.fb_uid()) with check (uid = public.fb_uid());
create policy board_delete on public.board for delete to anon, authenticated using (uid = public.fb_uid());

-- EXP is worked out in the app, so the database caps how fast an entry can grow (app/js/board.js `allowed`
-- sends what this accepts): a bucket of at most 60 EXP that refills 60 an hour, and at most 3000 EXP (420 this
-- season) for a new entry. Seasons are two weeks from 11 Oct 2026 18:30 UTC, as in app/js/stats.js.
-- The server's own writes (the import, with the service key) carry no account id and are left as they are.
create or replace function public.board_guard() returns trigger
language plpgsql
as $$
declare
  v_now    timestamptz := now();
  v_season integer := floor((extract(epoch from v_now) * 1000 - 1791743400000) / 1209600000)::integer + 1;
  v_room   numeric;
  v_same   boolean;
  v_gain   integer;
  v_key    text;
begin
  if public.fb_uid() is null then return new; end if;
  new.updated_at := v_now;
  if jsonb_typeof(new.past) <> 'object' or (select count(*) from jsonb_object_keys(new.past)) > 60
     or length(new.name) > 30
     or lower(new.name) ~ '(fuck|cunt|nigg|fagg|whore|bitch|motherf|asshole|dickhead|cocksuck|retard|tranny|chutiya|madarchod|bhenchod|behenchod|bhosdi|thayoli|thaayoli|thallipoli|pundachi|kandaroli|poorimon|pulayadi|thevidiya)'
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
  -- past (each finished season's final score): unchanged, or, on moving to a new season, the season left added
  -- with exactly the score it had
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
drop trigger if exists board_guard on public.board;
create trigger board_guard before insert or update on public.board for each row execute function public.board_guard();

-- ----------------------------------------------------------------------------------------------- profiles
create table if not exists public.profiles (
  uid        text primary key,
  public     boolean not null default true,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint profiles_size check (pg_column_size(data) <= 40000),
  constraint profiles_shape check (jsonb_typeof(data) = 'object' and length(coalesce(data->>'name', '')) <= 30)
);
alter table public.profiles enable row level security;
drop policy if exists profiles_read on public.profiles;
drop policy if exists profiles_insert on public.profiles;
drop policy if exists profiles_update on public.profiles;
drop policy if exists profiles_delete on public.profiles;
create policy profiles_read on public.profiles for select to anon, authenticated
  using (public.fb_uid() is not null and (public or uid = public.fb_uid()));
create policy profiles_insert on public.profiles for insert to anon, authenticated with check (uid = public.fb_uid() and public);
create policy profiles_update on public.profiles for update to anon, authenticated using (uid = public.fb_uid()) with check (uid = public.fb_uid() and public);
create policy profiles_delete on public.profiles for delete to anon, authenticated using (uid = public.fb_uid());

-- --------------------------------------------------------------------------------------------------- push
create table if not exists public.push_subs (
  uid        text primary key,
  endpoint   text not null,
  keys       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint push_subs_size check (length(endpoint) <= 2000 and pg_column_size(keys) <= 2000)
);
alter table public.push_subs enable row level security;
drop policy if exists push_subs_own on public.push_subs;
create policy push_subs_own on public.push_subs for all to anon, authenticated
  using (uid = public.fb_uid()) with check (uid = public.fb_uid());

-- what the reminder job already sent: no policy, so only the server (service key) reaches it
create table if not exists public.push_state (
  uid        text primary key,
  sent       jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.push_state enable row level security;

-- ----------------------------------------------------------------------------------------------- feedback
create table if not exists public.feedback (
  id     bigint generated always as identity primary key,
  kind   text not null check (kind = 'account-deleted'),
  reason text not null default '' check (length(reason) <= 60),
  note   text not null default '' check (length(note) <= 1000),
  app    text not null default 'taskflow' check (app = 'taskflow'),
  at     timestamptz not null default now()
);
alter table public.feedback enable row level security;
drop policy if exists feedback_add on public.feedback;
create policy feedback_add on public.feedback for insert to anon, authenticated with check (public.fb_uid() is not null);

-- -------------------------------------------------------------------------------------------------- usage
create table if not exists public.usage (
  id  bigint generated always as identity primary key,
  day text not null check (day ~ '^20[0-9]{2}-[01][0-9]-[0-3][0-9]$'),
  dev text not null check (dev in ('phone', 'desktop')),
  v   jsonb not null check (jsonb_typeof(v) = 'object' and pg_column_size(v) <= 4000),
  a   jsonb not null default '{}'::jsonb check (jsonb_typeof(a) = 'object' and pg_column_size(a) <= 8000),
  at  timestamptz not null default now()
);
create index if not exists usage_day on public.usage (day);
alter table public.usage enable row level security;
drop policy if exists usage_add on public.usage;
drop policy if exists usage_owner_read on public.usage;
create policy usage_add on public.usage for insert to anon, authenticated with check (public.fb_uid() is not null);
-- the same owner accounts as firestore.rules
create policy usage_owner_read on public.usage for select to anon, authenticated
  using (public.fb_uid() is not null and (auth.jwt()->>'email_verified')::boolean is true
    and auth.jwt()->>'email' in ('adityamanoja@gmail.com', 'aditya.dev.org@gmail.com'));

-- ----------------------------------------------------------------------------------------- delete account
-- everything kept for the signed-in person (the push state has no policy, hence security definer)
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid text := public.fb_uid();
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  delete from public.user_data where uid = v_uid;
  delete from public.board where uid = v_uid;
  delete from public.profiles where uid = v_uid;
  delete from public.push_subs where uid = v_uid;
  delete from public.push_state where uid = v_uid;
end
$$;

-- --------------------------------------------------------------------------------------------------- grants
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.user_data, public.board, public.profiles, public.push_subs to anon, authenticated;
grant insert on public.feedback to anon, authenticated;
grant select, insert on public.usage to anon, authenticated;
revoke all on public.push_state from anon, authenticated;
grant execute on function public.fb_uid(), public.save_user_data(bigint, text, boolean, text), public.delete_account() to anon, authenticated;
