-- 077_alert_hooks.sql (2026-12-29). WRITTEN, NOT APPLIED - applying it is an owner decision.
-- Needs 024, 053 and 054 (applied in production). Re-runnable.
--
-- Better alert e-mails (owner approved, 2026-12-29). Nothing here sends anything by itself and
-- the switch is still 053's app_settings 'saved_search_email' (off / test / on).
--
-- 1. "Right away" e-mails. alert_preferences.email_frequency also takes 'instant': at most one
--    e-mail a person per sending run (the sync workflows call the sender as each sync finishes),
--    and never two within 60 minutes. Daily stays the default; weekly is unchanged.
--    alert_email_batches gets a slot (0 = the day's daily / weekly e-mail, 1..24 = the UTC hour
--    of an instant one), so the one-a-day key becomes (user_id, send_day, slot).
-- 2. Sale-date reminders for the watchlist. write_timed_alerts() (service role; the claim calls it
--    first) writes one user_alerts row of kind 'watched_sale_reminder' for an auction on a
--    person's watchlist 3 days before and the day before its sale date (US Eastern), only while
--    the auction is one the person may see as current (053's alert_email_visible) and only when
--    the person's watchlist alerts are on. Title "Sale in 3 days: <place> (<County>, <ST>)",
--    detail "Sale date: YYYY-MM-DD". A reminder is told only while that is still the sale date.
-- 3. Richer e-mail items (the claim's jsonb): the alert's kind, the listing's acreage, whether the
--    auction's sale date is a NEW one for its county ('new_sale_date': no auction of that county
--    was known for that date a day before the alert), and for a watched property the county's
--    published result ('sold_amount': auction_events.winning_bid where outcome 'sold' with the
--    county's own wording 'Auction Sold' - never the bidder, never winning_bidder_ref).
--
-- Unchanged: who may be e-mailed (alert_email_recipients), what may be told (alert_tellable,
-- extended by one kind), the unsubscribe token, the retry rules, the 7-day / weekly windows.
--
-- Rollback: set the mode off; drop function public.write_timed_alerts(); re-run 053's
--   alert_tellable / alert_email_due / claim_saved_search_emails; then
--   update public.alert_preferences set email_frequency = 'daily' where email_frequency = 'instant';
--   restore the 053 check and the unique (user_id, send_day) key; drop column slot;
--   delete from public.user_alerts where kind = 'watched_sale_reminder'; restore 024's kind check.

begin;

-- ---- 1. 'instant' -------------------------------------------------------------------------
alter table public.alert_preferences drop constraint if exists alert_preferences_email_frequency_check;
alter table public.alert_preferences add constraint alert_preferences_email_frequency_check
  check (email_frequency in ('instant', 'daily', 'weekly'));

alter table public.alert_email_batches add column if not exists slot smallint not null default 0;
alter table public.alert_email_batches drop constraint if exists alert_email_batches_slot_check;
alter table public.alert_email_batches add constraint alert_email_batches_slot_check check (slot between 0 and 24);
alter table public.alert_email_batches drop constraint if exists alert_email_batches_user_id_send_day_key;
alter table public.alert_email_batches drop constraint if exists alert_email_batches_user_day_slot_key;
alter table public.alert_email_batches add constraint alert_email_batches_user_day_slot_key unique (user_id, send_day, slot);

-- ---- 2. sale-date reminders ---------------------------------------------------------------
alter table public.user_alerts drop constraint if exists user_alerts_kind_check;
alter table public.user_alerts add constraint user_alerts_kind_check
  check (kind in ('watched_status', 'watched_acquisition', 'watched_source', 'watched_auction', 'watched_field',
                  'saved_search_new_match', 'watched_sale_reminder'));

create or replace function public.write_timed_alerts()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'America/New_York')::date;
  n integer;
begin
  insert into public.user_alerts (user_id, kind, property_id, saved_search_id, change_event_id, title, detail)
  select w.user_id, 'watched_sale_reminder', p.id, null, null,
         (case when p.sale_date - today = 1 then 'Sale tomorrow: ' else 'Sale in 3 days: ' end)
           || left(coalesce(nullif(btrim(p.address), ''), nullif(btrim(p.parcel), ''), nullif(btrim(p.case_no), ''), 'Property'), 120)
           || ' (' || coalesce(p.county, '') || ', ' || coalesce(p.state, '') || ')',
         'Sale date: ' || p.sale_date::text
    from public.bid_list w
    join public.properties p on p.id = w.property_id
    left join public.alert_preferences ap on ap.user_id = w.user_id
   where p.source = 'auction'
     and p.sale_date - today in (1, 3)
     and coalesce(ap.watch_changes, true)
     and public.alert_admitted(w.user_id)
     and public.alert_email_visible(p.id, w.user_id)
     and not exists (select 1 from public.user_alerts a
                      where a.user_id = w.user_id and a.property_id = p.id and a.kind = 'watched_sale_reminder'
                        and a.detail = 'Sale date: ' || p.sale_date::text
                        and left(a.title, 9) = case when p.sale_date - today = 1 then 'Sale tomo' else 'Sale in 3' end);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---- what may be told: 053's rules plus the reminder ----------------------------------------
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
         when 'change' then
           case when a.kind = 'watched_sale_reminder' then
                  exists (select 1 from public.bid_list w where w.user_id = a.user_id and w.property_id = a.property_id)
                  and exists (select 1 from public.properties p
                               where p.id = a.property_id and p.sale_date >= current_date
                                 and a.detail = 'Sale date: ' || p.sale_date::text)
                  and public.alert_email_visible(a.property_id, a.user_id)
                when a.kind in ('watched_status', 'watched_auction', 'watched_acquisition', 'watched_source', 'watched_field') then
                  exists (select 1 from public.bid_list w where w.user_id = a.user_id and w.property_id = a.property_id)
                  and exists (
                    select 1 from public.property_change_events e join public.properties p on p.id = a.property_id
                     where e.id = a.change_event_id
                       and case e.kind
                         when 'removed' then coalesce(p.status, 'active') not in ('active', 'available')
                                             and public.alert_email_publishable(p.id, a.user_id)
                         when 'result_published' then public.alert_email_publishable(p.id, a.user_id)
                         else public.alert_email_visible(p.id, a.user_id) end)
                else false end
         else false end);
$$;

-- ---- what is due: daily / weekly as in 053, instant once per run --------------------------
create or replace function public.alert_email_due()
returns table (user_id uuid, alert_id bigint, property_id uuid)
language sql stable security definer set search_path = public as $$
  select a.user_id, a.id, a.property_id
    from public.alert_email_recipients() r
    join public.user_alerts a on a.user_id = r.user_id
   cross join lateral (select case when a.kind = 'saved_search_new_match' then 'match' else 'change' end as type) t
   where a.created_at >= case t.type when 'match' then r.matches_since else r.changes_since end
     and case r.frequency
           when 'weekly'
           then a.created_at < public.alert_week_start() and a.created_at > now() - interval '14 days'
                and not exists (select 1 from public.alert_email_batches b
                                 where b.user_id = a.user_id and b.updated_at >= public.alert_week_start()
                                   and (b.status in ('sent', 'sending', 'unknown') or b.maybe_delivered))
           else a.created_at > now() - interval '7 days' end
     and not exists (select 1 from public.alert_email_items i where i.alert_id = a.id)
     and case r.frequency
           when 'instant'
           then not exists (select 1 from public.alert_email_batches b
                             where b.user_id = a.user_id
                               and (b.created_at > now() - interval '60 minutes'
                                    or (b.status = 'sending' and b.locked_until >= now())
                                    or (b.send_day = (now() at time zone 'utc')::date
                                        and b.slot = 1 + extract(hour from now() at time zone 'utc')::int)))
           else not exists (select 1 from public.alert_email_batches b
                             where b.user_id = a.user_id
                               and ((b.send_day = (now() at time zone 'utc')::date and b.slot = 0)
                                    or b.created_at > now() - interval '20 hours'
                                    or ((b.status in ('sent', 'sending') or b.maybe_delivered)
                                        and b.updated_at > now() - interval '20 hours'))) end
     and public.alert_tellable(a.id, t.type);
$$;

-- ---- claim: 053's, with the reminders written first, the slot, and the richer items --------
create or replace function public.claim_saved_search_emails(p_limit integer default 25, p_lease_seconds integer default 600)
returns table (batch_id uuid, attempt integer, email text, token uuid, frequency text, total bigint, changes bigint, items jsonb)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  lim integer := greatest(1, least(coalesce(p_limit, 25), 50));
  lease timestamptz := now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 600), 3600)));
  hour_slot smallint := (1 + extract(hour from now() at time zone 'utc'))::smallint;
  claimed uuid[];
  fresh uuid[];
  due_users uuid[];
  due_alerts bigint[];
begin
  perform pg_advisory_xact_lock(hashtext('saved_search_email'));
  if public.saved_search_email_mode() not in ('test', 'on') then return; end if;

  -- 0. Sale-date reminders for today (in the app for everybody whose watchlist alerts are on).
  perform public.write_timed_alerts();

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
      insert into public.alert_email_batches (user_id, send_day, slot, locked_until)
      select d.u, (now() at time zone 'utc')::date,
             case when max(ap.email_frequency) = 'instant' then hour_slot else 0 end, lease
        from unnest(due_users, due_alerts) d(u, a)
        join public.alert_preferences ap on ap.user_id = d.u
       group by d.u order by min(d.a) limit lim - cardinality(claimed)
      on conflict (user_id, send_day, slot) do nothing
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
                'alert_id', x.alert_id, 'type', x.type, 'kind', ua.kind, 'search', x.search, 'event', x.event,
                'field', x.field, 'old', x.old_value, 'new', x.new_value, 'property_id', p.id,
                'state', p.state, 'county', p.county, 'source', p.source, 'source_id', coalesce(p.source_id, p.harvester_source),
                'address', p.address, 'parcel', p.parcel, 'case_no', p.case_no, 'certificate_no', p.certificate_no,
                'bid', p.bid, 'min_bid', p.min_bid, 'purchase_amount', p.purchase_amount,
                'purchase_amount_kind', p.purchase_amount_kind, 'amount_note', p.otc_provenance ->> 'amount',
                'sale_date', p.sale_date,
                'registration_deadline', to_jsonb(p) ->> 'registration_deadline',
                'inventory_type', p.inventory_type, 'list_as_of', p.list_as_of,
                'acreage', to_jsonb(p) ->> 'acreage',
                'new_sale_date', (p.source = 'auction' and p.sale_date is not null and x.type = 'match'
                                  and not exists (select 1 from public.auction_events ae
                                                   where ae.state = p.state and ae.county = p.county
                                                     and ae.scheduled_sale_date = p.sale_date
                                                     and ae.first_seen_at < ua.created_at - interval '1 day')),
                'sold_amount', case when x.type = 'change' then
                                 (select max(ae.winning_bid) from public.auction_events ae
                                   where ae.property_id = p.id and ae.outcome = 'sold'
                                     and ae.outcome_raw = 'Auction Sold' and ae.winning_bid > 0) end,
                'url_auction', p.url_auction, 'purchase_url', p.purchase_url,
                'list_url', p.list_url, 'document_url', p.document_url) as item
              from (select z.*, row_number() over (partition by z.type order by z.alert_id) as n
                      from public.alert_email_batch_alerts(b.id) z) x
              join public.user_alerts ua on ua.id = x.alert_id
              join public.properties p on p.id = x.property_id
             where x.n <= 100) y)
    from public.alert_email_batches b
    join public.alert_email_recipients() r on r.user_id = b.user_id
    join public.alert_email_tokens t on t.user_id = b.user_id
   where b.id = any(claimed)
   order by b.created_at, b.id;
end $$;

revoke all on function public.write_timed_alerts() from public, anon, authenticated;
grant execute on function public.write_timed_alerts() to service_role;
do $$
declare f text;
begin
  foreach f in array array['alert_tellable(bigint, text)', 'alert_email_due()', 'claim_saved_search_emails(integer, integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

commit;
