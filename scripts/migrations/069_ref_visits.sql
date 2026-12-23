-- 069_ref_visits.sql (2026-12-23)
--
-- Counts visits that arrive on a tagged link (?ref=fb-flland, or utm_source +
-- utm_campaign) from visitors who are NOT signed in. Before this, a ref was
-- kept only in the visitor's own browser and reached the database inside the
-- session_start event after sign-in, so a click that never signed in left no
-- trace (2026-12-23: a dozen ?ref=fb-... links posted 2026-12-16/17, zero ref
-- visits counted).
--
-- One row = the ref code, the page path and the time. Nothing else: no IP, no
-- user agent, no account, no cookie, no query string beyond the ref itself.
-- Written only by the ref-visit edge function (service role); admins read.
-- Idempotent.

create table if not exists public.ref_visits (
  id          bigserial primary key,
  ref         text not null check (ref ~ '^[a-z0-9_-]{1,40}$'),
  page        text not null check (page ~ '^/[A-Za-z0-9/_.-]{0,159}$'),
  created_at  timestamptz not null default now()
);
create index if not exists ref_visits_ref_time_idx on public.ref_visits (ref, created_at desc);

alter table public.ref_visits enable row level security;
revoke all on public.ref_visits from public, anon, authenticated;
revoke all on sequence public.ref_visits_id_seq from public, anon, authenticated;
grant select on public.ref_visits to authenticated;
grant select, insert on public.ref_visits to service_role;
grant usage on sequence public.ref_visits_id_seq to service_role;

drop policy if exists "ref_visits: admins read" on public.ref_visits;
create policy "ref_visits: admins read" on public.ref_visits
  as permissive for select to authenticated
  using ((select public.is_admin()));
