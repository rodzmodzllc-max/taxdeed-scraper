-- 064 (2026-12-14, owner): paid Learn classes are locked; testers are a real mark.
--
-- Owner's decisions: the free Learn page is four light tutorials (one per
-- ledger and one on using TAXACQ). Everything else - the other courses, the
-- myth cards, the modules still being written - is a paid class, turned OFF
-- for now: the app shows its title and one line, "Locked" and "Request
-- access". No price, no payment. The classes' text is no longer public: it
-- lives in learn_content (seeded by 065) and is readable only by an
-- administrator or an account an administrator has granted that class.
--
--   profiles.is_tester           boolean, default false. New sign-ups are NOT
--                                testers (no backfill to true). Set only by
--                                admin_set_tester(). Replaces the admin area's
--                                per-browser tester marks. Labels only: it
--                                grants nothing; is_approved() is unchanged.
--   learn_courses                the class catalog (id, sort, title, summary).
--   learn_content                one row per locked lesson (body = the lesson
--                                as learn.js draws it, body_es = its Spanish).
--   learn_grants                 (user, class or 'ALL'): who may read a class.
--   learn_access_requests        a signed-in user's "Request access" (one
--                                pending per user and class), decided by an
--                                administrator.
--
-- Row-level security (the 2026-08-24 lesson: every table here has at least one
-- PERMISSIVE select policy, with the RESTRICTIVE is_approved() layered on top;
-- per-user helpers are InitPlans, (select fn())):
--   learn_content          admin, or a grant for that class or 'ALL'
--   learn_grants / _requests  own rows, or admin
--   learn_courses          every approved account (titles are public anyway)
-- No client INSERT / UPDATE / DELETE policy exists on any of them: every write
-- goes through a SECURITY DEFINER function that checks the caller first.
--   request_learn_access(course, note)      approved accounts: own request
--   admin_learn_grant / admin_learn_revoke  administrators only
--   admin_learn_decide(request, approve)    administrators only
--   admin_set_tester(user, on)              administrators only
-- New tables: grants are revoked from anon and authenticated first (Supabase's
-- default privileges grant ALL otherwise), then select is granted back.

alter table public.profiles add column if not exists is_tester boolean not null default false;
comment on column public.profiles.is_tester is
  '064: an administrator marked this account as a tester (admin_set_tester). A label for the admin area only; it grants nothing.';

create table if not exists public.learn_courses (
  id         text primary key check (id ~ '^[a-z][a-z0-9-]{1,63}$'),
  sort       integer not null default 0,
  title      text not null check (char_length(title) between 1 and 200),
  summary    text not null default '' check (char_length(summary) <= 500),
  created_at timestamptz not null default now()
);

create table if not exists public.learn_content (
  id         text primary key check (id ~ '^[a-z][a-z0-9-]{1,63}$'),
  course_id  text not null references public.learn_courses(id) on delete cascade,
  sort       integer not null default 0,
  body       jsonb not null check (jsonb_typeof(body) = 'object'),
  body_es    jsonb check (body_es is null or jsonb_typeof(body_es) = 'object'),
  updated_at timestamptz not null default now()
);
create index if not exists learn_content_course_idx on public.learn_content (course_id, sort);

create table if not exists public.learn_grants (
  user_id    uuid not null references auth.users(id) on delete cascade,
  course_id  text not null check (course_id = 'ALL' or course_id ~ '^[a-z][a-z0-9-]{1,63}$'),
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  note       text check (note is null or char_length(note) <= 500),
  primary key (user_id, course_id)
);

create table if not exists public.learn_access_requests (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  course_id   text not null check (course_id = 'ALL' or course_id ~ '^[a-z][a-z0-9-]{1,63}$'),
  note        text check (note is null or char_length(note) <= 500),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  decided_by  uuid references auth.users(id) on delete set null
);
create unique index if not exists learn_access_requests_one_pending
  on public.learn_access_requests (user_id, course_id) where status = 'pending';
create index if not exists learn_access_requests_status_idx on public.learn_access_requests (status, created_at);

alter table public.learn_courses enable row level security;
alter table public.learn_content enable row level security;
alter table public.learn_grants enable row level security;
alter table public.learn_access_requests enable row level security;

revoke all on table public.learn_courses, public.learn_content, public.learn_grants, public.learn_access_requests from anon, authenticated;
grant select on table public.learn_courses, public.learn_content, public.learn_grants, public.learn_access_requests to authenticated;
grant all on table public.learn_courses, public.learn_content, public.learn_grants, public.learn_access_requests to service_role;

drop policy if exists "learn_courses: approved read" on public.learn_courses;
create policy "learn_courses: approved read" on public.learn_courses
  as permissive for select to authenticated using (true);
drop policy if exists "learn_courses: approved only" on public.learn_courses;
create policy "learn_courses: approved only" on public.learn_courses
  as restrictive for select to authenticated using ((select public.is_approved()));

drop policy if exists "learn_content: admin or granted" on public.learn_content;
create policy "learn_content: admin or granted" on public.learn_content
  as permissive for select to authenticated using (
    (select public.is_admin())
    or exists (select 1 from public.learn_grants g
               where g.user_id = (select auth.uid()) and g.course_id in (learn_content.course_id, 'ALL')));
drop policy if exists "learn_content: approved only" on public.learn_content;
create policy "learn_content: approved only" on public.learn_content
  as restrictive for select to authenticated using ((select public.is_approved()));

drop policy if exists "learn_grants: own or admin" on public.learn_grants;
create policy "learn_grants: own or admin" on public.learn_grants
  as permissive for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "learn_grants: approved only" on public.learn_grants;
create policy "learn_grants: approved only" on public.learn_grants
  as restrictive for select to authenticated using ((select public.is_approved()));

drop policy if exists "learn_access_requests: own or admin" on public.learn_access_requests;
create policy "learn_access_requests: own or admin" on public.learn_access_requests
  as permissive for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "learn_access_requests: approved only" on public.learn_access_requests;
create policy "learn_access_requests: approved only" on public.learn_access_requests
  as restrictive for select to authenticated using ((select public.is_approved()));

-- A signed-in, approved account asks for one class (or 'ALL'). Returns
-- 'granted' when it can already read it, else 'pending' (one pending request
-- per account and class; asking again changes nothing).
create or replace function public.request_learn_access(p_course text, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  c text := nullif(btrim(coalesce(p_course, '')), '');
  n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if uid is null or not public.is_approved() then
    raise exception 'request_learn_access: signed-in, approved accounts only' using errcode = '42501';
  end if;
  if c is null or (c <> 'ALL' and not exists (select 1 from public.learn_courses where id = c)) then
    raise exception 'request_learn_access: no such class' using errcode = '22023';
  end if;
  if n is not null and char_length(n) > 500 then
    raise exception 'request_learn_access: note is too long' using errcode = '22023';
  end if;
  if exists (select 1 from public.learn_grants where user_id = uid and course_id in (c, 'ALL')) then
    return 'granted';
  end if;
  insert into public.learn_access_requests (user_id, course_id, note)
  values (uid, c, n)
  on conflict (user_id, course_id) where status = 'pending' do nothing;
  return 'pending';
end;
$$;
revoke all on function public.request_learn_access(text, text) from public, anon;
grant execute on function public.request_learn_access(text, text) to authenticated;

-- Administrators: unlock a class (or 'ALL') for an account. A pending request
-- the grant answers is marked approved.
create or replace function public.admin_learn_grant(p_user uuid, p_course text, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  c text := nullif(btrim(coalesce(p_course, '')), '');
begin
  if not public.is_admin() then
    raise exception 'admin_learn_grant: administrators only' using errcode = '42501';
  end if;
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'admin_learn_grant: no such account' using errcode = 'P0002';
  end if;
  if c is null or (c <> 'ALL' and not exists (select 1 from public.learn_courses where id = c)) then
    raise exception 'admin_learn_grant: no such class' using errcode = '22023';
  end if;
  insert into public.learn_grants (user_id, course_id, granted_by, note)
  values (p_user, c, auth.uid(), nullif(btrim(coalesce(p_note, '')), ''))
  on conflict (user_id, course_id) do nothing;
  update public.learn_access_requests r
     set status = 'approved', decided_at = now(), decided_by = auth.uid()
   where r.user_id = p_user and r.status = 'pending' and (r.course_id = c or c = 'ALL');
  return c;
end;
$$;
revoke all on function public.admin_learn_grant(uuid, text, text) from public, anon;
grant execute on function public.admin_learn_grant(uuid, text, text) to authenticated;

-- Administrators: lock a class again for an account. True when a grant was removed.
create or replace function public.admin_learn_revoke(p_user uuid, p_course text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'admin_learn_revoke: administrators only' using errcode = '42501';
  end if;
  delete from public.learn_grants where user_id = p_user and course_id = p_course;
  return found;
end;
$$;
revoke all on function public.admin_learn_revoke(uuid, text) from public, anon;
grant execute on function public.admin_learn_revoke(uuid, text) to authenticated;

-- Administrators: approve (grant that class) or decline a pending request.
create or replace function public.admin_learn_decide(p_request bigint, p_approve boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  req public.learn_access_requests%rowtype;
begin
  if not public.is_admin() then
    raise exception 'admin_learn_decide: administrators only' using errcode = '42501';
  end if;
  select * into req from public.learn_access_requests where id = p_request for update;
  if not found then
    raise exception 'admin_learn_decide: no such request' using errcode = 'P0002';
  end if;
  if req.status <> 'pending' then
    raise exception 'admin_learn_decide: already %', req.status using errcode = '22023';
  end if;
  if coalesce(p_approve, false) then
    insert into public.learn_grants (user_id, course_id, granted_by, note)
    values (req.user_id, req.course_id, auth.uid(), 'Approved request')
    on conflict (user_id, course_id) do nothing;
  end if;
  update public.learn_access_requests
     set status = case when coalesce(p_approve, false) then 'approved' else 'declined' end,
         decided_at = now(), decided_by = auth.uid()
   where id = p_request;
  return case when coalesce(p_approve, false) then 'approved' else 'declined' end;
end;
$$;
revoke all on function public.admin_learn_decide(bigint, boolean) from public, anon;
grant execute on function public.admin_learn_decide(bigint, boolean) to authenticated;

-- Administrators: mark or unmark an account as a tester. Never an
-- administrator (an administrator is shown as one already).
create or replace function public.admin_set_tester(p_user uuid, p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'admin_set_tester: administrators only' using errcode = '42501';
  end if;
  select * into target from public.profiles where id = p_user;
  if not found then
    raise exception 'admin_set_tester: no such account' using errcode = 'P0002';
  end if;
  if target.is_admin then
    raise exception 'admin_set_tester: not on an administrator' using errcode = '22023';
  end if;
  update public.profiles set is_tester = coalesce(p_on, false) where id = p_user;
  return coalesce(p_on, false);
end;
$$;
revoke all on function public.admin_set_tester(uuid, boolean) from public, anon;
grant execute on function public.admin_set_tester(uuid, boolean) to authenticated;
