-- 067_weekly_report.sql (2026-12-15). WRITTEN, NOT APPLIED - applying it is an owner decision.
--
-- "New this week": one free e-mail a week, Monday morning US Eastern, for anybody who leaves an
-- address on a public page and confirms it (double opt-in). No account is needed and none is linked.
-- Sender: supabase/functions/weekly-report (_shared/weekly_report_core.js). The content is counts
-- from two public files in the public-listings bucket; no property is read here.
--
-- THE SWITCH is one row of public.app_settings (043): key 'weekly_report', value
--   {"mode": "off"}   nobody is e-mailed, not even a confirmation, and no address is kept. Also what a
--                     missing row, a typo or any other value means. Applying this file leaves it here.
--   {"mode": "test"}  only the addresses administrators (profiles.is_admin) sign in with, on any day.
--   {"mode": "on"}    everybody who confirmed, Monday 07:00 to Tuesday 21:00 US Eastern.
-- Every function that hands out an address reads it, so the rule does not depend on the sender.
--
--   weekly_report_subscribers   one row per address. states '{}' = every state. pending_states and
--                               confirm_token are the request that waits for its confirmation: nothing
--                               changes for an address until its owner confirms. token = unsubscribe.
--   weekly_report_sends         one row per person and week: once a week, and the outcome.
--
-- Limits: a confirmation at most every 10 minutes and 3 times until one is confirmed (then 30 days'
-- pause), 200 an hour in all. Requests nobody confirmed, and stopped ones, are deleted after 30 days.
--
-- A run that stops half way: the row stays 'sending' until its lease ends, then is claimed again with
-- the SAME id (the provider's idempotency key), so there is no second e-mail.
--
-- Nobody but the service role reads or writes the tables or calls the functions.
-- To stop sending: set the mode to off. Rollback: drop the functions below and the two tables, then
--   delete from public.app_settings where key = 'weekly_report';

begin;

create table if not exists public.weekly_report_subscribers (
  id              uuid primary key default gen_random_uuid(),
  email           text not null check (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  states          text[] not null default '{}'
                  check (cardinality(states) <= 60 and states::text ~ '^\{([A-Z]{2}(,[A-Z]{2})*)?\}$'),
  pending_states  text[]
                  check (pending_states is null
                         or (cardinality(pending_states) <= 60 and pending_states::text ~ '^\{([A-Z]{2}(,[A-Z]{2})*)?\}$')),
  token           uuid not null default gen_random_uuid() unique,
  confirm_token   uuid not null default gen_random_uuid() unique,
  confirm_tries   integer not null default 0,
  confirm_sent_at timestamptz,
  created_at      timestamptz not null default now(),
  confirmed_at    timestamptz,
  unsubscribed_at timestamptz,
  last_error      text check (last_error is null or char_length(last_error) <= 40)
);
create unique index if not exists weekly_report_one_per_address on public.weekly_report_subscribers (lower(email));

create table if not exists public.weekly_report_sends (
  id                  uuid primary key default gen_random_uuid(),
  subscriber_id       uuid not null references public.weekly_report_subscribers(id) on delete cascade,
  week                date not null,
  status              text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'skipped', 'expired')),
  attempts            integer not null default 1 check (attempts >= 1),
  locked_until        timestamptz,
  next_attempt_at     timestamptz,
  provider_message_id text,
  last_error          text check (last_error is null or char_length(last_error) <= 40),
  created_at          timestamptz not null default now(),
  sent_at             timestamptz,
  unique (subscriber_id, week)
);
create index if not exists weekly_report_sends_open_idx on public.weekly_report_sends (created_at) where status in ('sending', 'failed');

-- RLS on and no policy: the service role is the only reader and writer.
alter table public.weekly_report_subscribers enable row level security;
alter table public.weekly_report_sends       enable row level security;
revoke all on public.weekly_report_subscribers from public, anon, authenticated;
revoke all on public.weekly_report_sends       from public, anon, authenticated;
grant all on public.weekly_report_subscribers, public.weekly_report_sends to service_role;

-- Off until the owner says otherwise. Applying the file again never changes a mode already set.
insert into public.app_settings (key, value) values ('weekly_report', '{"mode": "off"}'::jsonb)
on conflict (key) do nothing;

-- 'off', 'test' or 'on'; anything that is not exactly one of the last two is 'off'.
create or replace function public.weekly_report_mode()
returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> 'mode' from public.app_settings
                    where key = 'weekly_report' and value ->> 'mode' in ('test', 'on')), 'off');
$$;

-- May this address be written to now?
create or replace function public.weekly_report_may_mail(p_email text)
returns boolean
language sql stable security definer set search_path = public as $$
  select case public.weekly_report_mode()
    when 'on' then true
    when 'test' then exists (select 1 from auth.users u join public.profiles pr on pr.id = u.id
                              where pr.is_admin and lower(u.email) = lower(p_email))
    else false end;
$$;

-- The week an e-mail belongs to: its Monday, US Eastern.
create or replace function public.weekly_report_week()
returns date
language sql stable set search_path = public as $$
  select date_trunc('week', now() at time zone 'America/New_York')::date;
$$;

-- Is it time to send? Monday 07:00 to Tuesday 21:00 US Eastern. A test may be sent on any day.
create or replace function public.weekly_report_open(p_at timestamptz default now())
returns boolean
language sql stable security definer set search_path = public as $$
  select case public.weekly_report_mode()
    when 'test' then true
    when 'on' then (p_at at time zone 'America/New_York') - date_trunc('week', p_at at time zone 'America/New_York')
                   between interval '7 hours' and interval '45 hours'
    else false end;
$$;

-- A request from the public form. One row = send this confirmation; no row = send nothing (the mode, a
-- limit, or the address already gets exactly this). The caller shows the same page either way.
create or replace function public.weekly_report_subscribe(p_email text, p_states text[] default '{}')
returns table (id uuid, email text, states text[], token uuid, confirm_token uuid)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  who text := lower(btrim(p_email));
  want text[] := (select coalesce(array_agg(distinct s order by s), '{}') from unnest(p_states) s);
  r public.weekly_report_subscribers;
begin
  perform pg_advisory_xact_lock(hashtext('weekly_report'));
  if who is null or not public.weekly_report_may_mail(who) then return; end if;
  if (select count(*) from public.weekly_report_subscribers s where s.confirm_sent_at > now() - interval '1 hour') >= 200 then return; end if;

  select * into r from public.weekly_report_subscribers s where lower(s.email) = who;
  if not found then
    return query insert into public.weekly_report_subscribers as s (email, pending_states, confirm_tries, confirm_sent_at)
      values (who, want, 1, now()) returning s.id, s.email, s.pending_states, s.token, s.confirm_token;
    return;
  end if;
  if r.confirmed_at is not null and r.unsubscribed_at is null and r.states = want then return; end if;
  if r.confirm_sent_at > now() - interval '10 minutes' then return; end if;
  if r.confirm_tries >= 3 and r.confirm_sent_at > now() - interval '30 days' then return; end if;
  return query update public.weekly_report_subscribers s
     set pending_states = want, confirm_token = gen_random_uuid(), confirm_sent_at = now(), last_error = null,
         confirm_tries = case when r.confirm_tries >= 3 then 1 else r.confirm_tries + 1 end
   where s.id = r.id returning s.id, s.email, s.pending_states, s.token, s.confirm_token;
end $$;

-- The confirmation could not be sent: the person may ask again at once.
create or replace function public.weekly_report_confirm_failed(p_id uuid, p_error text)
returns void
language sql security definer set search_path = public as $$
  update public.weekly_report_subscribers
     set confirm_sent_at = null, confirm_tries = greatest(0, confirm_tries - 1), last_error = left(p_error, 40)
   where id = p_id;
$$;

-- The link in the confirmation. Repeatable while the e-mail is on; a link from before a stop does nothing.
create or replace function public.weekly_report_confirm(p_token uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.weekly_report_subscribers
     set states = pending_states, pending_states = null, confirmed_at = now(), unsubscribed_at = null, confirm_tries = 0
   where confirm_token = p_token and pending_states is not null;
  if found then return true; end if;
  return exists (select 1 from public.weekly_report_subscribers
                  where confirm_token = p_token and confirmed_at is not null and unsubscribed_at is null);
end $$;

-- The unsubscribe link of every e-mail: works in every mode, repeatable, and also cancels a waiting request.
create or replace function public.weekly_report_unsubscribe(p_token uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.weekly_report_subscribers
     set unsubscribed_at = coalesce(unsubscribed_at, now()), pending_states = null
   where token = p_token;
  return found;
end $$;

-- Who gets this week's e-mail and has no row for it yet. Nobody while the mode is off.
create or replace function public.weekly_report_due()
returns table (subscriber_id uuid, confirmed_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.confirmed_at
    from public.weekly_report_subscribers s
   where s.confirmed_at is not null and s.unsubscribed_at is null
     and public.weekly_report_open() and public.weekly_report_may_mail(s.email)
     and not exists (select 1 from public.weekly_report_sends w
                      where w.subscriber_id = s.id and w.week = public.weekly_report_week());
$$;

-- Dry run: the mode, whether it is time, and how many people are due. Writes nothing.
create or replace function public.preview_weekly_report()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sending', public.weekly_report_mode(), 'open', public.weekly_report_open(),
                            'week', public.weekly_report_week(), 'people', (select count(*) from public.weekly_report_due()));
$$;

-- Claim e-mails to send. Claims run one at a time (the advisory lock). Off, or not the time: no row.
create or replace function public.claim_weekly_reports(p_limit integer default 25, p_lease_seconds integer default 600)
returns table (send_id uuid, attempt integer, email text, token uuid, states text[])
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  lim integer := greatest(1, least(coalesce(p_limit, 25), 50));
  lease timestamptz := now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 600), 3600)));
  claimed uuid[];
  fresh uuid[];
begin
  perform pg_advisory_xact_lock(hashtext('weekly_report'));
  -- The 30 days: a stopped address, or a request nobody confirmed (a waiting new request keeps the row).
  delete from public.weekly_report_subscribers s
   where (s.unsubscribed_at < now() - interval '30 days' and coalesce(s.confirm_sent_at, s.unsubscribed_at) < now() - interval '30 days')
      or (s.confirmed_at is null and coalesce(s.confirm_sent_at, s.created_at) < now() - interval '30 days');
  if not public.weekly_report_open() then return; end if;

  -- 1. Past the retry window (the provider remembers a key for a day).
  update public.weekly_report_sends w set status = 'expired', locked_until = null, next_attempt_at = null
   where (w.status = 'failed' or (w.status = 'sending' and w.locked_until < now()))
     and (w.created_at <= now() - interval '20 hours' or w.attempts >= 4);

  -- 2. A retry for somebody who stopped in the meantime, or may not be written to now, is dropped.
  update public.weekly_report_sends w set status = 'skipped', locked_until = null, next_attempt_at = null, last_error = 'NOT_WANTED'
   where (w.status = 'failed' or (w.status = 'sending' and w.locked_until < now()))
     and not exists (select 1 from public.weekly_report_subscribers s
                      where s.id = w.subscriber_id and s.confirmed_at is not null and s.unsubscribed_at is null
                        and public.weekly_report_may_mail(s.email));

  -- 3. Retries, then new ones.
  with r as (
    select w.id from public.weekly_report_sends w
     where (w.status = 'failed' and w.next_attempt_at <= now()) or (w.status = 'sending' and w.locked_until < now())
     order by w.created_at limit lim
  ), u as (
    update public.weekly_report_sends w
       set status = 'sending', attempts = w.attempts + 1, locked_until = lease, next_attempt_at = null
      from r where w.id = r.id
    returning w.id
  ) select coalesce(array_agg(u.id), '{}') into claimed from u;
  if cardinality(claimed) < lim then
    with n as (
      insert into public.weekly_report_sends as w (subscriber_id, week, locked_until)
      select d.subscriber_id, public.weekly_report_week(), lease from public.weekly_report_due() d
       order by d.confirmed_at limit lim - cardinality(claimed)
      on conflict (subscriber_id, week) do nothing
      returning w.id
    ) select coalesce(array_agg(n.id), '{}') into fresh from n;
    claimed := claimed || fresh;
  end if;

  return query
  select w.id, w.attempts, s.email, s.token, s.states
    from public.weekly_report_sends w join public.weekly_report_subscribers s on s.id = w.subscriber_id
   where w.id = any(claimed)
   order by w.created_at, w.id;
end $$;

-- Record one attempt. Ignored unless the row is still in that attempt. 'skipped' = nothing new for this person.
create or replace function public.finish_weekly_report(p_send uuid, p_attempt integer, p_outcome text,
                                                       p_message_id text default null, p_error text default null)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'skipped') then raise exception 'unknown outcome'; end if;
  update public.weekly_report_sends w
     set status = p_outcome, locked_until = null, provider_message_id = left(p_message_id, 120),
         last_error = case when p_outcome = 'sent' then null else left(p_error, 40) end,
         sent_at = case when p_outcome = 'sent' then now() end,
         next_attempt_at = case when p_outcome = 'failed' then now() + interval '30 minutes' end
   where w.id = p_send and w.status = 'sending' and w.attempts = p_attempt;
  return found;
end $$;

-- New functions are granted to anon and authenticated by default in this project, so the revoke names them.
do $$
declare f text;
begin
  foreach f in array array['weekly_report_mode()', 'weekly_report_may_mail(text)', 'weekly_report_week()',
                           'weekly_report_open(timestamptz)', 'weekly_report_subscribe(text, text[])',
                           'weekly_report_confirm_failed(uuid, text)', 'weekly_report_confirm(uuid)',
                           'weekly_report_unsubscribe(uuid)', 'weekly_report_due()', 'preview_weekly_report()',
                           'claim_weekly_reports(integer, integer)',
                           'finish_weekly_report(uuid, integer, text, text, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

commit;
