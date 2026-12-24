-- 071: the marketing funnel (owner's marketing plan, 2026-12-24, parts 3 and 4).
--
--  1. profiles.first_ref / first_ref_at: the first-touch ref (?ref= on the visitor's first
--     visit, kept in the browser by boot.js) saved on the account. Written once, only by
--     set_my_first_ref(), only for the caller's own account, only in the first 2 days after
--     it was created (a later visit never re-attributes an older account).
--  2. signup_form_opens: one row each time a visitor opens the "Create account" form, with
--     the first-touch ref when there is one. Written only by record_signup_open() (signed
--     out is allowed, like record_ref_visit in 070); read only by admins.
--  3. product_events: 'lesson_started' and 'lesson_finished' join the event CHECK (044's
--     list unchanged otherwise).
--
-- The admin funnel page that reads these is 072_admin_ref_funnel.sql.
-- Idempotent. No data is moved or deleted. Grants are revoked first and given explicitly.

-- 1 ------------------------------------------------------------------------------------
alter table public.profiles add column if not exists first_ref text;
alter table public.profiles add column if not exists first_ref_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_first_ref_check') then
    alter table public.profiles add constraint profiles_first_ref_check
      check (first_ref is null or first_ref ~ '^[a-z0-9_-]{1,40}$');
  end if;
end $$;

create or replace function public.set_my_first_ref(p_ref text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := lower(btrim(coalesce(p_ref, '')));
  v_uid uuid := auth.uid();
begin
  if v_uid is null or v_ref !~ '^[a-z0-9_-]{1,40}$' then
    return false;
  end if;
  update public.profiles p
     set first_ref = v_ref, first_ref_at = now()
   where p.id = v_uid
     and p.first_ref is null
     and exists (select 1 from auth.users u where u.id = v_uid and u.created_at > now() - interval '2 days');
  return found;
end;
$$;
revoke all on function public.set_my_first_ref(text) from public, anon;
grant execute on function public.set_my_first_ref(text) to authenticated, service_role;

-- 2 ------------------------------------------------------------------------------------
create table if not exists public.signup_form_opens (
  id bigserial primary key,
  ref text check (ref is null or ref ~ '^[a-z0-9_-]{1,40}$'),
  created_at timestamptz not null default now()
);
alter table public.signup_form_opens enable row level security;
revoke all on table public.signup_form_opens from public, anon, authenticated;
grant select on table public.signup_form_opens to authenticated;
grant all on table public.signup_form_opens to service_role;
drop policy if exists "signup_form_opens: admins read" on public.signup_form_opens;
create policy "signup_form_opens: admins read" on public.signup_form_opens
  as permissive for select to authenticated using ((select public.is_admin()));

create or replace function public.record_signup_open(p_ref text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := nullif(lower(btrim(coalesce(p_ref, ''))), '');
begin
  if v_ref is not null and v_ref !~ '^[a-z0-9_-]{1,40}$' then
    v_ref := null;
  end if;
  insert into public.signup_form_opens (ref) values (v_ref);
end;
$$;
revoke all on function public.record_signup_open(text) from public;
grant execute on function public.record_signup_open(text) to anon, authenticated, service_role;

-- 3 ------------------------------------------------------------------------------------
alter table public.product_events drop constraint if exists product_events_event_check;
alter table public.product_events add constraint product_events_event_check
  check (event in ('session_start', 'search_performed', 'property_viewed', 'property_saved', 'property_watched',
                   'acquisition_source_opened', 'acquisition_instructions_opened', 'application_opened',
                   'official_source_opened', 'export_performed', 'alert_created', 'alert_opened',
                   'saved_search_created', 'saved_search_opened', 'saved_search_updated', 'state_selected',
                   'county_selected', 'map_used', 'acquisition_section_viewed', 'search_interpreted',
                   'county_dossier_opened', 'link_opened', 'lesson_started', 'lesson_finished'));
