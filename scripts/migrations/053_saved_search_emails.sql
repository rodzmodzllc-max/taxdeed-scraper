-- 053_saved_search_emails.sql (2026-12-07). WRITTEN, NOT APPLIED - applying it is an owner decision.
--
-- The alerts a person chose to get by e-mail, in one e-mail: at most one a day, or one a week.
-- scripts/detect_property_changes.py already writes every alert to public.user_alerts (024), in two
-- types: new matches of a saved search (saved_search_new_match) and changes to a property on the
-- person's watchlist, public.bid_list (the watched_* kinds). Nothing here matches again: it decides
-- which of those alerts may be e-mailed, to whom, and records that they were.
-- Sender: supabase/functions/saved-search-email. Push notifications are migration 054.
--
-- THE SWITCH is one row of public.app_settings (043): key 'saved_search_email', value
--   {"mode": "off"}   nothing is claimed, so nothing is sent. Also what a missing row, a typo or
--                     any other value means. Applying this file leaves it here.
--   {"mode": "test"}  only administrators (profiles.is_admin) who turned the e-mails on.
--   {"mode": "on"}    everybody who turned the e-mails on.
-- claim_saved_search_emails reads it on every call, so the rule does not depend on the sender.
-- app_settings keeps 043's access: RLS on, no policy, service role only. A signed-in person can ask
-- one question, saved_search_email_offered() (is it offered to ME?), and an administrator can read
-- and set the mode (the admin area), as 046 does for the free period.
--
--   alert_preferences.email_matches / email_changes   the person's choice, one per type, default off.
--                       A type whose in-app alert is off (saved_search_matches / watch_changes) is
--                       never written by the detector, so its e-mail choice is cleared with it.
--   ..._since           when that type was turned on (a trigger sets it, never the client). Alerts
--                       older than that are never e-mailed.
--   email_frequency     'daily' (default) or 'weekly'. Weekly: everything written before this week's
--                       Monday, 00:00 US Eastern, in one e-mail, sent by the first run after it.
--   email_enabled       (024) now only says whether any e-mail type is on.
--   alert_email_tokens  one unguessable unsubscribe token per person.
--   alert_email_batches one row per person and UTC day: the once-a-day rule and the outcome.
--   alert_email_items   which alert went into which e-mail. alert_id is the primary key, so an
--                       alert can be in one e-mail only.
-- The three tables, and every function but those three, are for the service role only.
--
-- Who: an e-mail type on (default off), that type's alerts on, for matches the search's own alerts on,
-- for changes the property still on the watchlist, the account
-- admitted as is_approved() admits it (approved, in its trial, or the free period), not cancelled,
-- its address confirmed, not banned.
-- Which listings: the customer rules of get_preview_listings (039 / 040): active, not delisted,
-- source decision APPROVED* or none, CUSTOMER_PUBLISHED once 031 exists, Available and
-- certificates confirmed by their source in the last 7 days, auctions not yet held - plus the app's
-- own two: an auction missing from its county's latest read by more than 36 hours
-- (app.js offCurrentSaleList) and a listing the person hid are left out. The Detroit Land Bank
-- sources are left out, as in 039 (the app shows customers a computed subset of them).
-- A watchlist change follows the same rules, with one exception: that a listing left its source's list,
-- or that the source published a result, can only be said about a listing that is not current.
-- If the paid-beta policy (027) is ever applied, its source scope must be added here first.
--
-- A run that stops half way: the batch stays 'sending' until its lease ends, then is claimed again
-- with the SAME batch id (the provider's idempotency key), so there is no second e-mail. A refused
-- e-mail is retried for 20 hours; then its alerts are released to the next day's e-mail. One that
-- may have been delivered is never released.
--
-- To stop sending: set the mode to off. Rollback: drop the trigger and the functions below, the three
--   alert_email_* tables, then alter table public.alert_preferences drop column email_matches, drop column
--   email_changes, drop column email_frequency, drop column email_matches_since, drop column email_changes_since;
--   delete from public.app_settings where key = 'saved_search_email';

begin;

alter table public.alert_preferences
  add column if not exists email_matches       boolean not null default false,
  add column if not exists email_changes       boolean not null default false,
  add column if not exists email_frequency     text not null default 'daily',
  add column if not exists email_matches_since timestamptz,
  add column if not exists email_changes_since timestamptz;
alter table public.alert_preferences drop constraint if exists alert_preferences_email_frequency_check;
alter table public.alert_preferences add constraint alert_preferences_email_frequency_check
  check (email_frequency in ('daily', 'weekly'));

create or replace function public.stamp_alert_email_choices() returns trigger
language plpgsql set search_path = public as $$
begin
  new.email_matches := new.email_matches and new.saved_search_matches;
  new.email_changes := new.email_changes and new.watch_changes;
  new.email_enabled := new.email_matches or new.email_changes;
  new.email_matches_since := case when not new.email_matches then null
    when tg_op = 'UPDATE' and old.email_matches and old.email_matches_since is not null then old.email_matches_since else now() end;
  new.email_changes_since := case when not new.email_changes then null
    when tg_op = 'UPDATE' and old.email_changes and old.email_changes_since is not null then old.email_changes_since else now() end;
  return new;
end $$;
revoke all on function public.stamp_alert_email_choices() from public, anon, authenticated;
drop trigger if exists alert_preferences_stamp_email on public.alert_preferences;
create trigger alert_preferences_stamp_email before insert or update on public.alert_preferences
  for each row execute function public.stamp_alert_email_choices();
-- The old single flag was never offered to anybody: it is no consent to either type.
update public.alert_preferences set updated_at = updated_at where email_enabled is distinct from (email_matches or email_changes);

create table if not exists public.alert_email_tokens (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  token           uuid not null default gen_random_uuid() unique,
  created_at      timestamptz not null default now(),
  unsubscribed_at timestamptz
);

create table if not exists public.alert_email_batches (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users(id) on delete cascade,
  send_day            date not null,
  status              text not null default 'sending'
                      check (status in ('sending', 'sent', 'failed', 'skipped', 'expired', 'unknown')),
  attempts            integer not null default 1 check (attempts >= 1),
  locked_until        timestamptz,
  next_attempt_at     timestamptz,
  maybe_delivered     boolean not null default false,
  provider_message_id text,
  last_error          text check (last_error is null or length(last_error) <= 40),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  sent_at             timestamptz,
  unique (user_id, send_day)
);
create index if not exists alert_email_batches_open_idx
  on public.alert_email_batches (created_at) where status in ('sending', 'failed');

create table if not exists public.alert_email_items (
  alert_id bigint primary key references public.user_alerts(id) on delete cascade,
  batch_id uuid not null references public.alert_email_batches(id) on delete cascade
);
create index if not exists alert_email_items_batch_idx on public.alert_email_items (batch_id);

-- RLS on and no policy: the service role is the only reader and writer.
alter table public.alert_email_tokens  enable row level security;
alter table public.alert_email_batches enable row level security;
alter table public.alert_email_items   enable row level security;
revoke all on public.alert_email_tokens  from public, anon, authenticated;
revoke all on public.alert_email_batches from public, anon, authenticated;
revoke all on public.alert_email_items   from public, anon, authenticated;
grant all on public.alert_email_tokens, public.alert_email_batches, public.alert_email_items to service_role;

-- Off until an administrator says otherwise. Applying the file again never changes a mode already set.
insert into public.app_settings (key, value) values ('saved_search_email', '{"mode": "off"}'::jsonb)
on conflict (key) do nothing;

-- 'off', 'test' or 'on'; anything that is not exactly one of the last two is 'off'.
create or replace function public.saved_search_email_mode()
returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> 'mode' from public.app_settings
                    where key = 'saved_search_email' and value ->> 'mode' in ('test', 'on')), 'off');
$$;

-- Is the e-mail offered to the person who asks? The only thing a customer can learn about the switch.
create or replace function public.saved_search_email_offered()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles pr, (select public.saved_search_email_mode() as mode) s
                  where pr.id = auth.uid() and pr.access_revoked_at is null
                    and (s.mode = 'on' or (s.mode = 'test' and pr.is_admin)));
$$;

-- The admin area: read and set the mode. Administrators only, checked here.
create or replace function public.admin_saved_search_email_mode()
returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then public.saved_search_email_mode() end;
$$;

create or replace function public.admin_set_saved_search_email(p_mode text)
returns text
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() is not true then
    raise exception 'admin_set_saved_search_email: administrators only' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('off', 'test', 'on') then
    raise exception 'admin_set_saved_search_email: off, test or on' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value, updated_at)
  values ('saved_search_email', jsonb_build_object('mode', p_mode, 'reason', 'Set from the admin area', 'by', auth.uid()), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return public.saved_search_email_mode();
end $$;

-- Is this account admitted, as is_approved() (043) admits the caller, and not cancelled or banned?
create or replace function public.alert_admitted(p_user uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles pr join auth.users u on u.id = pr.id
     where pr.id = p_user and pr.access_revoked_at is null
       and (pr.approved or pr.trial_ends_at > now()
            or coalesce((select (value->>'enabled')::boolean from public.app_settings where key = 'open_access'), false))
       and (u.banned_until is null or u.banned_until <= now()) and u.deleted_at is null);
$$;

-- People who may be e-mailed now, with the address they sign in with. Nobody while the mode is off,
-- administrators only while it is test: every function below that picks people reads this one.
create or replace function public.alert_email_recipients()
returns table (user_id uuid, email text, frequency text, matches_since timestamptz, changes_since timestamptz)
language sql stable security definer set search_path = public as $$
  select pr.id, u.email::text, ap.email_frequency, ap.email_matches_since, ap.email_changes_since
    from public.alert_preferences ap
    join public.profiles pr on pr.id = ap.user_id
    join auth.users u on u.id = ap.user_id
   where exists (select 1 from (select public.saved_search_email_mode() as mode) s
                  where s.mode = 'on' or (s.mode = 'test' and pr.is_admin))
     and (ap.email_matches_since is not null or ap.email_changes_since is not null)
     and public.alert_admitted(pr.id)
     and coalesce(u.email, '') <> '' and u.email_confirmed_at is not null;
$$;

-- May this person be shown this listing at all (current or not)?
create or replace function public.alert_email_publishable(p_property uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.properties p
     where p.id = p_property
       and (p.publication_status is null or p.publication_status in ('APPROVED', 'APPROVED_GRANDFATHERED'))
       and coalesce(p.source_id, '') not in ('mi_detroit_landbank_lots', 'mi_detroit_landbank_programs')
       and (not exists (select 1 from pg_catalog.pg_attribute a
                         where a.attrelid = 'public.properties'::regclass and a.attname = 'publication_state'
                           and a.attnum > 0 and not a.attisdropped)
            or to_jsonb(p) ->> 'publication_state' = 'CUSTOMER_PUBLISHED')
       and not exists (select 1 from public.hidden h where h.user_id = p_user and h.property_id = p.id));
$$;

-- May this person see this listing as a current one right now?
create or replace function public.alert_email_visible(p_property uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.properties p
     where p.id = p_property
       and p.status in ('active', 'available') and p.delisted_at is null
       and (p.source not in ('laft', 'certificate') or p.last_seen_at >= now() - interval '7 days')
       and (p.source <> 'auction' or (p.sale_date >= current_date and not exists (
             select 1 from public.properties q
              where q.state = p.state and q.county = p.county and q.source = 'auction'
                and q.status not in ('dropped', 'sold', 'notfound', 'closed')
                and q.last_seen_at > coalesce(p.last_seen_at, '-infinity'::timestamptz) + interval '36 hours')))
       and public.alert_email_publishable(p.id, p_user));
$$;

-- May this alert be told now? p_type 'match' or 'change'. The search must still alert, the property must
-- still be on the watchlist, and the statement must still hold. Push (054) asks this too.
create or replace function public.alert_tellable(p_alert bigint, p_type text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_alerts a
     where a.id = p_alert and a.property_id is not null
       and case p_type
         when 'match' then a.kind = 'saved_search_new_match'
              and exists (select 1 from public.saved_searches s
                           where s.id = a.saved_search_id and s.user_id = a.user_id and s.alerts_enabled)
              and public.alert_email_visible(a.property_id, a.user_id)
         when 'change' then a.kind in ('watched_status', 'watched_auction', 'watched_acquisition', 'watched_source', 'watched_field')
              and exists (select 1 from public.bid_list w where w.user_id = a.user_id and w.property_id = a.property_id)
              and exists (
                select 1 from public.property_change_events e join public.properties p on p.id = a.property_id
                 where e.id = a.change_event_id
                   and case e.kind
                     when 'removed' then coalesce(p.status, 'active') not in ('active', 'available')
                                         and public.alert_email_publishable(p.id, a.user_id)
                     when 'result_published' then public.alert_email_publishable(p.id, a.user_id)
                     else public.alert_email_visible(p.id, a.user_id) end)
         else false end);
$$;

-- The start of this week's weekly e-mail: Monday, 00:00 US Eastern.
create or replace function public.alert_week_start()
returns timestamptz
language sql stable set search_path = public as $$
  select date_trunc('week', now() at time zone 'America/New_York') at time zone 'America/New_York';
$$;

-- Alerts that are due: of a type the person chose, not e-mailed yet, written after that type was turned
-- on, and no e-mail to that person today or in the last 20 hours. Daily: at most 7 days old. Weekly:
-- written before this week began (at most 14 days old), and no e-mail since.
create or replace function public.alert_email_due()
returns table (user_id uuid, alert_id bigint, property_id uuid)
language sql stable security definer set search_path = public as $$
  select a.user_id, a.id, a.property_id
    from public.alert_email_recipients() r
    join public.user_alerts a on a.user_id = r.user_id
   cross join lateral (select case when a.kind = 'saved_search_new_match' then 'match' else 'change' end as type) t
   where a.created_at >= case t.type when 'match' then r.matches_since else r.changes_since end
     and case r.frequency when 'weekly'
           then a.created_at < public.alert_week_start() and a.created_at > now() - interval '14 days'
                and not exists (select 1 from public.alert_email_batches b
                                 where b.user_id = a.user_id and b.updated_at >= public.alert_week_start()
                                   and (b.status in ('sent', 'sending', 'unknown') or b.maybe_delivered))
           else a.created_at > now() - interval '7 days' end
     and not exists (select 1 from public.alert_email_items i where i.alert_id = a.id)
     and not exists (select 1 from public.alert_email_batches b
                      where b.user_id = a.user_id
                        and (b.send_day = (now() at time zone 'utc')::date
                             or b.created_at > now() - interval '20 hours'
                             or ((b.status in ('sent', 'sending') or b.maybe_delivered)
                                 and b.updated_at > now() - interval '20 hours')))
     and public.alert_tellable(a.id, t.type);
$$;

-- The alerts of one batch that may still be shown, of a type the person still wants.
create or replace function public.alert_email_batch_alerts(p_batch uuid)
returns table (alert_id bigint, property_id uuid, type text, search text, event text, field text, old_value text, new_value text)
language sql stable security definer set search_path = public as $$
  select a.id, a.property_id, t.type, s.name, e.kind, e.field, e.old_value, e.new_value
    from public.alert_email_items i
    join public.user_alerts a on a.id = i.alert_id
   cross join lateral (select case when a.kind = 'saved_search_new_match' then 'match' else 'change' end as type) t
    join public.alert_preferences ap on ap.user_id = a.user_id
     and case t.type when 'match' then ap.email_matches else ap.email_changes end
    left join public.saved_searches s on s.id = a.saved_search_id
    left join public.property_change_events e on e.id = a.change_event_id
   where i.batch_id = p_batch and public.alert_tellable(a.id, t.type);
$$;

-- Dry run: the mode, and how much would be sent in it now. Writes nothing.
create or replace function public.preview_saved_search_emails()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sending', public.saved_search_email_mode(), 'people', count(distinct user_id), 'alerts', count(*), 'listings', count(distinct property_id))
    from public.alert_email_due();
$$;

-- Claim e-mails to send. Claims run one at a time (the advisory lock). Off: no row, and nothing is written.
create or replace function public.claim_saved_search_emails(p_limit integer default 25, p_lease_seconds integer default 600)
returns table (batch_id uuid, attempt integer, email text, token uuid, frequency text, total bigint, changes bigint, items jsonb)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  lim integer := greatest(1, least(coalesce(p_limit, 25), 50));
  lease timestamptz := now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 600), 3600)));
  claimed uuid[];
  fresh uuid[];
  due_users uuid[];
  due_alerts bigint[];
begin
  perform pg_advisory_xact_lock(hashtext('saved_search_email'));
  if public.saved_search_email_mode() not in ('test', 'on') then return; end if;

  -- 1. Past the retry window.
  update public.alert_email_batches b
     set status = case when b.status = 'failed' and not b.maybe_delivered then 'expired' else 'unknown' end
   where (b.created_at <= now() - interval '20 hours' or b.attempts >= 4)
     and (b.status = 'failed' or (b.status = 'sending' and b.locked_until < now()));

  -- 2. A retry for someone who no longer wants or may get it, or with nothing left to show, is dropped.
  update public.alert_email_batches b
     set status = 'skipped', updated_at = now(), locked_until = null, next_attempt_at = null,
         maybe_delivered = b.maybe_delivered or b.status = 'sending'
   where ((b.status = 'failed' and b.next_attempt_at <= now()) or (b.status = 'sending' and b.locked_until < now()))
     and (not exists (select 1 from public.alert_email_recipients() r where r.user_id = b.user_id)
          or not exists (select 1 from public.alert_email_batch_alerts(b.id)));

  -- Alerts of an e-mail that was surely not delivered go back to "not e-mailed".
  delete from public.alert_email_items i using public.alert_email_batches b
   where b.id = i.batch_id and b.status in ('expired', 'skipped') and not b.maybe_delivered;

  -- 3. Retries. A batch still 'sending' after its lease may have been delivered.
  with r as (
    select b.id from public.alert_email_batches b
     where (b.status = 'failed' and b.next_attempt_at <= now()) or (b.status = 'sending' and b.locked_until < now())
     order by b.created_at limit lim
  ), u as (
    update public.alert_email_batches b
       set maybe_delivered = b.maybe_delivered or b.status = 'sending', status = 'sending',
           attempts = b.attempts + 1, locked_until = lease, next_attempt_at = null, updated_at = now()
      from r where b.id = r.id
    returning b.id
  ) select coalesce(array_agg(u.id), '{}') into claimed from u;

  -- 4. New e-mails: one per person, holding every alert due for that person.
  if cardinality(claimed) < lim then
    select coalesce(array_agg(d.user_id), '{}'), coalesce(array_agg(d.alert_id), '{}')
      into due_users, due_alerts from public.alert_email_due() d;
    with n as (
      insert into public.alert_email_batches (user_id, send_day, locked_until)
      select d.u, (now() at time zone 'utc')::date, lease
        from unnest(due_users, due_alerts) d(u, a)
       group by d.u order by min(d.a) limit lim - cardinality(claimed)
      on conflict (user_id, send_day) do nothing
      returning id
    ) select coalesce(array_agg(n.id), '{}') into fresh from n;
    insert into public.alert_email_items (alert_id, batch_id)
    select d.a, b.id from unnest(due_users, due_alerts) d(u, a)
      join public.alert_email_batches b on b.user_id = d.u and b.id = any(fresh)
    on conflict (alert_id) do nothing;
    claimed := claimed || fresh;
  end if;

  insert into public.alert_email_tokens (user_id)
  select b.user_id from public.alert_email_batches b where b.id = any(claimed)
  on conflict (user_id) do nothing;

  return query
  select b.id, b.attempts, r.email, t.token, r.frequency,
         (select count(distinct x.property_id) from public.alert_email_batch_alerts(b.id) x where x.type = 'match'),
         (select count(distinct x.property_id) from public.alert_email_batch_alerts(b.id) x where x.type = 'change'),
         (select jsonb_agg(y.item order by y.alert_id) from (
            select x.alert_id, jsonb_build_object(
                'alert_id', x.alert_id, 'type', x.type, 'search', x.search, 'event', x.event,
                'field', x.field, 'old', x.old_value, 'new', x.new_value, 'property_id', p.id,
                'state', p.state, 'county', p.county, 'source', p.source, 'source_id', coalesce(p.source_id, p.harvester_source),
                'address', p.address, 'parcel', p.parcel, 'case_no', p.case_no, 'certificate_no', p.certificate_no,
                'bid', p.bid, 'min_bid', p.min_bid, 'purchase_amount', p.purchase_amount,
                'purchase_amount_kind', p.purchase_amount_kind, 'amount_note', p.otc_provenance ->> 'amount',
                'sale_date', p.sale_date,
                -- No such column today: shown only once a source's own published deadline is stored.
                'registration_deadline', to_jsonb(p) ->> 'registration_deadline',
                'inventory_type', p.inventory_type, 'list_as_of', p.list_as_of,
                'url_auction', p.url_auction, 'purchase_url', p.purchase_url,
                'list_url', p.list_url, 'document_url', p.document_url) as item
              from (select z.*, row_number() over (partition by z.type order by z.alert_id) as n
                      from public.alert_email_batch_alerts(b.id) z) x
              join public.properties p on p.id = x.property_id
             where x.n <= 100) y)
    from public.alert_email_batches b
    join public.alert_email_recipients() r on r.user_id = b.user_id
    join public.alert_email_tokens t on t.user_id = b.user_id
   where b.id = any(claimed)
   order by b.created_at, b.id;
end $$;

-- Record one attempt. Ignored unless the batch is still in that attempt.
create or replace function public.finish_saved_search_email(p_batch uuid, p_attempt integer, p_outcome text,
                                                             p_message_id text default null, p_error text default null,
                                                             p_maybe_delivered boolean default false)
returns boolean
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'skipped') then raise exception 'unknown outcome'; end if;
  update public.alert_email_batches b
     set status = p_outcome, locked_until = null, updated_at = now(),
         maybe_delivered = b.maybe_delivered or coalesce(p_maybe_delivered, false),
         provider_message_id = left(p_message_id, 120),
         last_error = case when p_outcome = 'sent' then null else left(p_error, 40) end,
         sent_at = case when p_outcome = 'sent' then now() end,
         next_attempt_at = case when p_outcome = 'failed' then now() + interval '30 minutes' end
   where b.id = p_batch and b.status = 'sending' and b.attempts = p_attempt;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- The unsubscribe link: works signed out, turns every alert e-mail of the token's owner off, repeatable.
create or replace function public.unsubscribe_saved_search_emails(p_token uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare who uuid;
begin
  update public.alert_email_tokens set unsubscribed_at = now() where token = p_token returning user_id into who;
  if who is null then return false; end if;
  update public.alert_preferences set email_matches = false, email_changes = false, updated_at = now()
   where user_id = who and (email_matches or email_changes);
  return true;
end $$;

do $$
declare f text;
begin
  foreach f in array array['saved_search_email_mode()', 'alert_admitted(uuid)', 'alert_email_recipients()',
                           'alert_email_publishable(uuid, uuid)', 'alert_email_visible(uuid, uuid)', 'alert_tellable(bigint, text)',
                           'alert_week_start()', 'alert_email_due()',
                           'alert_email_batch_alerts(uuid)', 'preview_saved_search_emails()',
                           'claim_saved_search_emails(integer, integer)',
                           'finish_saved_search_email(uuid, integer, text, text, text, boolean)',
                           'unsubscribe_saved_search_emails(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- New functions are granted to anon and authenticated by default in this project, so the revoke names them.
revoke all on function public.saved_search_email_offered() from public, anon, authenticated;
revoke all on function public.admin_saved_search_email_mode() from public, anon, authenticated;
revoke all on function public.admin_set_saved_search_email(text) from public, anon, authenticated;
grant execute on function public.saved_search_email_offered() to authenticated;
grant execute on function public.admin_saved_search_email_mode() to authenticated;
grant execute on function public.admin_set_saved_search_email(text) to authenticated;

commit;
