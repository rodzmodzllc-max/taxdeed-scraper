-- 066_admin_business_screen.sql (2026-12-14, master plan section 6: "Admin: run the
-- business from one screen"). Written and live-tested on a scratch cluster; NOT applied.
--
-- 1. public.outreach_requests - the county list-request tracker (sent / replied /
--    waiting / next reminder). Administrators only: the private request log
--    (out/ads/county-list-requests.md, gitignored) is imported with
--    scripts/import_outreach_log.py, which prints SQL to stdout and never writes a
--    file. The table holds office contact addresses, so no customer can read it.
-- 2. public.admin_coverage() - per state and ledger: active rows, counties with
--    active rows, rows their own source has not confirmed in 7 days (app.js
--    unconfirmedRecord(): an auction counts only while its sale is still ahead),
--    and the newest last_seen_at. Administrators only (checked first).
--
-- RLS (CLAUDE.md "RESTRICTIVE/PERMISSIVE lesson"): PERMISSIVE select / insert /
-- update policies for is_admin(), a RESTRICTIVE is_approved() on top, helper calls
-- as InitPlans. Grants are revoked from anon / authenticated BEFORE the explicit
-- ones (Supabase's default privileges grant ALL otherwise). No delete: a request
-- is closed with its status, never removed. Re-runnable.

create table if not exists public.outreach_requests (
  id bigint generated always as identity primary key,
  import_key text unique,
  state text not null check (state ~ '^[A-Z]{2}$'),
  county text not null check (length(county) between 1 and 80),
  office text check (length(office) <= 300),
  contact text check (length(contact) <= 500),
  list_online text check (length(list_online) <= 1000),
  asked text check (length(asked) <= 500),
  status text not null default 'draft' check (status in ('draft', 'sent', 'replied', 'closed', 'skipped')),
  sent_on date,
  replied_on date,
  reply text check (length(reply) <= 2000),
  next_reminder_on date,
  notes text check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists outreach_requests_state_county_idx on public.outreach_requests (state, county);

alter table public.outreach_requests enable row level security;

drop policy if exists "outreach_requests: admin read" on public.outreach_requests;
create policy "outreach_requests: admin read" on public.outreach_requests as permissive for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "outreach_requests: admin insert" on public.outreach_requests;
create policy "outreach_requests: admin insert" on public.outreach_requests as permissive for insert to authenticated
  with check ((select public.is_admin()));
drop policy if exists "outreach_requests: admin update" on public.outreach_requests;
create policy "outreach_requests: admin update" on public.outreach_requests as permissive for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "outreach_requests: approved only" on public.outreach_requests;
create policy "outreach_requests: approved only" on public.outreach_requests as restrictive for all to authenticated
  using ((select public.is_approved())) with check ((select public.is_approved()));

revoke all on table public.outreach_requests from anon, authenticated;
grant select, insert, update on table public.outreach_requests to authenticated;
grant all on table public.outreach_requests to service_role;

-- updated_at / updated_by are the server's, never the client's.
create or replace function public.outreach_requests_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
  end if;
  return new;
end
$$;
revoke all on function public.outreach_requests_touch() from public, anon, authenticated;

drop trigger if exists outreach_requests_touch on public.outreach_requests;
create trigger outreach_requests_touch before insert or update on public.outreach_requests
  for each row execute function public.outreach_requests_touch();

create or replace function public.admin_coverage()
returns table (state text, ledger_type text, active_rows bigint, counties_with_rows bigint,
               unconfirmed_rows bigint, newest_seen timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  select p.state, p.ledger_type,
         count(*)::bigint,
         count(distinct p.county)::bigint,
         (count(*) filter (where (p.last_seen_at is null or p.last_seen_at < now() - interval '7 days')
                             and (p.source <> 'auction' or p.sale_date >= current_date)))::bigint,
         max(p.last_seen_at)
  from public.properties p
  where p.status in ('active', 'available')
  group by p.state, p.ledger_type
  order by p.state, p.ledger_type;
end
$$;
revoke all on function public.admin_coverage() from public, anon;
grant execute on function public.admin_coverage() to authenticated, service_role;
