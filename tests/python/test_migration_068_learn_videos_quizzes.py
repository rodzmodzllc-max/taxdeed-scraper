"""Migration 068 (2026-12-16, owner): class videos in a private bucket, quizzes graded on the server, the certificate.

Static layer: the file's shape (RLS rules of CLAUDE.md, revoke first, the answer key out of every client's reach, every
function checks its caller). Live layer (tests/python/scratch_pg.py): 064, 065 and 068 applied verbatim to a throwaway
PostgreSQL with stand-ins for Supabase's auth and storage schemas, then used as anon, a customer, a granted customer, an
unapproved account and an administrator. FIXTURE lessons and questions only; the real ones are private."""
from __future__ import annotations

import json
import os
import re
import subprocess
import uuid
from pathlib import Path

import pytest

import scratch_pg
from test_migration_064_learn_course_access import ADMIN, B, C_ID, FIXTURE, LEARN, LESSONS, PENDING, SEED, code
from test_migration_064_learn_course_access import SQL as SQL_064

ROOT = Path(__file__).resolve().parents[2]
SQL = (ROOT / "scripts" / "migrations" / "068_learn_videos_quizzes_certificates.sql").read_text(encoding="utf-8")
S = code(SQL)
CLIENT = ("learn_videos", "learn_quizzes", "learn_quiz_attempts", "learn_completions", "learn_certificates")
READER = ("learn_quiz(text)", "submit_learn_quiz(text, jsonb)", "issue_learn_certificate(text, text)")
ADMIN_F = ("admin_learn_video_set(text, text, text, text)", "admin_learn_import(jsonb)")


def test_the_bucket_is_private_and_limited():
    assert "values ('learn-videos', 'learn-videos', false, 52428800, array['video/mp4', 'text/vtt'])" in S
    assert "set public = false" in S
    read = S[S.index('create policy "learn-videos: admin or granted read"'):S.index('drop policy if exists "learn-videos: approved only"')]
    assert "for select to authenticated" in read and "(select public.is_admin())" in read
    assert "g.user_id = (select auth.uid()) and g.course_id in ((storage.foldername(storage.objects.name))[1], 'all')" in read
    assert "as restrictive for select to authenticated using (bucket_id is distinct from 'learn-videos' or (select public.is_approved()))" in S
    for verb in ("insert", "update", "delete"):
        assert re.search(rf"on storage\.objects as permissive for {verb} to authenticated \w+( check)? \(bucket_id = 'learn-videos' and \(select public\.is_admin\(\)\)\)", S), verb


def test_tables_revoke_first_and_have_both_policies():
    revoke, grant = S.index("revoke all on table public.learn_videos"), S.index("grant select on table public.learn_videos")
    assert revoke < grant and "to anon" not in S
    for t in CLIENT:
        assert f"alter table public.{t} enable row level security" in S, t
        assert re.search(rf'on public\.{t} as permissive for select to authenticated', S), t
        assert re.search(rf'on public\.{t} as restrictive for select to authenticated using \(\(select public\.is_approved\(\)\)\)', S), t
        assert not re.search(rf"on public\.{t} as \w+ for (insert|update|delete|all)", S), t


def test_the_answer_key_is_out_of_every_clients_reach():
    assert "alter table public.learn_quiz_questions enable row level security" in S
    assert "on public.learn_quiz_questions as" not in S, "no policy at all"
    granted = S[S.index("grant select on table public.learn_videos"):].split(";")[0]
    assert "learn_quiz_questions" not in granted
    body = S[S.index("function public.learn_quiz("):]
    body = body[:body.index("$$;")]
    assert "'correct'" not in body and "'why'" not in body
    grade = S[S.index("function public.submit_learn_quiz("):]
    assert "case when v_passed then jsonb_build_object('correct'" in grade[:grade.index("$$;")]


def test_functions_check_the_caller_and_are_not_public():
    for f in READER + ADMIN_F:
        assert f"revoke all on function public.{f} from public, anon;" in S and f"grant execute on function public.{f} to authenticated;" in S, f
        name = f.split("(")[0]
        body = S[S.index(f"create or replace function public.{name}("):]
        body = body[:body.index("$$;")]
        assert "security definer" in body and "set search_path = public" in body, name
        if f in ADMIN_F:
            assert body[body.index("begin"):].startswith("begin if not coalesce(public.is_admin(), false) then"), name
    assert "revoke all on function public.learn_can_read(text) from public, anon, authenticated" in S


def test_no_price_no_unlock_and_no_licence_claim():
    assert "insert into public.learn_grants" not in S and "price" not in S.replace("prices or sells", "")
    text = {p["id"]: p["text"] for p in LEARN["paid"]}["quizzes-certificate"]
    assert text in SQL and text in SEED and "not a licence" in text
    js = (ROOT / "public" / "learn.js").read_text(encoding="utf-8")
    assert "Completion of an educational course, not a licence." in js


def test_the_app_never_grades_or_reads_the_key():
    app = (ROOT / "public" / "app.js").read_text(encoding="utf-8") + (ROOT / "public" / "learn.js").read_text(encoding="utf-8")
    assert "learn_quiz_questions" not in app
    for hook in ('sb.rpc("learn_quiz"', 'sb.rpc("submit_learn_quiz"', 'sb.rpc("issue_learn_certificate"', "createSignedUrl(v.video_path, LEARN_VIDEO_SECONDS)"):
        assert hook in app, hook
    assert "getPublicUrl(v." not in app
    headers = (ROOT / "public" / "_headers").read_text(encoding="utf-8")
    assert "media-src 'self' blob: https://cqnnnvpbocafuvpzfbzu.supabase.co;" in headers


@pytest.mark.skipif(not os.environ.get("LEARN_PRIVATE_CONTENT"), reason="the private class content is not in this repository")
def test_private_content_file():
    d = json.loads((Path(os.environ["LEARN_PRIVATE_CONTENT"]) / "learn-content-import.json").read_text(encoding="utf-8"))
    private = json.loads((ROOT / "tests/python/fixtures/learn_private_hashes.json").read_text(encoding="utf-8"))
    ids = {x["id"]: x["course_id"] for x in d["lessons"]} | dict(private["lessons_065"])
    assert {p["id"] for p in LEARN["paid"]} == set(ids.values()), "every class has lessons"
    for x in d["lessons"]:
        src = x["body"].get("sources") or []
        assert src or x["course_id"] == "quizzes-certificate", (x["id"], "only the class about our own quizzes has no official page")
        assert all(s["url"].startswith("https://") and re.fullmatch(r"\d{4}-\d\d-\d\d", s["checked"]) for s in src), x["id"]
        for k in ("title", "body", "steps"):
            assert x["body_es"][k] and x["body_es"][k] != x["body"][k], (x["id"], k)
        low = json.dumps(x["body"]).lower()
        for phrase in ("good deal", "great deal", "you will earn", "should invest", "safe investment", "risk-free"):
            assert phrase not in low, (x["id"], phrase)
    for z in d["quizzes"]:
        assert 3 <= len(z["questions"]) <= 8 and z["title_es"], z["id"]
        for q in z["questions"]:
            assert ids[q["lesson_id"]] == z["course_id"], (z["id"], q["n"])
            assert len(q["options"]) == len(q["options_es"]) == len(set(q["options"])) and 0 <= q["correct"] < len(q["options"]), (z["id"], q["n"])


# ==================== LIVE ====================

STORAGE = """
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, unique (bucket_id, name));
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema storage to anon, authenticated;
grant all on storage.objects, storage.buckets to anon, authenticated;
insert into storage.buckets values ('avatars', 'avatars', true, null, null);
create policy "avatars read" on storage.objects for select to authenticated using (bucket_id = 'avatars');
insert into storage.objects (bucket_id, name) values ('avatars', 'x/a.webp');
"""
CONTENT = {"lessons": [{"id": "fixture-import", "course_id": "money", "sort": 3, "body": {"title": "T"}, "body_es": {"title": "Te"}}],
           "quizzes": [{"id": f"quiz-{k}", "course_id": "money", "sort": i, "title": k, "title_es": k, "pass_mark": 70, "questions": [
               {"n": n, "lesson_id": "fixture-money-one", "question": f"Q{n}", "question_es": f"P{n}", "options": ["a", "b", "c"],
                "options_es": ["x", "y", "z"], "correct": n % 3, "why": "SECRET-WHY", "why_es": "SECRETO"} for n in (1, 2, 3)]} for i, k in enumerate(("one", "two"))]}


@pytest.fixture(scope="module")
def db():
    prefix = scratch_pg.prefix()
    if prefix is None:
        pytest.skip("no local PostgreSQL reachable - live layer skipped (static layer still ran)")
    name = f"tdw_mig068_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (FIXTURE, STORAGE, SQL_064, SEED, LESSONS, SQL, SQL):
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True, encoding="utf-8")
            assert r.returncode == 0, r.stderr

        def run(sql: str, uid: str | None = None) -> str:
            pre = "" if uid is None else f"set role authenticated; set request.jwt.claims = '{{\"sub\":\"{uid}\"}}';\n"
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=pre + sql, capture_output=True, text=True, encoding="utf-8")
            return ((r.stdout or "") + (r.stderr or "")).strip()
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def submit(db, quiz, answers, uid):
    out = db(f"select public.submit_learn_quiz('{quiz}', '{json.dumps(answers)}');", uid=uid)
    return json.loads(out) if out.startswith("{") else out


def test_l01_import_is_for_administrators(db):
    call = f"select public.admin_learn_import($j${json.dumps(CONTENT)}$j$::jsonb);"
    assert "administrators only" in db(call, uid=B)
    assert "permission denied" in db("set role anon; " + call)
    assert json.loads(db(call, uid=ADMIN)) == {"lessons": 1, "quizzes": 2, "questions": 6}
    assert json.loads(db(call, uid=ADMIN)) == {"lessons": 1, "quizzes": 2, "questions": 6}, "running it again changes nothing"
    assert db("select count(*) from public.learn_quiz_questions;") == "6"


def test_l02_videos_follow_the_lessons_rule(db):
    files = ["money/fixture-money-one.mp4", "money/fixture-money-one.en.vtt", "myths/fixture-myth.mp4"]
    for f in files:
        assert "row-level security" in db(f"insert into storage.objects (bucket_id, name) values ('learn-videos', '{f}');", uid=B)
        assert db(f"insert into storage.objects (bucket_id, name) values ('learn-videos', '{f}');", uid=ADMIN) == ""
    seen = "select count(*) from storage.objects where bucket_id = 'learn-videos';"
    assert db(seen, uid=ADMIN) == "3" and db(seen, uid=B) == "0" and db("set role anon; " + seen) == "0"
    good = "select public.admin_learn_video_set('fixture-money-one', 'en', 'money/fixture-money-one.mp4', 'money/fixture-money-one.en.vtt');"
    assert "administrators only" in db(good, uid=B)
    assert db(good, uid=ADMIN) == "money"
    assert "do not match" in db("select public.admin_learn_video_set('fixture-money-one', 'en', 'myths/fixture-myth.mp4');", uid=ADMIN)
    assert "upload the file first" in db("select public.admin_learn_video_set('fixture-money-two', 'en', 'money/fixture-money-two.mp4');", uid=ADMIN)
    assert db("select count(*) from public.learn_videos;", uid=B) == "0"
    db(f"select public.admin_learn_grant('{B}', 'money'); select public.admin_learn_grant('{PENDING}', 'ALL');", uid=ADMIN)
    assert db(seen, uid=B) == "2", "only the granted class"
    assert db("select count(*) from public.learn_videos;", uid=B) == "1"
    assert db(seen, uid=PENDING) == "0", "not approved"
    assert db("select count(*) from storage.objects where bucket_id = 'avatars';", uid=PENDING) == "1", "other buckets are untouched"
    db("delete from storage.objects where bucket_id = 'learn-videos';", uid=B)
    assert db(seen, uid=ADMIN) == "3"


def test_l03_the_key_never_leaves_before_a_pass(db):
    assert "permission denied" in db("select * from public.learn_quiz_questions;", uid=B)
    assert "permission denied" in db("select public.learn_can_read('money');", uid=B)
    out = db("select public.learn_quiz('quiz-one');", uid=B)
    quiz = json.loads(out)
    assert [set(q) for q in quiz["questions"]] == [{"n", "question", "question_es", "options", "options_es"}] * 3 and "SECRET" not in out
    for who in (C_ID, PENDING):
        assert "locked" in db("select public.learn_quiz('quiz-one');", uid=who)
        assert "locked" in submit(db, "quiz-one", {"1": 1, "2": 2, "3": 0}, who)
    assert "locked" in db("select public.learn_quiz('no-such-quiz');", uid=B)
    assert "permission denied" in db("set role anon; select public.learn_quiz('quiz-one');")


def test_l04_grading_attempts_and_completion(db):
    assert "answer every question" in submit(db, "quiz-one", {"1": 1}, B)
    assert "answer every question" in submit(db, "quiz-one", {"1": 1, "2": 2, "3": "drop"}, B)
    bad = submit(db, "quiz-one", {"1": 1, "2": 0, "3": 1}, B)
    assert (bad["score"], bad["total"], bad["passed"], bad["class_complete"]) == (1, 3, False, False)
    assert [r["right"] for r in bad["results"]] == [True, False, False] and not any("correct" in r or "why" in r for r in bad["results"])
    good = submit(db, "quiz-one", {"1": 1, "2": 2, "3": 0}, B)
    assert good["passed"] and good["score"] == 3 and not good["class_complete"] and good["results"][0]["correct"] == 1 and good["results"][0]["why"] == "SECRET-WHY"
    assert "pass every quiz" in db("select public.issue_learn_certificate('money', 'Ana Fixture');", uid=B)
    assert submit(db, "quiz-two", {"1": 1, "2": 2, "3": 0}, B)["class_complete"] is True
    assert db("select count(*) from public.learn_completions;", uid=B) == "1"
    assert db("select count(*) from public.learn_quiz_attempts;", uid=B) == "3"
    assert db("select count(*) from public.learn_quiz_attempts;", uid=C_ID) == "0"


def test_l05_nobody_writes_results_by_hand(db):
    for sql in (f"insert into public.learn_quiz_attempts (user_id, quiz_id, score, total, passed) values ('{C_ID}', 'quiz-one', 3, 3, true);",
                f"insert into public.learn_completions (user_id, course_id) values ('{C_ID}', 'money');",
                f"insert into public.learn_certificates (user_id, course_id, name, course_title, completed_on) values ('{C_ID}', 'money', 'X Y', 'Money', current_date);",
                "update public.learn_quizzes set pass_mark = 1;"):
        assert "permission denied" in db(sql, uid=C_ID), sql


def test_l06_certificate(db):
    assert "2 to 80 characters" in db("select public.issue_learn_certificate('money', ' x ');", uid=B)
    assert "2 to 80 characters" in db("select public.issue_learn_certificate('money', '<b>Ana</b>');", uid=B)
    one = json.loads(db("select public.issue_learn_certificate('money', '  Ana   Fixture ');", uid=B))
    assert one["name"] == "Ana Fixture" and one["course_title"] == "Money" and re.fullmatch(r"\d{4}-\d\d-\d\d", one["completed_on"])
    two = json.loads(db("select public.issue_learn_certificate('money', 'Ana F. Fixture');", uid=B))
    assert two["id"] == one["id"] and two["completed_on"] == one["completed_on"] and two["name"] == "Ana F. Fixture"
    assert db("select count(*) from public.learn_certificates;", uid=B) == "1"
    assert db("select count(*) from public.learn_certificates;", uid=C_ID) == "0"


def test_l07_twenty_tries_a_day(db):
    db(f"insert into public.learn_quiz_attempts (user_id, quiz_id, score, total, passed) select '{B}', 'quiz-one', 0, 3, false from generate_series(1, 20);")
    assert "too many tries" in submit(db, "quiz-one", {"1": 1, "2": 2, "3": 0}, B)


def test_l08_revoking_closes_the_class_again(db):
    db(f"select public.admin_learn_revoke('{B}', 'money');", uid=ADMIN)
    assert db("select count(*) from storage.objects where bucket_id = 'learn-videos';", uid=B) == "0"
    assert db("select count(*) from public.learn_videos;", uid=B) == "0"
    assert "locked" in db("select public.learn_quiz('quiz-two');", uid=B)


def test_l09_deleting_the_account_removes_its_results(db):
    db(f"delete from auth.users where id = '{B}';")
    for t in ("learn_quiz_attempts", "learn_completions", "learn_certificates"):
        assert db(f"select count(*) from public.{t} where user_id = '{B}';") == "0", t
