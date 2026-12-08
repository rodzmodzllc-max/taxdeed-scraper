-- 054_push_alerts.sql (2026-12-07). WRITTEN, NOT APPLIED - applying it is an owner decision.
-- Needs 053 (who is admitted and what may be told: alert_admitted, alert_tellable).
--
-- Push notifications on a person's own devices, for the same two alert types as the e-mail (053): new
-- matches of a saved search, and changes to a property on the watchlist. Standard Web Push; no outside
-- service or account. Sender: supabase/functions/push-alerts.
--
-- THE SWITCH is one row of public.app_settings: key 'push_alerts', value {"mode": "off" | "test" | "on"},
-- with the meaning 053 gives it (test = administrators only; anything else = off). Applying this file
-- leaves it off. claim_push_alerts reads it on every call.
--
--   push_keys      the one key pair this site signs its pushes with. The edge function makes it on its
--                  first call and stores it here; nobody handles the private key. Service role only.
--   push_devices   one row per device: the address its browser gave us (a secret link) and its two public
--                  encryption values. A device belongs to one account; saving it from another account
--                  moves it. At most 10 a person: an eleventh replaces the one not seen for longest.
--   push_batches   one row per push to a person. push_items: which alert went into which push; alert_id is
--                  the primary key, so an alert is pushed once.
--   alert_preferences.push_matches / push_changes   the person's choice, default off, with the same
--                  trigger rules as the e-mail choices (…_since is the server's; off with the in-app alert).
-- The four tables: RLS on and no policy, no grant to anon or authenticated. A signed-in person reaches
-- only push_device_info, save_push_device and remove_push_device, which use auth.uid() and take no user id.
--
-- When: 8 AM to 9 PM US Eastern only, at most 2 a person a day (Eastern), at least 3 hours apart, alerts
-- at most 36 hours old that the person has not read yet. The claim also says until when (9 PM) a phone
-- that is switched off may still get it.
--
-- A run that stops half way: the push may have arrived, so after the lease the batch is 'unknown' and its
-- alerts are never pushed again. One that every device's service refused is 'failed': its alerts are free
-- for a later push. The alert itself is in the app in every case.
--
-- An address is accepted only on the push services browsers use (push_endpoint_ok); the sender checks the
-- same list again, so it can never be pointed at another server.
--
-- To stop: set the mode to off. Rollback: drop the trigger and the functions below, the four push_* tables,
--   alter table public.alert_preferences drop column push_matches, drop column push_changes,
--   drop column push_matches_since, drop column push_changes_since;
--   delete from public.app_settings where key = 'push_alerts';

begin;

alter table public.alert_preferences
  add column if not exists push_matches       boolean not null default false,
  add column if not exists push_changes       boolean not null default false,
  add column if not exists push_matches_since timestamptz,
  add column if not exists push_changes_since timestamptz;

create or replace function public.stamp_alert_push_choices() returns trigger
language plpgsql set search_path = public as $$
begin
  new.push_matches := new.push_matches and new.saved_search_matches;
  new.push_changes := new.push_changes and new.watch_changes;
  new.push_matches_since := case when not new.push_matches then null
    when tg_op = 'UPDATE' and old.push_matches and old.push_matches_since is not null then old.push_matches_since else now() end;
  new.push_changes_since := case when not new.push_changes then null
    when tg_op = 'UPDATE' and old.push_changes and old.push_changes_since is not null then old.push_changes_since else now() end;
  return new;
end $$;
revoke all on function public.stamp_alert_push_choices() from public, anon, authenticated;
drop trigger if exists alert_preferences_stamp_push on public.alert_preferences;
create trigger alert_preferences_stamp_push before insert or update on public.alert_preferences
  for each row execute function public.stamp_alert_push_choices();

-- https, one of the browsers' own push services, no port, no user name.
create or replace function public.push_endpoint_ok(p_endpoint text)
returns boolean
language sql immutable set search_path = public as $$
  select coalesce(length(p_endpoint) <= 1000 and p_endpoint ~ ('^https://(fcm\.googleapis\.com'
    || '|([a-z0-9-]+\.)+push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)'
    || '/[A-Za-z0-9._~:/?@!$&()*+,;=%-]+$'), false);
$$;

create table if not exists public.push_keys (
  id          boolean primary key default true check (id),          -- one row, ever
  public_key  text not null check (public_key ~ '^B[A-Za-z0-9_-]{86}$'),
  private_key text not null check (private_key ~ '^[A-Za-z0-9_-]{43}$'),
  created_at  timestamptz not null default now()
);

create table if not exists public.push_devices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  endpoint     text not null unique check (public.push_endpoint_ok(endpoint)),
  p256dh       text not null check (p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
  auth         text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists push_devices_user_idx on public.push_devices (user_id);

create table if not exists public.push_batches (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  status       text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'unknown')),
  locked_until timestamptz not null,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index if not exists push_batches_user_idx on public.push_batches (user_id, created_at desc);

create table if not exists public.push_items (
  alert_id bigint primary key references public.user_alerts(id) on delete cascade,
  batch_id uuid not null references public.push_batches(id) on delete cascade
);
create index if not exists push_items_batch_idx on public.push_items (batch_id);

-- RLS on and no policy: the service role is the only reader and writer.
alter table public.push_keys    enable row level security;
alter table public.push_devices enable row level security;
alter table public.push_batches enable row level security;
alter table public.push_items   enable row level security;
revoke all on public.push_keys    from public, anon, authenticated;
revoke all on public.push_devices from public, anon, authenticated;
revoke all on public.push_batches from public, anon, authenticated;
revoke all on public.push_items   from public, anon, authenticated;
grant all on public.push_keys, public.push_devices, public.push_batches, public.push_items to service_role;

insert into public.app_settings (key, value) values ('push_alerts', '{"mode": "off"}'::jsonb)
on conflict (key) do nothing;

create or replace function public.push_alerts_mode()
returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> 'mode' from public.app_settings
                    where key = 'push_alerts' and value ->> 'mode' in ('test', 'on')), 'off');
$$;

create or replace function public.admin_push_alerts_mode()
returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then public.push_alerts_mode() end;
$$;

create or replace function public.admin_set_push_alerts(p_mode text)
returns text
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() is not true then
    raise exception 'admin_set_push_alerts: administrators only' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('off', 'test', 'on') then
    raise exception 'admin_set_push_alerts: off, test or on' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value, updated_at)
  values ('push_alerts', jsonb_build_object('mode', p_mode, 'reason', 'Set from the admin area', 'by', auth.uid()), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return public.push_alerts_mode();
end $$;

-- The key pair. The first stored pair stays: a second first call gets that one back, not its own.
create or replace function public.push_keypair()
returns table (public_key text, private_key text)
language sql stable security definer set search_path = public as $$
  select k.public_key, k.private_key from public.push_keys k;
$$;

create or replace function public.store_push_keypair(p_public text, p_private text)
returns table (public_key text, private_key text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  insert into public.push_keys (public_key, private_key) values (p_public, p_private) on conflict (id) do nothing;
  return query select k.public_key, k.private_key from public.push_keys k;
end $$;

-- Is push offered to this person?
create or replace function public.push_offered_to(p_user uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.alert_admitted(p_user)
     and exists (select 1 from public.profiles pr, (select public.push_alerts_mode() as mode) s
                  where pr.id = p_user and (s.mode = 'on' or (s.mode = 'test' and pr.is_admin)));
$$;

-- What the app may know: the site's public key (null = push is not offered to me) and how many devices I have.
create or replace function public.push_device_info()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'key', case when public.push_offered_to(auth.uid()) then (select k.public_key from public.push_keys k) end,
    'devices', (select count(*) from public.push_devices d where d.user_id = auth.uid()));
$$;

-- This device, for the signed-in person. False: push is not offered to them, and nothing is stored.
create or replace function public.save_push_device(p_endpoint text, p_p256dh text, p_auth text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null or not public.push_offered_to(me) then return false; end if;
  if not public.push_endpoint_ok(p_endpoint) then
    raise exception 'save_push_device: not a browser push address' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('push_devices'), hashtext(me::text));   -- two devices at once cannot pass the cap
  insert into public.push_devices (user_id, endpoint, p256dh, auth) values (me, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, last_seen_at = now(),
        created_at = case when push_devices.user_id = excluded.user_id then push_devices.created_at else now() end;
  delete from public.push_devices where id in (
    select d.id from public.push_devices d where d.user_id = me and d.endpoint <> p_endpoint
     order by d.last_seen_at desc, d.id offset 9);
  return true;
end $$;

-- Turn this device off. Only the signed-in person's own device.
create or replace function public.remove_push_device(p_endpoint text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.push_devices where endpoint = p_endpoint and user_id = auth.uid();
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- 9 PM today, US Eastern, while it is between 8 AM and 9 PM there; null in the quiet hours.
create or replace function public.push_open_until(p_at timestamptz default now())
returns timestamptz
language sql stable set search_path = public as $$
  select case when extract(hour from p_at at time zone 'America/New_York') between 8 and 20
              then (date_trunc('day', p_at at time zone 'America/New_York') + interval '21 hours') at time zone 'America/New_York' end;
$$;

-- Alerts that may be pushed now, quiet hours aside.
create or replace function public.push_due()
returns table (user_id uuid, alert_id bigint, type text, property_id uuid)
language sql stable security definer set search_path = public as $$
  select a.user_id, a.id, t.type, a.property_id
    from public.alert_preferences ap
    join public.user_alerts a on a.user_id = ap.user_id
   cross join lateral (select case when a.kind = 'saved_search_new_match' then 'match' else 'change' end as type) t
   where (ap.push_matches_since is not null or ap.push_changes_since is not null)
     and a.created_at >= case t.type when 'match' then ap.push_matches_since else ap.push_changes_since end
     and a.created_at > now() - interval '36 hours' and a.read_at is null
     and exists (select 1 from public.push_devices d where d.user_id = a.user_id)
     and public.push_offered_to(a.user_id)
     and not exists (select 1 from public.push_items i where i.alert_id = a.id)
     and not exists (select 1 from public.push_batches b
                      where b.user_id = a.user_id
                        and b.created_at > now() - case when b.status = 'failed' then interval '30 minutes' else interval '3 hours' end)
     and (select count(*) from public.push_batches b
           where b.user_id = a.user_id and b.status <> 'failed'
             and b.created_at >= date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York') < 2
     and public.alert_tellable(a.id, t.type);
$$;

-- Dry run: the mode, the quiet hours, and how much would be pushed. Writes nothing.
create or replace function public.preview_push_alerts()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sending', public.push_alerts_mode(), 'quiet_hours', public.push_open_until() is null,
                            'key', exists (select 1 from public.push_keys), 'people', count(distinct user_id), 'alerts', count(*))
    from public.push_due();
$$;

-- Claim pushes: one per person, holding every alert due. Counts and places only: no address, no name.
create or replace function public.claim_push_alerts(p_limit integer default 50)
returns table (batch_id uuid, send_until timestamptz, matches bigint, changes bigint, place_count bigint, places jsonb, devices jsonb)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  lim integer := greatest(1, least(coalesce(p_limit, 50), 100));
  fresh uuid[];
  due_users uuid[];
  due_alerts bigint[];
begin
  perform pg_advisory_xact_lock(hashtext('push_alerts'));
  if public.push_alerts_mode() not in ('test', 'on') then return; end if;
  update public.push_batches set status = 'unknown' where status = 'sending' and locked_until < now();
  if public.push_open_until() is null then return; end if;

  select coalesce(array_agg(d.user_id), '{}'), coalesce(array_agg(d.alert_id), '{}')
    into due_users, due_alerts from public.push_due() d;
  with n as (
    insert into public.push_batches (user_id, locked_until)
    select d.u, now() + interval '10 minutes' from unnest(due_users, due_alerts) d(u, a)
     group by d.u order by min(d.a) limit lim
    returning id
  ) select coalesce(array_agg(n.id), '{}') into fresh from n;
  insert into public.push_items (alert_id, batch_id)
  select d.a, b.id from unnest(due_users, due_alerts) d(u, a)
    join public.push_batches b on b.user_id = d.u and b.id = any(fresh)
  on conflict (alert_id) do nothing;

  return query
  select b.id, public.push_open_until(),
         (select count(distinct a.property_id) from public.push_items i join public.user_alerts a on a.id = i.alert_id
           where i.batch_id = b.id and a.kind = 'saved_search_new_match'),
         (select count(distinct a.property_id) from public.push_items i join public.user_alerts a on a.id = i.alert_id
           where i.batch_id = b.id and a.kind <> 'saved_search_new_match'),
         (select count(distinct (p.state, p.county)) from public.push_items i join public.user_alerts a on a.id = i.alert_id
            join public.properties p on p.id = a.property_id where i.batch_id = b.id),
         (select jsonb_agg(x.o) from (
            select distinct jsonb_build_object('state', p.state, 'county', p.county) as o
              from public.push_items i join public.user_alerts a on a.id = i.alert_id
              join public.properties p on p.id = a.property_id where i.batch_id = b.id
             order by 1 limit 20) x),
         (select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth) order by d.id)
            from public.push_devices d where d.user_id = b.user_id)
    from public.push_batches b where b.id = any(fresh)
   order by b.created_at, b.id;
end $$;

-- Record one push. p_gone: devices whose service said the address no longer exists (404 / 410).
create or replace function public.finish_push_alert(p_batch uuid, p_outcome text, p_gone uuid[] default '{}')
returns boolean
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'unknown') then raise exception 'unknown outcome'; end if;
  delete from public.push_devices d using public.push_batches b
   where b.id = p_batch and d.user_id = b.user_id and d.id = any(coalesce(p_gone, '{}'));
  update public.push_batches set status = p_outcome, finished_at = now() where id = p_batch and status = 'sending';
  get diagnostics n = row_count;
  if n = 1 and p_outcome = 'failed' then delete from public.push_items where batch_id = p_batch; end if;
  return n = 1;
end $$;

do $$
declare f text;
begin
  foreach f in array array['push_endpoint_ok(text)', 'push_alerts_mode()', 'push_keypair()', 'store_push_keypair(text, text)',
                           'push_offered_to(uuid)', 'push_open_until(timestamptz)', 'push_due()', 'preview_push_alerts()',
                           'claim_push_alerts(integer)', 'finish_push_alert(uuid, text, uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['push_device_info()', 'save_push_device(text, text, text)', 'remove_push_device(text)',
                           'admin_push_alerts_mode()', 'admin_set_push_alerts(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;
