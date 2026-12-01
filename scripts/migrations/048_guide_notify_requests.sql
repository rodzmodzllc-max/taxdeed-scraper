-- 048_guide_notify_requests.sql
--
-- "Notify me when <county> lists properties" from the public county guides
-- (2026-12-01). A visitor on a signed-out guide page leaves an e-mail address;
-- supabase/functions/guide-notify stores it here, sends ONE confirmation
-- e-mail (double opt-in), and - only after the person confirms - one alert
-- the first time TAXACQ holds customer-visible listings for that state,
-- county and list. Unsubscribe works from every e-mail.
--
-- Nobody but the service role reads or writes the table; administrators may
-- read it (counts in the admin area). No customer and no anonymous visitor
-- can see an address.

begin;

create table if not exists public.guide_notify_requests (
  id                uuid primary key default gen_random_uuid(),
  email             text not null check (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  state             text not null check (state ~ '^[A-Z]{2}$'),
  county            text not null default '' check (char_length(county) <= 80),
  ledger            text not null default 'ANY' check (ledger in ('ANY', 'AUCTIONS', 'AVAILABLE', 'LIENS_CERTIFICATES')),
  token             uuid not null default gen_random_uuid() unique,
  created_at        timestamptz not null default now(),
  confirm_sent_at   timestamptz,
  confirmed_at      timestamptz,
  notified_at       timestamptz,
  unsubscribed_at   timestamptz,
  last_error        text check (last_error is null or char_length(last_error) <= 40)
);

create unique index if not exists guide_notify_requests_one_per_list
  on public.guide_notify_requests (lower(email), state, county, ledger);

alter table public.guide_notify_requests enable row level security;
revoke all on public.guide_notify_requests from public, anon, authenticated;
grant select on public.guide_notify_requests to authenticated;
grant all on public.guide_notify_requests to service_role;

drop policy if exists "guide_notify_requests: admins read" on public.guide_notify_requests;
create policy "guide_notify_requests: admins read" on public.guide_notify_requests
  for select to authenticated using ((select public.is_admin()));

-- Confirmed, still-subscribed requests whose state / county / list now has at
-- least one customer-visible listing (active or available, publication
-- APPROVED*). Service role only.
create or replace function public.guide_notify_due(p_limit int default 50)
returns table (id uuid, email text, state text, county text, ledger text, token uuid, listings bigint)
language sql stable security definer set search_path = public as $$
  select r.id, r.email, r.state, r.county, r.ledger, r.token, c.n
    from public.guide_notify_requests r
    cross join lateral (
      select count(*) as n
        from public.properties p
       where p.state = r.state
         and (r.county = '' or p.county = r.county)
         and p.status in ('active', 'available')
         and coalesce(p.publication_status, 'APPROVED') like 'APPROVED%'  -- NULL is shown today (app.js isPublishable)
         and (r.ledger = 'ANY'
              or (r.ledger = 'AUCTIONS' and p.ledger_type = 'auctions')
              or (r.ledger = 'AVAILABLE' and p.ledger_type = 'buy')
              or (r.ledger = 'LIENS_CERTIFICATES' and p.ledger_type = 'lien'))
    ) c
   where r.confirmed_at is not null and r.notified_at is null and r.unsubscribed_at is null
     and c.n > 0
   order by r.confirmed_at
   limit greatest(1, least(p_limit, 200));
$$;
revoke all on function public.guide_notify_due(int) from public, anon, authenticated;
grant execute on function public.guide_notify_due(int) to service_role;

commit;
