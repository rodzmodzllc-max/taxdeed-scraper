-- 068 (2026-12-16, owner): the paid Learn classes get their videos, quizzes and a certificate of completion.
--
-- NOT APPLIED until an administrator runs it. (067 was never applied and is not in main; its number is skipped.)
-- Nothing here unlocks, prices or sells a class: access stays the 064 rule - an administrator, or an approved
-- account an administrator has granted that class or 'ALL'.
--
--   storage bucket learn-videos   PRIVATE. <class id>/<lesson id>.mp4 | .es.mp4 | .en.vtt | .es.vtt, 50 MB a file,
--                                 video/mp4 and text/vtt only. Read by the 064 rule (the app asks for a short-lived
--                                 signed address); written by administrators from the admin area - no service key.
--   learn_videos                  which lesson has a video, per language. Written by admin_learn_video_set(), which
--                                 refuses a path that is not in the bucket.
--   learn_quizzes                 a class's quizzes (title and pass mark). Readable by the 064 rule.
--   learn_quiz_questions          the questions WITH the answer key. No client may read it at all: learn_quiz()
--                                 returns the questions without the key and submit_learn_quiz() grades on the server.
--   learn_quiz_attempts           own rows: score only, never the answers.
--   learn_completions             own rows: every quiz of the class passed, and when.
--   learn_certificates            own rows: the name the person typed, the class and the date. A record that an
--                                 educational course was completed; not a licence.
--   admin_learn_import(jsonb)     administrators load lessons and quizzes from a file. The class text and the answer
--                                 key are private: they are never in this (public) repository.
--
-- RLS (CLAUDE.md, 2026-08-24 lesson): every client-readable table has a PERMISSIVE select policy with the RESTRICTIVE
-- is_approved() on top, helpers as InitPlans, and grants revoked before they are given back. No client INSERT / UPDATE /
-- DELETE policy on any table: writes go through SECURITY DEFINER functions that check the caller first.
--
-- Rollback: drop the functions, tables and the six "learn-videos: ..." policies on storage.objects below; empty and
-- remove the bucket in the dashboard.

begin;

-- 1. the private bucket ----------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('learn-videos', 'learn-videos', false, 52428800, array['video/mp4', 'text/vtt'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "learn-videos: admin or granted read" on storage.objects;
create policy "learn-videos: admin or granted read"
  on storage.objects as permissive for select to authenticated
  using (bucket_id = 'learn-videos' and (
    (select public.is_admin())
    or exists (select 1 from public.learn_grants g
               where g.user_id = (select auth.uid()) and g.course_id in ((storage.foldername(storage.objects.name))[1], 'ALL'))));
-- Narrows this bucket only; every other bucket passes untouched.
drop policy if exists "learn-videos: approved only" on storage.objects;
create policy "learn-videos: approved only"
  on storage.objects as restrictive for select to authenticated
  using (bucket_id is distinct from 'learn-videos' or (select public.is_approved()));

drop policy if exists "learn-videos: admin insert" on storage.objects;
create policy "learn-videos: admin insert"
  on storage.objects as permissive for insert to authenticated
  with check (bucket_id = 'learn-videos' and (select public.is_admin()));
drop policy if exists "learn-videos: admin update" on storage.objects;
create policy "learn-videos: admin update"
  on storage.objects as permissive for update to authenticated
  using (bucket_id = 'learn-videos' and (select public.is_admin()))
  with check (bucket_id = 'learn-videos' and (select public.is_admin()));
drop policy if exists "learn-videos: admin remove" on storage.objects;
create policy "learn-videos: admin remove"
  on storage.objects as permissive for delete to authenticated
  using (bucket_id = 'learn-videos' and (select public.is_admin()));

-- 2. tables ----------------------------------------------------------------
create table if not exists public.learn_videos (
  lesson_id     text not null references public.learn_content(id) on delete cascade,
  lang          text not null check (lang in ('en', 'es')),
  course_id     text not null references public.learn_courses(id) on delete cascade,
  video_path    text not null check (video_path ~ '^[a-z0-9-]+/[a-z0-9-]+(\.es)?\.mp4$'),
  captions_path text check (captions_path is null or captions_path ~ '^[a-z0-9-]+/[a-z0-9-]+\.(en|es)\.vtt$'),
  updated_at    timestamptz not null default now(),
  primary key (lesson_id, lang)
);
create index if not exists learn_videos_course_idx on public.learn_videos (course_id);

create table if not exists public.learn_quizzes (
  id         text primary key check (id ~ '^[a-z][a-z0-9-]{1,63}$'),
  course_id  text not null references public.learn_courses(id) on delete cascade,
  sort       integer not null default 0,
  title      text not null check (char_length(title) between 1 and 200),
  title_es   text check (title_es is null or char_length(title_es) between 1 and 200),
  pass_mark  integer not null default 70 check (pass_mark between 1 and 100)
);
create index if not exists learn_quizzes_course_idx on public.learn_quizzes (course_id, sort);

create table if not exists public.learn_quiz_questions (
  quiz_id     text not null references public.learn_quizzes(id) on delete cascade,
  n           integer not null check (n between 1 and 20),
  lesson_id   text references public.learn_content(id) on delete set null,
  question    text not null check (char_length(question) between 1 and 500),
  question_es text not null check (char_length(question_es) between 1 and 500),
  options     jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 6),
  options_es  jsonb not null check (jsonb_typeof(options_es) = 'array' and jsonb_array_length(options_es) = jsonb_array_length(options)),
  correct     integer not null check (correct >= 0 and correct < jsonb_array_length(options)),
  why         text not null default '',
  why_es      text not null default '',
  primary key (quiz_id, n)
);

create table if not exists public.learn_quiz_attempts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  quiz_id    text not null references public.learn_quizzes(id) on delete cascade,
  score      integer not null check (score >= 0),
  total      integer not null check (total >= 1 and total >= score),
  passed     boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists learn_quiz_attempts_user_idx on public.learn_quiz_attempts (user_id, quiz_id, created_at);

create table if not exists public.learn_completions (
  user_id      uuid not null references auth.users(id) on delete cascade,
  course_id    text not null references public.learn_courses(id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (user_id, course_id)
);

create table if not exists public.learn_certificates (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  course_id    text not null references public.learn_courses(id) on delete cascade,
  name         text not null check (char_length(name) between 2 and 80),
  course_title text not null,
  completed_on date not null,
  created_at   timestamptz not null default now(),
  unique (user_id, course_id)
);

alter table public.learn_videos enable row level security;
alter table public.learn_quizzes enable row level security;
alter table public.learn_quiz_questions enable row level security;
alter table public.learn_quiz_attempts enable row level security;
alter table public.learn_completions enable row level security;
alter table public.learn_certificates enable row level security;

revoke all on table public.learn_videos, public.learn_quizzes, public.learn_quiz_questions, public.learn_quiz_attempts, public.learn_completions, public.learn_certificates from anon, authenticated;
grant select on table public.learn_videos, public.learn_quizzes, public.learn_quiz_attempts, public.learn_completions, public.learn_certificates to authenticated;
grant all on table public.learn_videos, public.learn_quizzes, public.learn_quiz_questions, public.learn_quiz_attempts, public.learn_completions, public.learn_certificates to service_role;
comment on table public.learn_quiz_questions is
  '068: holds the answer key. No grant and no policy for clients, on purpose: read through learn_quiz(), graded by submit_learn_quiz().';

drop policy if exists "learn_videos: admin or granted" on public.learn_videos;
create policy "learn_videos: admin or granted" on public.learn_videos
  as permissive for select to authenticated using (
    (select public.is_admin())
    or exists (select 1 from public.learn_grants g
               where g.user_id = (select auth.uid()) and g.course_id in (learn_videos.course_id, 'ALL')));
drop policy if exists "learn_videos: approved only" on public.learn_videos;
create policy "learn_videos: approved only" on public.learn_videos
  as restrictive for select to authenticated using ((select public.is_approved()));

drop policy if exists "learn_quizzes: admin or granted" on public.learn_quizzes;
create policy "learn_quizzes: admin or granted" on public.learn_quizzes
  as permissive for select to authenticated using (
    (select public.is_admin())
    or exists (select 1 from public.learn_grants g
               where g.user_id = (select auth.uid()) and g.course_id in (learn_quizzes.course_id, 'ALL')));
drop policy if exists "learn_quizzes: approved only" on public.learn_quizzes;
create policy "learn_quizzes: approved only" on public.learn_quizzes
  as restrictive for select to authenticated using ((select public.is_approved()));

drop policy if exists "learn_quiz_attempts: own" on public.learn_quiz_attempts;
create policy "learn_quiz_attempts: own" on public.learn_quiz_attempts
  as permissive for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "learn_quiz_attempts: approved only" on public.learn_quiz_attempts;
create policy "learn_quiz_attempts: approved only" on public.learn_quiz_attempts
  as restrictive for select to authenticated using ((select public.is_approved()));

drop policy if exists "learn_completions: own" on public.learn_completions;
create policy "learn_completions: own" on public.learn_completions
  as permissive for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "learn_completions: approved only" on public.learn_completions;
create policy "learn_completions: approved only" on public.learn_completions
  as restrictive for select to authenticated using ((select public.is_approved()));

drop policy if exists "learn_certificates: own" on public.learn_certificates;
create policy "learn_certificates: own" on public.learn_certificates
  as permissive for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "learn_certificates: approved only" on public.learn_certificates;
create policy "learn_certificates: approved only" on public.learn_certificates
  as restrictive for select to authenticated using ((select public.is_approved()));

-- 3. the reader's functions -------------------------------------------------
-- The 064 rule in one place, for the functions below (they run as owner, so RLS does not apply inside them).
-- No client may call it.
create or replace function public.learn_can_read(p_course text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and public.is_approved()
     and (public.is_admin() or exists (select 1 from public.learn_grants g
                                       where g.user_id = auth.uid() and g.course_id in (p_course, 'ALL')))
$$;
revoke all on function public.learn_can_read(text) from public, anon, authenticated;

-- A quiz's questions, without the answer key and without the explanations.
create or replace function public.learn_quiz(p_quiz text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  q public.learn_quizzes%rowtype;
begin
  select * into q from public.learn_quizzes where id = p_quiz;
  if q.id is null or not coalesce(public.learn_can_read(q.course_id), false) then
    raise exception 'learn_quiz: this class is locked' using errcode = '42501';
  end if;
  return jsonb_build_object('id', q.id, 'course_id', q.course_id, 'title', q.title, 'title_es', q.title_es, 'pass_mark', q.pass_mark,
    'questions', coalesce((select jsonb_agg(jsonb_build_object('n', x.n, 'question', x.question, 'question_es', x.question_es,
                                                              'options', x.options, 'options_es', x.options_es) order by x.n)
                           from public.learn_quiz_questions x where x.quiz_id = q.id), '[]'::jsonb));
end;
$$;
revoke all on function public.learn_quiz(text) from public, anon;
grant execute on function public.learn_quiz(text) to authenticated;

-- Grades one try. p_answers = {"1": 0, "2": 2, ...}: question number -> position of the chosen option.
-- The result says which answers were right and which lesson each question came from; the right option and the
-- explanation are sent only once the quiz is passed. Passing the last open quiz of a class records the completion.
create or replace function public.submit_learn_quiz(p_quiz text, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  q public.learn_quizzes%rowtype;
  v_total integer;
  v_score integer;
  v_passed boolean;
  v_complete boolean;
  v_results jsonb;
begin
  select * into q from public.learn_quizzes where id = p_quiz;
  if q.id is null or not coalesce(public.learn_can_read(q.course_id), false) then
    raise exception 'submit_learn_quiz: this class is locked' using errcode = '42501';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    raise exception 'submit_learn_quiz: answers are missing' using errcode = '22023';
  end if;
  select count(*) into v_total from public.learn_quiz_questions where quiz_id = q.id;
  if v_total = 0 then
    raise exception 'submit_learn_quiz: this quiz has no questions' using errcode = '22023';
  end if;
  if exists (select 1 from public.learn_quiz_questions x where x.quiz_id = q.id
             and coalesce(p_answers ->> x.n::text, '') !~ '^[0-5]$') then
    raise exception 'submit_learn_quiz: answer every question' using errcode = '22023';
  end if;
  -- One try at a time per person, so the daily limit counts right.
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 68));
  if (select count(*) from public.learn_quiz_attempts a
      where a.user_id = uid and a.quiz_id = q.id and a.created_at > now() - interval '1 day') >= 20 then
    raise exception 'submit_learn_quiz: too many tries today' using errcode = '54000';
  end if;
  select count(*) filter (where (p_answers ->> x.n::text)::integer = x.correct) into v_score
    from public.learn_quiz_questions x where x.quiz_id = q.id;
  v_passed := v_score * 100 >= v_total * q.pass_mark;
  insert into public.learn_quiz_attempts (user_id, quiz_id, score, total, passed) values (uid, q.id, v_score, v_total, v_passed);
  select jsonb_agg(jsonb_build_object('n', x.n, 'right', (p_answers ->> x.n::text)::integer = x.correct, 'lesson_id', x.lesson_id)
                   || case when v_passed then jsonb_build_object('correct', x.correct, 'why', x.why, 'why_es', x.why_es) else '{}'::jsonb end
                   order by x.n)
    into v_results from public.learn_quiz_questions x where x.quiz_id = q.id;
  v_complete := v_passed and not exists (
    select 1 from public.learn_quizzes z where z.course_id = q.course_id
      and not exists (select 1 from public.learn_quiz_attempts a where a.user_id = uid and a.quiz_id = z.id and a.passed));
  if v_complete then
    insert into public.learn_completions (user_id, course_id) values (uid, q.course_id) on conflict (user_id, course_id) do nothing;
  end if;
  return jsonb_build_object('quiz_id', q.id, 'score', v_score, 'total', v_total, 'passed', v_passed, 'pass_mark', q.pass_mark,
    'class_complete', exists (select 1 from public.learn_completions c where c.user_id = uid and c.course_id = q.course_id),
    'results', v_results);
end;
$$;
revoke all on function public.submit_learn_quiz(text, jsonb) from public, anon;
grant execute on function public.submit_learn_quiz(text, jsonb) to authenticated;

-- The certificate of a completed class. Asking again only corrects the name; the number and the date stay.
create or replace function public.issue_learn_certificate(p_course text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_done timestamptz;
  v_title text;
  cert public.learn_certificates%rowtype;
begin
  if uid is null or not coalesce(public.is_approved(), false) then
    raise exception 'issue_learn_certificate: signed-in, approved accounts only' using errcode = '42501';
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
  return jsonb_build_object('id', cert.id, 'course_id', cert.course_id, 'name', cert.name, 'course_title', cert.course_title, 'completed_on', cert.completed_on);
end;
$$;
revoke all on function public.issue_learn_certificate(text, text) from public, anon;
grant execute on function public.issue_learn_certificate(text, text) to authenticated;

-- 4. administrators -----------------------------------------------------------
-- Connects an uploaded video to its lesson. Both files must already be in the bucket.
create or replace function public.admin_learn_video_set(p_lesson text, p_lang text, p_video text, p_captions text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  c text;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'admin_learn_video_set: administrators only' using errcode = '42501';
  end if;
  select course_id into c from public.learn_content where id = p_lesson;
  if c is null then
    raise exception 'admin_learn_video_set: no such lesson' using errcode = 'P0002';
  end if;
  if p_lang not in ('en', 'es')
     or p_video is distinct from (c || '/' || p_lesson || case when p_lang = 'es' then '.es' else '' end || '.mp4')
     or (p_captions is not null and p_captions <> c || '/' || p_lesson || '.' || p_lang || '.vtt') then
    raise exception 'admin_learn_video_set: the file names do not match the lesson' using errcode = '22023';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'learn-videos' and o.name = p_video)
     or (p_captions is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'learn-videos' and o.name = p_captions)) then
    raise exception 'admin_learn_video_set: upload the file first' using errcode = 'P0002';
  end if;
  insert into public.learn_videos (lesson_id, lang, course_id, video_path, captions_path)
  values (p_lesson, p_lang, c, p_video, p_captions)
  on conflict (lesson_id, lang) do update set course_id = excluded.course_id, video_path = excluded.video_path,
    captions_path = excluded.captions_path, updated_at = now();
  return c;
end;
$$;
revoke all on function public.admin_learn_video_set(text, text, text, text) from public, anon;
grant execute on function public.admin_learn_video_set(text, text, text, text) to authenticated;

-- Loads lessons and quizzes from the private content file. Adds and updates; never removes a lesson or a quiz.
-- {"lessons": [{id, course_id, sort, body, body_es}], "quizzes": [{id, course_id, sort, title, title_es, pass_mark,
--   "questions": [{n, lesson_id, question, question_es, options, options_es, correct, why, why_es}]}]}
create or replace function public.admin_learn_import(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lessons integer := 0;
  v_quizzes integer := 0;
  v_questions integer := 0;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'admin_learn_import: administrators only' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'admin_learn_import: not a content file' using errcode = '22023';
  end if;
  insert into public.learn_content (id, course_id, sort, body, body_es)
  select x.id, x.course_id, x.sort, x.body, x.body_es
    from jsonb_to_recordset(coalesce(p -> 'lessons', '[]'::jsonb)) as x(id text, course_id text, sort integer, body jsonb, body_es jsonb)
  on conflict (id) do update set course_id = excluded.course_id, sort = excluded.sort, body = excluded.body,
    body_es = excluded.body_es, updated_at = now();
  get diagnostics v_lessons = row_count;
  insert into public.learn_quizzes (id, course_id, sort, title, title_es, pass_mark)
  select x.id, x.course_id, x.sort, x.title, x.title_es, coalesce(x.pass_mark, 70)
    from jsonb_to_recordset(coalesce(p -> 'quizzes', '[]'::jsonb)) as x(id text, course_id text, sort integer, title text, title_es text, pass_mark integer)
  on conflict (id) do update set course_id = excluded.course_id, sort = excluded.sort, title = excluded.title,
    title_es = excluded.title_es, pass_mark = excluded.pass_mark;
  get diagnostics v_quizzes = row_count;
  delete from public.learn_quiz_questions d
   where d.quiz_id in (select z ->> 'id' from jsonb_array_elements(coalesce(p -> 'quizzes', '[]'::jsonb)) z);
  insert into public.learn_quiz_questions (quiz_id, n, lesson_id, question, question_es, options, options_es, correct, why, why_es)
  select z ->> 'id', x.n, x.lesson_id, x.question, x.question_es, x.options, x.options_es, x.correct, coalesce(x.why, ''), coalesce(x.why_es, '')
    from jsonb_array_elements(coalesce(p -> 'quizzes', '[]'::jsonb)) z,
         jsonb_to_recordset(z -> 'questions') as x(n integer, lesson_id text, question text, question_es text, options jsonb,
                                                   options_es jsonb, correct integer, why text, why_es text);
  get diagnostics v_questions = row_count;
  return jsonb_build_object('lessons', v_lessons, 'quizzes', v_quizzes, 'questions', v_questions);
end;
$$;
revoke all on function public.admin_learn_import(jsonb) from public, anon;
grant execute on function public.admin_learn_import(jsonb) to authenticated;

-- 5. the class list says what exists: one quiz for each class, not one after each lesson.
update public.learn_courses
   set summary = 'How the class quizzes work, what to do with a wrong answer, and the dated certificate that you completed a class. It is not a licence.'
 where id = 'quizzes-certificate';

commit;
