-- =====================================================================================================================
-- DRAFT — NOT APPLIED — needs owner approval
-- =====================================================================================================================
-- draft_migration_learn_entitlements.sql  (written 2026-12-28)
--
-- Kept in docs/education/ on purpose: no CI job, test glob or migration runner reads this folder, so nothing can
-- apply it by accident. To use it, the owner approves, it is reviewed, copied to scripts/migrations/0NN_*.sql with
-- tests, and applied in the Supabase SQL editor as one transaction. Design and user-facing effect:
-- docs/education/ENTITLEMENT_ARCHITECTURE.md. Course tiers: docs/education/COURSE_CLASSIFICATION.md.
--
-- What it does
--   * learn_courses.access_tier ('free' | 'premium'; NULL treated as premium) and learn_content.free_preview.
--   * learn_products / learn_product_courses: what can be granted or sold (course, bundle, subscription, path).
--     No price is stored here; provider price references stay NULL until a provider is chosen.
--   * learn_entitlements: user, product, source (free | purchase | subscription | admin | promo), starts_at,
--     expires_at, granted_by, note, external_ref, revoked_*. Rows are never deleted by any function here.
--   * Every existing learn_grants row is copied to an entitlement (ALL -> product 'education-all', source 'admin').
--     learn_grants is kept, unchanged; a trigger mirrors later grants / revocations made by the existing admin UI.
--   * ONE server-side decision: learn_can_read(course) (same signature, so learn_quiz() and submit_learn_quiz() follow
--     it unchanged), learn_can_read_lesson(lesson), learn_can_read_object(storage name). Every RLS policy on lessons,
--     videos, quizzes and the learn-videos bucket calls them.
--   * Server-side lesson progress (learn_progress, learn_mark_done), request workflow v2 (approve / deny / comp, expiry,
--     admin note), an admin notification queue (nothing sends it), an audit log, promo codes, and two service-role-only
--     hooks for a future payment provider (none chosen, none activated).
--
-- What it never does: delete or rewrite a lesson, quiz, grant, request, attempt, completion or certificate; touch
-- profiles, app_settings, open_access() or is_approved(); write storage objects; send anything.
--
-- Idempotent: CREATE ... IF NOT EXISTS, CREATE OR REPLACE, DROP POLICY IF EXISTS + CREATE POLICY, ON CONFLICT DO
-- NOTHING, and a one-time seed guarded by learn_seed_marks. Re-running it changes nothing an administrator set later.
-- Rollback: at the end of this file (commented out).
-- =====================================================================================================================

begin;

-- ------------------------------------------------------------------------------------------------ 0. helpers
-- A signed-in account whose access was not revoked. Replaces is_approved() as the gate for Learn only: a buyer of a
-- class must not also need manual approval. is_approved() itself is not changed.
create or replace function public.learn_member() returns boolean
  language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.access_revoked_at is not null);
$$;

-- One-time seed marks, so a re-run never overwrites an administrator's later choice.
create table if not exists public.learn_seed_marks (
  key        text primary key,
  applied_at timestamptz not null default now()
);
alter table public.learn_seed_marks enable row level security;
revoke all on public.learn_seed_marks from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ 1. tiers
alter table public.learn_courses add column if not exists access_tier text;
alter table public.learn_content add column if not exists free_preview boolean not null default false;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'learn_courses_access_tier_check') then
    alter table public.learn_courses add constraint learn_courses_access_tier_check
      check (access_tier is null or access_tier in ('free', 'premium'));
  end if;
end $$;

do $$
begin
  if not exists (select 1 from public.learn_seed_marks where key = 'tiers-2026-12-28') then
    -- COURSE_CLASSIFICATION.md section 2: 6 free, 13 premium.
    update public.learn_courses set access_tier = 'free'
     where id in ('start-here', 'reading-a-record', 'before-you-buy', 'using-taxacq-more', 'myths', 'quizzes-certificate');
    update public.learn_courses set access_tier = 'premium' where access_tier is null;
    -- Free previews inside premium courses: 5 named lessons + one "find the sale" lesson per state (15;
    -- Florida's is the tax deed auction one).
    update public.learn_content set free_preview = true
     where id in ('check-checklist', 'money-full-cost', 'bid-how', 'after-recording', 'after-possession',
                  'fl-auctions-1', 'tx-tax-sales-1', 'mi-tax-auctions-1', 'la-adjudicated-1', 'az-state-cp-1',
                  'sc-tax-sales-1', 'wi-county-sales-1', 'co-tax-liens-1', 'mn-tax-forfeited-1', 'mo-tax-sales-1',
                  'ok-resale-1', 'pa-repository-1', 'tn-tax-sales-1', 'al-state-land-1', 'wy-tax-sale-1');
    insert into public.learn_seed_marks (key) values ('tiers-2026-12-28');
  end if;
end $$;

-- ------------------------------------------------------------------------------------------------ 2. products
create table if not exists public.learn_products (
  id                 text primary key check (id ~ '^[a-z][a-z0-9-]{1,63}$'),
  kind               text not null check (kind in ('course', 'bundle', 'subscription', 'path')),
  title              text not null check (char_length(title) between 1 and 200),
  status             text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  default_days       integer check (default_days is null or default_days between 1 and 3660),
  provider           text,                         -- NULL until a payment provider is chosen
  provider_price_ref text,                         -- NULL until then; never a secret
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create table if not exists public.learn_product_courses (
  product_id text not null references public.learn_products(id) on delete cascade,
  course_id  text not null check (course_id = '*' or course_id ~ '^[a-z][a-z0-9-]{1,63}$'),  -- '*' = every course
  primary key (product_id, course_id)
);
alter table public.learn_products        enable row level security;
alter table public.learn_product_courses enable row level security;
revoke all on public.learn_products, public.learn_product_courses from public, anon, authenticated;
grant select on public.learn_products, public.learn_product_courses to authenticated;
drop policy if exists "learn_products: member read" on public.learn_products;
create policy "learn_products: member read" on public.learn_products
  for select to authenticated using ((select public.learn_member()) and (status <> 'draft' or (select public.is_admin())));
drop policy if exists "learn_product_courses: member read" on public.learn_product_courses;
create policy "learn_product_courses: member read" on public.learn_product_courses
  for select to authenticated using ((select public.learn_member()));

-- Seed (insert-only; never overwrites).
insert into public.learn_products (id, kind, title, status) values
  ('education-all',     'bundle',       'All classes (administrator grant)', 'active'),
  ('education-premium', 'subscription', 'Education Premium',                 'draft')
on conflict (id) do nothing;
insert into public.learn_product_courses (product_id, course_id) values
  ('education-all', '*'), ('education-premium', '*')
on conflict do nothing;
-- One course product per class, so a per-class grant or a later per-class sale has a product to point at.
insert into public.learn_products (id, kind, title, status)
select 'course-' || c.id, 'course', c.title, 'draft' from public.learn_courses c
on conflict (id) do nothing;
insert into public.learn_product_courses (product_id, course_id)
select 'course-' || c.id, c.id from public.learn_courses c
on conflict do nothing;
-- Investor Premium is deliberately NOT a learn product: it is the investor entitlement of migration 027 (not applied).
-- Education Premium never implies Investor Premium, and the reverse; a future combined offer holds one row in each.

-- ------------------------------------------------------------------------------------------------ 3. entitlements
create table if not exists public.learn_entitlements (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  product_id    text not null references public.learn_products(id),
  source        text not null check (source in ('free', 'purchase', 'subscription', 'admin', 'promo')),
  starts_at     timestamptz not null default now(),
  expires_at    timestamptz,                                   -- NULL = no end
  granted_by    uuid references auth.users(id) on delete set null,
  note          text check (note is null or char_length(note) <= 500),
  external_ref  text check (external_ref is null or char_length(external_ref) <= 200),
  revoked_at    timestamptz,
  revoked_by    uuid references auth.users(id) on delete set null,
  revoke_reason text check (revoke_reason is null or char_length(revoke_reason) <= 500),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (expires_at is null or expires_at > starts_at)
);
create unique index if not exists learn_entitlements_ref_uq
  on public.learn_entitlements (user_id, source, external_ref) where external_ref is not null;
create index if not exists learn_entitlements_user_idx on public.learn_entitlements (user_id);
alter table public.learn_entitlements enable row level security;
revoke all on public.learn_entitlements from public, anon, authenticated;
grant select on public.learn_entitlements to authenticated;
drop policy if exists "learn_entitlements: own or admin" on public.learn_entitlements;
create policy "learn_entitlements: own or admin" on public.learn_entitlements
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "learn_entitlements: member only" on public.learn_entitlements;
create policy "learn_entitlements: member only" on public.learn_entitlements
  as restrictive for select to authenticated using ((select public.learn_member()) or (select public.is_admin()));

-- Preserve every existing grant (production 2026-12-28: 1 row, course 'ALL'). Idempotent through external_ref.
insert into public.learn_entitlements (user_id, product_id, source, starts_at, granted_by, note, external_ref)
select g.user_id,
       case when g.course_id = 'ALL' then 'education-all' else 'course-' || g.course_id end,
       'admin', g.granted_at, g.granted_by,
       left(coalesce(g.note || ' ', '') || '(migrated from learn_grants)', 500),
       'learn_grants:' || g.course_id
  from public.learn_grants g
 where g.course_id = 'ALL' or exists (select 1 from public.learn_products p where p.id = 'course-' || g.course_id)
on conflict do nothing;

-- Keep the existing admin UI (admin_learn_grant / admin_learn_revoke write learn_grants) in step with entitlements.
create or replace function public.learn_grants_mirror() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.learn_entitlements (user_id, product_id, source, starts_at, granted_by, note, external_ref)
    values (new.user_id, case when new.course_id = 'ALL' then 'education-all' else 'course-' || new.course_id end,
            'admin', new.granted_at, new.granted_by, new.note, 'learn_grants:' || new.course_id)
    on conflict do nothing;
    -- A re-grant after a revoke re-opens the mirrored row.
    update public.learn_entitlements
       set revoked_at = null, revoked_by = null, revoke_reason = null, updated_at = now()
     where user_id = new.user_id and source = 'admin' and external_ref = 'learn_grants:' || new.course_id
       and revoked_at is not null;
    return new;
  elsif tg_op = 'DELETE' then
    update public.learn_entitlements
       set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = 'learn_grants row removed', updated_at = now()
     where user_id = old.user_id and source = 'admin' and external_ref = 'learn_grants:' || old.course_id
       and revoked_at is null;
    return old;
  end if;
  return null;
end $$;
drop trigger if exists learn_grants_mirror on public.learn_grants;
create trigger learn_grants_mirror after insert or delete on public.learn_grants
  for each row execute function public.learn_grants_mirror();

-- ------------------------------------------------------------------------------------------------ 4. the decision
-- True when the caller holds an active entitlement covering the course.
create or replace function public.learn_has_entitlement(p_course text) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.learn_entitlements e
      join public.learn_product_courses pc on pc.product_id = e.product_id
     where e.user_id = auth.uid()
       and e.revoked_at is null
       and e.starts_at <= now()
       and (e.expires_at is null or e.expires_at > now())
       and (pc.course_id = p_course or pc.course_id = '*'));
$$;

-- THE course-level check. Same signature as today, so learn_quiz() and submit_learn_quiz() use it unchanged.
create or replace function public.learn_can_read(p_course text) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.learn_member()
     and (public.is_admin()
          or exists (select 1 from public.learn_courses c where c.id = p_course and c.access_tier = 'free')
          or public.learn_has_entitlement(p_course));
$$;

-- Lesson-level: the course check, or a free preview lesson for any member.
create or replace function public.learn_can_read_lesson(p_lesson text) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.learn_content l
                  where l.id = p_lesson
                    and (public.learn_can_read(l.course_id) or (l.free_preview and public.learn_member())));
$$;

-- Storage object '<course>/<lesson>.<ext>' in learn-videos: the lesson check, and the folder must be the lesson's class.
create or replace function public.learn_can_read_object(p_name text) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.learn_content l
                  where l.id = split_part(split_part(p_name, '/', 2), '.', 1)
                    and l.course_id = split_part(p_name, '/', 1))
     and public.learn_can_read_lesson(split_part(split_part(p_name, '/', 2), '.', 1));
$$;

revoke all on function public.learn_member(), public.learn_has_entitlement(text), public.learn_can_read(text),
  public.learn_can_read_lesson(text), public.learn_can_read_object(text) from public, anon;
-- Policies run as the caller, so the caller must be able to execute the checks. Each answers only about auth.uid().
grant execute on function public.learn_member(), public.learn_has_entitlement(text), public.learn_can_read(text),
  public.learn_can_read_lesson(text), public.learn_can_read_object(text) to authenticated;

-- ------------------------------------------------------------------------------------------------ 5. policies
-- Lessons
drop policy if exists "learn_content: admin or granted" on public.learn_content;
drop policy if exists "learn_content: readable" on public.learn_content;
create policy "learn_content: readable" on public.learn_content
  for select to authenticated using ((select public.is_admin()) or public.learn_can_read_lesson(id));
-- Videos (rows)
drop policy if exists "learn_videos: admin or granted" on public.learn_videos;
drop policy if exists "learn_videos: readable" on public.learn_videos;
create policy "learn_videos: readable" on public.learn_videos
  for select to authenticated using ((select public.is_admin()) or public.learn_can_read_lesson(lesson_id));
-- Quizzes (titles only; questions stay behind learn_quiz(), which has no client grant on its table)
drop policy if exists "learn_quizzes: admin or granted" on public.learn_quizzes;
drop policy if exists "learn_quizzes: readable" on public.learn_quizzes;
create policy "learn_quizzes: readable" on public.learn_quizzes
  for select to authenticated using ((select public.is_admin()) or public.learn_can_read(course_id));

-- The RESTRICTIVE gate moves from is_approved() to learn_member() on every Learn table (a paying learner may not be
-- "approved" once the free period ends). learn_quiz_questions keeps no client grant and no policy.
do $$
declare t text;
begin
  foreach t in array array['learn_courses', 'learn_content', 'learn_videos', 'learn_quizzes', 'learn_grants',
                           'learn_access_requests', 'learn_quiz_attempts', 'learn_completions', 'learn_certificates']
  loop
    execute format('drop policy if exists %I on public.%I', t || ': approved only', t);
    execute format('drop policy if exists %I on public.%I', t || ': member only', t);
    execute format('create policy %I on public.%I as restrictive for select to authenticated '
                   'using ((select public.learn_member()) or (select public.is_admin()))', t || ': member only', t);
  end loop;
end $$;

-- Storage: learn-videos stays PRIVATE (bucket setting untouched). Reads (and so createSignedUrl) need the lesson check.
drop policy if exists "learn-videos: admin or granted read" on storage.objects;
drop policy if exists "learn-videos: readable" on storage.objects;
create policy "learn-videos: readable" on storage.objects
  for select to authenticated
  using (bucket_id = 'learn-videos' and ((select public.is_admin()) or public.learn_can_read_object(name)));
drop policy if exists "learn-videos: approved only" on storage.objects;
drop policy if exists "learn-videos: member only" on storage.objects;
create policy "learn-videos: member only" on storage.objects
  as restrictive for select to authenticated
  using (bucket_id is distinct from 'learn-videos' or (select public.learn_member()) or (select public.is_admin()));
-- (admin insert / update / remove policies on learn-videos are unchanged.)

-- ------------------------------------------------------------------------------------------------ 6. outline
-- What a class contains, for the locked card: titles and flags only, never a body. Myth cards have no title field.
create or replace function public.learn_course_outline(p_course text)
returns table (lesson_id text, sort integer, title text, free_preview boolean, readable boolean, has_video boolean)
  language sql stable security definer set search_path = public as $$
  select l.id, l.sort, coalesce(l.body ->> 'title', 'Myth vs fact card'), l.free_preview,
         public.learn_can_read_lesson(l.id),
         exists (select 1 from public.learn_videos v where v.lesson_id = l.id)
    from public.learn_content l
   where l.course_id = p_course and public.learn_member()
   order by l.sort;
$$;
revoke all on function public.learn_course_outline(text) from public, anon;
grant execute on function public.learn_course_outline(text) to authenticated;

-- ------------------------------------------------------------------------------------------------ 7. progress
-- Server copy of "Mark as done". Never deleted when access ends: a returning buyer finds their progress.
create table if not exists public.learn_progress (
  user_id     uuid not null references auth.users(id) on delete cascade,
  lesson_id   text not null check (lesson_id ~ '^[a-z][a-z0-9-]{1,63}$'),  -- no FK: progress outlives a lesson edit
  finished_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);
alter table public.learn_progress enable row level security;
revoke all on public.learn_progress from public, anon, authenticated;
grant select on public.learn_progress to authenticated;
drop policy if exists "learn_progress: own or admin" on public.learn_progress;
create policy "learn_progress: own or admin" on public.learn_progress
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.learn_mark_done(p_lesson text, p_done boolean default true) returns boolean
  language plpgsql security definer set search_path = public as $$
begin
  if not public.learn_can_read_lesson(p_lesson) then
    raise exception 'learn_mark_done: this lesson is locked' using errcode = '42501';
  end if;
  if coalesce(p_done, true) then
    insert into public.learn_progress (user_id, lesson_id) values (auth.uid(), p_lesson) on conflict do nothing;
  else
    -- "Mark as not done" is the learner's own choice about their own row (the only delete in this file).
    delete from public.learn_progress where user_id = auth.uid() and lesson_id = p_lesson;
  end if;
  return coalesce(p_done, true);
end $$;
revoke all on function public.learn_mark_done(text, boolean) from public, anon;
grant execute on function public.learn_mark_done(text, boolean) to authenticated;

-- ------------------------------------------------------------------------------------------------ 8. free path
create table if not exists public.learn_path_items (
  course_id text not null references public.learn_courses(id) on delete cascade,   -- the path, e.g. 'first-purchase'
  lesson_id text not null references public.learn_content(id) on delete cascade,
  sort      integer not null,
  primary key (course_id, lesson_id)
);
alter table public.learn_path_items enable row level security;
revoke all on public.learn_path_items from public, anon, authenticated;
grant select on public.learn_path_items to authenticated;
drop policy if exists "learn_path_items: member read" on public.learn_path_items;
create policy "learn_path_items: member read" on public.learn_path_items
  for select to authenticated using ((select public.learn_member()));
-- A free path may only hold lessons a free member can read (free course or free preview).
create or replace function public.learn_path_items_check() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.learn_courses c where c.id = new.course_id and c.access_tier = 'free')
     and not exists (select 1 from public.learn_content l join public.learn_courses c on c.id = l.course_id
                      where l.id = new.lesson_id and (c.access_tier = 'free' or l.free_preview)) then
    raise exception 'learn_path_items: % is premium; mark it free_preview first', new.lesson_id using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists learn_path_items_check on public.learn_path_items;
create trigger learn_path_items_check before insert or update on public.learn_path_items
  for each row execute function public.learn_path_items_check();
-- The 'first-purchase' course row, its items and its final quiz are loaded later by an administrator from the
-- private content file (the NEW lessons are not written yet). Nothing is seeded here.

-- ------------------------------------------------------------------------------------------------ 9. audit + queue
create table if not exists public.learn_audit_log (
  id             bigint generated always as identity primary key,
  at             timestamptz not null default now(),
  actor          uuid,                 -- auth.uid() at the time; NULL for service role / provider webhooks
  action         text not null,
  user_id        uuid,
  product_id     text,
  entitlement_id bigint,
  request_id     bigint,
  detail         jsonb not null default '{}'::jsonb
);
alter table public.learn_audit_log enable row level security;
revoke all on public.learn_audit_log from public, anon, authenticated;
grant select on public.learn_audit_log to authenticated;
drop policy if exists "learn_audit_log: admin read" on public.learn_audit_log;
create policy "learn_audit_log: admin read" on public.learn_audit_log
  for select to authenticated using ((select public.is_admin()));

-- Notification queue: one row per new request. NOTHING sends it in this migration; a later, separately approved
-- sender (e-mail / push) marks sent_at. The admin badge reads admin_learn_pending().
create table if not exists public.learn_admin_queue (
  id         bigint generated always as identity primary key,
  request_id bigint not null,
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
create unique index if not exists learn_admin_queue_request_uq on public.learn_admin_queue (request_id);
alter table public.learn_admin_queue enable row level security;
revoke all on public.learn_admin_queue from public, anon, authenticated;
grant select on public.learn_admin_queue to authenticated;
drop policy if exists "learn_admin_queue: admin read" on public.learn_admin_queue;
create policy "learn_admin_queue: admin read" on public.learn_admin_queue
  for select to authenticated using ((select public.is_admin()));

create or replace function public.learn_entitlements_audit() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  insert into public.learn_audit_log (actor, action, user_id, product_id, entitlement_id, detail)
  values (auth.uid(),
          case when tg_op = 'INSERT' then 'entitlement_created'
               when new.revoked_at is not null and old.revoked_at is null then 'entitlement_revoked'
               when new.revoked_at is null and old.revoked_at is not null then 'entitlement_restored'
               else 'entitlement_changed' end,
          new.user_id, new.product_id, new.id,
          jsonb_build_object('source', new.source, 'starts_at', new.starts_at, 'expires_at', new.expires_at,
                             'note', new.note, 'external_ref', new.external_ref, 'revoke_reason', new.revoke_reason));
  return new;
end $$;
drop trigger if exists learn_entitlements_audit on public.learn_entitlements;
create trigger learn_entitlements_audit after insert or update on public.learn_entitlements
  for each row execute function public.learn_entitlements_audit();

create or replace function public.learn_requests_audit() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.learn_admin_queue (request_id) values (new.id) on conflict do nothing;
    insert into public.learn_audit_log (actor, action, user_id, request_id, detail)
    values (auth.uid(), 'request_created', new.user_id, new.id, jsonb_build_object('course_id', new.course_id));
  elsif new.status is distinct from old.status then
    insert into public.learn_audit_log (actor, action, user_id, request_id, detail)
    values (auth.uid(), 'request_' || new.status, new.user_id, new.id,
            jsonb_build_object('course_id', new.course_id, 'decision', new.decision, 'expires_at', new.expires_at));
  end if;
  return new;
end $$;

-- ------------------------------------------------------------------------------------------------ 10. requests v2
alter table public.learn_access_requests add column if not exists product_id text;
alter table public.learn_access_requests add column if not exists decision   text;
alter table public.learn_access_requests add column if not exists expires_at timestamptz;
alter table public.learn_access_requests add column if not exists admin_note text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'learn_access_requests_decision_check') then
    alter table public.learn_access_requests add constraint learn_access_requests_decision_check
      check (decision is null or decision in ('approved', 'declined', 'comped'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'learn_access_requests_admin_note_check') then
    alter table public.learn_access_requests add constraint learn_access_requests_admin_note_check
      check (admin_note is null or char_length(admin_note) <= 500);
  end if;
end $$;
drop trigger if exists learn_requests_audit on public.learn_access_requests;
create trigger learn_requests_audit after insert or update on public.learn_access_requests
  for each row execute function public.learn_requests_audit();

-- request_learn_access: same signature and return values; the gate is learn_member() and the "already open" answer
-- comes from the entitlement decision (so a free class answers 'granted').
create or replace function public.request_learn_access(p_course text, p_note text default null) returns text
  language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  c text := nullif(btrim(coalesce(p_course, '')), '');
  n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if uid is null or not public.learn_member() then
    raise exception 'request_learn_access: signed-in accounts only' using errcode = '42501';
  end if;
  if c is null or (c <> 'ALL' and not exists (select 1 from public.learn_courses where id = c)) then
    raise exception 'request_learn_access: no such class' using errcode = '22023';
  end if;
  if n is not null and char_length(n) > 500 then
    raise exception 'request_learn_access: note is too long' using errcode = '22023';
  end if;
  if (c = 'ALL' and public.learn_has_entitlement('*')) or (c <> 'ALL' and public.learn_can_read(c)) then
    return 'granted';
  end if;
  insert into public.learn_access_requests (user_id, course_id, note, product_id)
  values (uid, c, n, case when c = 'ALL' then 'education-all' else 'course-' || c end)
  on conflict (user_id, course_id) where status = 'pending' do nothing;
  return 'pending';
end $$;
-- learn_has_entitlement('*') is true only for an active all-classes product (an item with course_id '*').

-- Decide a request: approve (admin entitlement), comp (complimentary, usually with an expiry), deny.
create or replace function public.admin_learn_decide_v2(p_request bigint, p_decision text,
                                                        p_expires_at timestamptz default null,
                                                        p_note text default null) returns text
  language plpgsql security definer set search_path = public as $$
declare
  req public.learn_access_requests%rowtype;
  d text := lower(btrim(coalesce(p_decision, '')));
  prod text;
begin
  if not public.is_admin() then
    raise exception 'admin_learn_decide_v2: administrators only' using errcode = '42501';
  end if;
  if d not in ('approve', 'comp', 'deny') then
    raise exception 'admin_learn_decide_v2: decision is approve, comp or deny' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'admin_learn_decide_v2: expiry must be in the future' using errcode = '22023';
  end if;
  select * into req from public.learn_access_requests where id = p_request for update;
  if not found then
    raise exception 'admin_learn_decide_v2: no such request' using errcode = 'P0002';
  end if;
  if req.status <> 'pending' then
    raise exception 'admin_learn_decide_v2: already %', req.status using errcode = '22023';
  end if;
  prod := coalesce(req.product_id, case when req.course_id = 'ALL' then 'education-all' else 'course-' || req.course_id end);
  if d in ('approve', 'comp') then
    insert into public.learn_entitlements (user_id, product_id, source, expires_at, granted_by, note, external_ref)
    values (req.user_id, prod, 'admin', p_expires_at, auth.uid(),
            left(case when d = 'comp' then 'Complimentary. ' else 'Approved request. ' end || coalesce(p_note, ''), 500),
            'request:' || req.id)
    on conflict do nothing;
  end if;
  update public.learn_access_requests
     set status = case when d = 'deny' then 'declined' else 'approved' end,
         decision = case d when 'approve' then 'approved' when 'comp' then 'comped' else 'declined' end,
         expires_at = p_expires_at, admin_note = nullif(btrim(coalesce(p_note, '')), ''),
         decided_at = now(), decided_by = auth.uid()
   where id = p_request;
  update public.learn_admin_queue set sent_at = coalesce(sent_at, now()) where request_id = p_request;
  return case d when 'deny' then 'declined' else 'approved' end;
end $$;

-- Direct grant / revoke of an entitlement by an administrator (no request needed).
create or replace function public.admin_learn_entitle(p_user uuid, p_product text, p_expires_at timestamptz default null,
                                                      p_note text default null) returns bigint
  language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_admin() then
    raise exception 'admin_learn_entitle: administrators only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'admin_learn_entitle: no such account' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.learn_products where id = p_product) then
    raise exception 'admin_learn_entitle: no such product' using errcode = '22023';
  end if;
  insert into public.learn_entitlements (user_id, product_id, source, expires_at, granted_by, note)
  values (p_user, p_product, 'admin', p_expires_at, auth.uid(), nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_learn_revoke_entitlement(p_id bigint, p_reason text) returns boolean
  language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'admin_learn_revoke_entitlement: administrators only' using errcode = '42501';
  end if;
  update public.learn_entitlements
     set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = left(coalesce(p_reason, ''), 500), updated_at = now()
   where id = p_id and revoked_at is null;
  return found;
end $$;

create or replace function public.admin_learn_pending() returns integer
  language sql stable security definer set search_path = public as $$
  select case when public.is_admin()
              then (select count(*)::integer from public.learn_access_requests where status = 'pending') end;
$$;

-- The caller's own entitlements, for the account page.
create or replace function public.my_learn_entitlements()
returns table (id bigint, product_id text, product_title text, source text, starts_at timestamptz,
               expires_at timestamptz, active boolean)
  language sql stable security definer set search_path = public as $$
  select e.id, e.product_id, p.title, e.source, e.starts_at, e.expires_at,
         e.revoked_at is null and e.starts_at <= now() and (e.expires_at is null or e.expires_at > now())
    from public.learn_entitlements e join public.learn_products p on p.id = e.product_id
   where e.user_id = auth.uid()
   order by e.created_at desc;
$$;

revoke all on function public.admin_learn_decide_v2(bigint, text, timestamptz, text),
  public.admin_learn_entitle(uuid, text, timestamptz, text), public.admin_learn_revoke_entitlement(bigint, text),
  public.admin_learn_pending(), public.my_learn_entitlements(), public.request_learn_access(text, text)
  from public, anon;
grant execute on function public.admin_learn_decide_v2(bigint, text, timestamptz, text),
  public.admin_learn_entitle(uuid, text, timestamptz, text), public.admin_learn_revoke_entitlement(bigint, text),
  public.admin_learn_pending(), public.my_learn_entitlements(), public.request_learn_access(text, text)
  to authenticated;

-- ------------------------------------------------------------------------------------------------ 11. certificates
-- Same as today except the gate: a certificate is earned by a completion, which submit_learn_quiz() records only
-- while the learner could read the class. It is never withdrawn when an entitlement later ends.
create or replace function public.issue_learn_certificate(p_course text, p_name text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_done timestamptz;
  v_title text;
  cert public.learn_certificates%rowtype;
begin
  if uid is null or not coalesce(public.learn_member(), false) then
    raise exception 'issue_learn_certificate: signed-in accounts only' using errcode = '42501';
  end if;
  select c.completed_at, k.title into v_done, v_title
    from public.learn_completions c join public.learn_courses k on k.id = c.course_id
   where c.user_id = uid and c.course_id = p_course;
  if v_done is null then
    raise exception 'issue_learn_certificate: pass every quiz of the class first' using errcode = '22023';
  end if;
  if char_length(v_name) not between 2 and 80 or v_name ~ '[<>[:cntrl:]]' then
    raise exception 'issue_learn_certificate: type the name to print, 2 to 80 characters' using errcode = '22023';
  end if;
  insert into public.learn_certificates (user_id, course_id, name, course_title, completed_on)
  values (uid, p_course, v_name, v_title, (v_done at time zone 'America/New_York')::date)
  on conflict (user_id, course_id) do update set name = excluded.name
  returning * into cert;
  return jsonb_build_object('id', cert.id, 'course_id', cert.course_id, 'name', cert.name,
                            'course_title', cert.course_title, 'completed_on', cert.completed_on);
end $$;

-- ------------------------------------------------------------------------------------------------ 12. promo codes
create table if not exists public.learn_promo_codes (
  code            text primary key check (code ~ '^[A-Z0-9-]{4,40}$'),
  product_id      text not null references public.learn_products(id),
  days            integer check (days is null or days between 1 and 3660),   -- NULL = no expiry
  max_redemptions integer check (max_redemptions is null or max_redemptions >= 1),
  redeemed        integer not null default 0,
  starts_at       timestamptz,
  ends_at         timestamptz,
  active          boolean not null default false,
  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now()
);
create table if not exists public.learn_promo_redemptions (
  code           text not null references public.learn_promo_codes(code),
  user_id        uuid not null references auth.users(id) on delete cascade,
  entitlement_id bigint,
  redeemed_at    timestamptz not null default now(),
  primary key (code, user_id)
);
alter table public.learn_promo_codes       enable row level security;
alter table public.learn_promo_redemptions enable row level security;
revoke all on public.learn_promo_codes, public.learn_promo_redemptions from public, anon, authenticated;
grant select on public.learn_promo_codes, public.learn_promo_redemptions to authenticated;
drop policy if exists "learn_promo_codes: admin read" on public.learn_promo_codes;
create policy "learn_promo_codes: admin read" on public.learn_promo_codes
  for select to authenticated using ((select public.is_admin()));
drop policy if exists "learn_promo_redemptions: own or admin" on public.learn_promo_redemptions;
create policy "learn_promo_redemptions: own or admin" on public.learn_promo_redemptions
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.learn_redeem_promo(p_code text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  k text := upper(btrim(coalesce(p_code, '')));
  pc public.learn_promo_codes%rowtype;
  v_id bigint;
begin
  if uid is null or not public.learn_member() then
    raise exception 'learn_redeem_promo: signed-in accounts only' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 91));
  if (select count(*) from public.learn_audit_log a
       where a.user_id = uid and a.action = 'promo_failed' and a.at > now() - interval '1 day') >= 10 then
    raise exception 'learn_redeem_promo: too many tries today' using errcode = '54000';
  end if;
  select * into pc from public.learn_promo_codes where code = k for update;
  if not found or not pc.active or (pc.starts_at is not null and pc.starts_at > now())
     or (pc.ends_at is not null and pc.ends_at <= now())
     or (pc.max_redemptions is not null and pc.redeemed >= pc.max_redemptions) then
    insert into public.learn_audit_log (actor, action, user_id) values (uid, 'promo_failed', uid);
    return jsonb_build_object('ok', false);   -- same answer for unknown, inactive and used-up codes
  end if;
  if exists (select 1 from public.learn_promo_redemptions where code = k and user_id = uid) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  insert into public.learn_entitlements (user_id, product_id, source, expires_at, note, external_ref)
  values (uid, pc.product_id, 'promo', case when pc.days is null then null else now() + make_interval(days => pc.days) end,
          'Promo code', 'promo:' || k)
  on conflict do nothing
  returning id into v_id;
  insert into public.learn_promo_redemptions (code, user_id, entitlement_id) values (k, uid, v_id);
  update public.learn_promo_codes set redeemed = redeemed + 1 where code = k;
  return jsonb_build_object('ok', true, 'product_id', pc.product_id);
end $$;
revoke all on function public.learn_redeem_promo(text) from public, anon;
grant execute on function public.learn_redeem_promo(text) to authenticated;
-- No code is created here. An administrator creates codes (inactive by default) in a later, approved step.
-- Note: a failed try writes one audit row; that is the only write a non-matching code causes.

-- ------------------------------------------------------------------------------------------------ 13. provider hooks
-- For a future payment provider's webhook (an edge function holding the service role). NOT callable by any client.
-- No provider is chosen, no webhook exists, nothing calls these today.
create or replace function public.service_learn_entitle(p_user uuid, p_product text, p_source text,
                                                        p_external_ref text, p_starts_at timestamptz,
                                                        p_expires_at timestamptz) returns bigint
  language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if p_source not in ('purchase', 'subscription') then
    raise exception 'service_learn_entitle: source is purchase or subscription' using errcode = '22023';
  end if;
  if p_external_ref is null or btrim(p_external_ref) = '' then
    raise exception 'service_learn_entitle: external_ref is required (idempotency)' using errcode = '22023';
  end if;
  insert into public.learn_entitlements (user_id, product_id, source, starts_at, expires_at, note, external_ref)
  values (p_user, p_product, p_source, coalesce(p_starts_at, now()), p_expires_at, 'Payment provider', p_external_ref)
  on conflict (user_id, source, external_ref) where external_ref is not null
  do update set expires_at = excluded.expires_at, revoked_at = null, revoked_by = null, revoke_reason = null,
                updated_at = now()
  returning id into v_id;     -- a renewal extends the same row
  return v_id;
end $$;

create or replace function public.service_learn_end(p_user uuid, p_source text, p_external_ref text, p_reason text)
returns boolean
  language plpgsql security definer set search_path = public as $$
begin
  update public.learn_entitlements
     set revoked_at = now(), revoke_reason = left(coalesce(p_reason, 'provider'), 500), updated_at = now()
   where user_id = p_user and source = p_source and external_ref = p_external_ref and revoked_at is null;
  return found;
end $$;
revoke all on function public.service_learn_entitle(uuid, text, text, text, timestamptz, timestamptz),
  public.service_learn_end(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_learn_entitle(uuid, text, text, text, timestamptz, timestamptz),
  public.service_learn_end(uuid, text, text, text) to service_role;

-- Internal trigger / helper functions are not for clients.
revoke all on function public.learn_grants_mirror(), public.learn_entitlements_audit(), public.learn_requests_audit(),
  public.learn_path_items_check() from public, anon, authenticated;

commit;

-- =====================================================================================================================
-- VERIFICATION (run after applying; SELECT only)
-- =====================================================================================================================
-- select access_tier, count(*) from learn_courses group by 1;                       -- free 6, premium 13
-- select count(*) from learn_content where free_preview;                           -- 20
-- select product_id, source, expires_at, revoked_at from learn_entitlements;       -- the 1 migrated ALL grant: education-all / admin / null / null
-- select count(*) from learn_grants;                                               -- unchanged (1)
-- select policyname from pg_policies where tablename like 'learn%' and policyname like '%approved only'; -- 0 rows
-- select policyname from pg_policies where schemaname = 'storage' and policyname like 'learn-videos%';
-- select public, file_size_limit from storage.buckets where id = 'learn-videos';  -- false, unchanged
-- As a test account with no entitlement (staging only): learn_content returns only free-course and preview rows;
-- learn_quiz('quiz-money') raises 42501; createSignedUrl on a premium path fails; on a preview path succeeds.

-- =====================================================================================================================
-- ROLLBACK (commented out; restores today's access rules exactly; keeps every new table and row, deletes nothing)
-- =====================================================================================================================
-- begin;
-- drop trigger if exists learn_grants_mirror on public.learn_grants;
-- drop trigger if exists learn_requests_audit on public.learn_access_requests;
-- drop trigger if exists learn_path_items_check on public.learn_path_items;
-- create or replace function public.learn_can_read(p_course text) returns boolean
--   language sql stable security definer set search_path to 'public' as $$
--   select auth.uid() is not null and public.is_approved()
--      and (public.is_admin() or exists (select 1 from public.learn_grants g
--                                        where g.user_id = auth.uid() and g.course_id in (p_course, 'ALL')))
-- $$;
-- revoke execute on function public.learn_can_read(text) from authenticated;
-- drop policy if exists "learn_content: readable" on public.learn_content;
-- create policy "learn_content: admin or granted" on public.learn_content for select to authenticated
--   using ((select is_admin()) or exists (select 1 from learn_grants g
--          where g.user_id = (select auth.uid()) and g.course_id = any (array[learn_content.course_id, 'ALL'])));
-- drop policy if exists "learn_videos: readable" on public.learn_videos;
-- create policy "learn_videos: admin or granted" on public.learn_videos for select to authenticated
--   using ((select is_admin()) or exists (select 1 from learn_grants g
--          where g.user_id = (select auth.uid()) and g.course_id = any (array[learn_videos.course_id, 'ALL'])));
-- drop policy if exists "learn_quizzes: readable" on public.learn_quizzes;
-- create policy "learn_quizzes: admin or granted" on public.learn_quizzes for select to authenticated
--   using ((select is_admin()) or exists (select 1 from learn_grants g
--          where g.user_id = (select auth.uid()) and g.course_id = any (array[learn_quizzes.course_id, 'ALL'])));
-- do $$ declare t text; begin
--   foreach t in array array['learn_courses','learn_content','learn_videos','learn_quizzes','learn_grants',
--                            'learn_access_requests','learn_quiz_attempts','learn_completions','learn_certificates'] loop
--     execute format('drop policy if exists %I on public.%I', t || ': member only', t);
--     execute format('drop policy if exists %I on public.%I', t || ': approved only', t);
--     execute format('create policy %I on public.%I as restrictive for select to authenticated using ((select is_approved()))',
--                    t || ': approved only', t);
--   end loop; end $$;
-- drop policy if exists "learn-videos: readable" on storage.objects;
-- create policy "learn-videos: admin or granted read" on storage.objects for select to authenticated
--   using (bucket_id = 'learn-videos' and ((select is_admin()) or exists (select 1 from learn_grants g
--          where g.user_id = (select auth.uid())
--            and g.course_id = any (array[(storage.foldername(objects.name))[1], 'ALL']))));
-- drop policy if exists "learn-videos: member only" on storage.objects;
-- create policy "learn-videos: approved only" on storage.objects as restrictive for select to authenticated
--   using (bucket_id is distinct from 'learn-videos' or (select is_approved()));
-- -- request_learn_access and issue_learn_certificate: re-create the 068 / 064 definitions from scripts/migrations
-- -- (identical except they call is_approved() where this draft calls learn_member()).
-- revoke execute on function public.admin_learn_decide_v2(bigint, text, timestamptz, text),
--   public.admin_learn_entitle(uuid, text, timestamptz, text), public.admin_learn_revoke_entitlement(bigint, text),
--   public.learn_redeem_promo(text), public.learn_mark_done(text, boolean), public.learn_course_outline(text)
--   from authenticated;
-- commit;
-- New tables (learn_products, learn_product_courses, learn_entitlements, learn_progress, learn_path_items,
-- learn_audit_log, learn_admin_queue, learn_promo_codes, learn_promo_redemptions, learn_seed_marks) and the added
-- columns stay in place with RLS on: they are inert once the functions and policies above are restored.
