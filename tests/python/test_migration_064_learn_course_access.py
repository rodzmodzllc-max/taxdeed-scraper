"""Migrations 064 + 065 (2026-12-14, owner): the paid Learn classes are locked.

064: profiles.is_tester (default false, set by admin_set_tester), learn_courses, learn_content (the locked
lessons), learn_grants, learn_access_requests, and the functions that write them. 065: the seed - the class
catalog and every locked lesson, English and Spanish, moved out of public/learn.json and public/lang-es.js.

Static layer: the files' shape (RLS rules from CLAUDE.md: a PERMISSIVE select policy on every table with the
RESTRICTIVE is_approved() on top, per-user helpers as InitPlans, grants revoked from anon / authenticated before
the explicit ones, every admin function checks is_admin() first) and the seed's content rules (no digits, no
advice, the same shape as a public lesson). Live layer (needs a local PostgreSQL, e.g. TDW_SCRATCH_PG="psql -h
localhost -p 55432 -U postgres"): a minimal auth + profiles fixture, 064 and 065 applied verbatim, then reads and
writes as anon, a customer without a grant, a granted customer, an unapproved account and an administrator.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SQL = (ROOT / "scripts" / "migrations" / "064_learn_course_access.sql").read_text(encoding="utf-8")
SEED = (ROOT / "scripts" / "migrations" / "065_learn_content_seed.sql").read_text(encoding="utf-8")
LEARN = json.loads((ROOT / "public" / "learn.json").read_text(encoding="utf-8"))


def code(sql: str) -> str:
    return re.sub(r"\s+", " ", " ".join(ln.split("--", 1)[0] for ln in sql.splitlines())).lower().strip()


C = code(SQL)
TABLES = ("learn_courses", "learn_content", "learn_grants", "learn_access_requests")
ADMIN_FUNCS = ("admin_learn_grant(uuid, text, text)", "admin_learn_revoke(uuid, text)",
               "admin_learn_decide(bigint, boolean)", "admin_set_tester(uuid, boolean)")


def seed_rows() -> list[tuple[str, str, dict, dict]]:
    """(id, course_id, body, body_es) for every learn_content row in 065."""
    rows = re.findall(r"\('([a-z0-9-]+)', '([a-z0-9-]+)', \d+,\s*\$lj\$(.*?)\$lj\$::jsonb,\s*\$lj\$(.*?)\$lj\$::jsonb\)", SEED, re.S)
    return [(i, c, json.loads(b), json.loads(e)) for i, c, b, e in rows]


def seed_courses() -> list[str]:
    block = SEED[SEED.index("insert into public.learn_courses"):SEED.index("on conflict (id) do update set sort")]
    return re.findall(r"^\s+\('([a-z0-9-]+)', \d+, ", block, re.M)


# ==================== STATIC ====================

def test_is_tester_defaults_false_and_is_never_backfilled():
    assert "add column if not exists is_tester boolean not null default false" in C
    assert "set is_tester = true" not in C and "is_tester = true" not in C
    assert "function public.is_approved()" not in C, "064 never touches is_approved()"


def test_every_table_has_rls_a_permissive_select_and_the_restrictive_approval():
    for t in TABLES:
        assert f"alter table public.{t} enable row level security" in C, t
        assert re.search(rf'create policy "[^"]+" on public\.{t} as permissive for select to authenticated', C), t
        assert re.search(rf'create policy "[^"]+" on public\.{t} as restrictive for select to authenticated using \(\(select public\.is_approved\(\)\)\)', C), t
        assert not re.search(rf"on public\.{t} as \w+ for (insert|update|delete|all)", C), f"{t}: writes go through functions only"


def test_grants_are_revoked_before_the_explicit_ones():
    revoke = C.index("revoke all on table public.learn_courses, public.learn_content, public.learn_grants, public.learn_access_requests from anon, authenticated")
    grant = C.index("grant select on table public.learn_courses, public.learn_content, public.learn_grants, public.learn_access_requests to authenticated")
    assert revoke < grant
    assert "to anon" not in C.replace("from anon", "")


def test_content_policy_is_admin_or_a_grant_and_uses_initplans():
    pol = C[C.index('create policy "learn_content: admin or granted"'):C.index('drop policy if exists "learn_content: approved only"')]
    assert "(select public.is_admin())" in pol
    assert "g.user_id = (select auth.uid()) and g.course_id in (learn_content.course_id, 'all')" in pol


def test_every_function_checks_first_and_is_never_granted_to_anon():
    for f in ADMIN_FUNCS + ("request_learn_access(text, text)",):
        name = f.split("(")[0]
        assert f"revoke all on function public.{f} from public, anon" in C, f
        assert f"grant execute on function public.{f} to authenticated" in C, f
        body = C[C.index(f"create or replace function public.{name}("):]
        body = body[:body.index("$$;")]
        assert "security definer" in body and "set search_path = public" in body, name
        first_if = body[body.index("begin"):][:260]
        if name == "request_learn_access":
            assert "public.is_approved()" in first_if
        else:
            assert "if not public.is_admin() then" in first_if, name


def test_one_pending_request_per_account_and_class():
    assert "create unique index if not exists learn_access_requests_one_pending on public.learn_access_requests (user_id, course_id) where status = 'pending'" in C
    assert "on conflict (user_id, course_id) where status = 'pending' do nothing" in C


def test_seed_holds_every_class_in_the_public_catalog_and_every_locked_lesson():
    assert seed_courses() == [p["id"] for p in LEARN["paid"]], "065's catalog and learn.json's are the same classes in the same order"
    rows = seed_rows()
    assert len(rows) == 61
    ids = [r[0] for r in rows]
    assert len(ids) == len(set(ids))
    free = {lesson["id"] for c in LEARN["courses"] for lesson in c["lessons"]}
    assert not free & set(ids), "a free tutorial is never a locked lesson"
    assert {r[1] for r in rows} <= set(seed_courses())
    by_course = {}
    for i, c, _, _ in rows:
        by_course.setdefault(c, []).append(i)
    assert len(by_course["myths"]) == 11 and all(i.startswith("myth-") for i in by_course["myths"])
    assert by_course["kinds-in-depth"] == ["available-check", "available-after", "auctions-check", "auctions-after", "liens-check", "liens-after"]


def _strings(body: dict) -> list[str]:
    if body.get("kind") == "myth":
        return [body["myth"], body["fact"]]
    out = [body["title"], *body["body"], *body["steps"]] + [r["title"] for r in body.get("read", [])]
    return out + ([body["try"]["label"]] if body.get("try") else [])


def test_seed_lessons_keep_the_content_rules_and_have_spanish():
    for i, _, body, es in seed_rows():
        en = _strings(body)
        assert body.get("ledger") in {"AVAILABLE", "AUCTIONS", "LIENS_CERTIFICATES"}, i
        assert body.get("guide_step") in {"find", "check", "buy", "after", "risks"}, i
        for text in en:
            assert not re.search(r"\d", text), (i, text)
            low = text.lower()
            assert "guarantee" not in low or "does not guarantee" in low, (i, text)
            for phrase in ("good deal", "great deal", "you will earn", "profit", "should invest", "safe investment", "risk-free"):
                assert phrase not in low, (i, text)
        if body.get("kind") == "myth":
            assert set(es) == {"myth", "fact"} and es["myth"] != body["myth"], i
        else:
            assert len(es["body"]) == len(body["body"]) and len(es["steps"]) == len(body["steps"]) and es["title"].strip(), i
            assert es["body"] != body["body"], f"{i}: body_es is Spanish, not a copy"


def test_locked_text_is_gone_from_the_public_files():
    lang = (ROOT / "public" / "lang-es.js").read_text(encoding="utf-8")
    public_json = (ROOT / "public" / "learn.json").read_text(encoding="utf-8")
    sample = [r for r in seed_rows() if r[2].get("kind") != "myth"][:40] + [r for r in seed_rows() if r[2].get("kind") == "myth"]
    for i, _, body, es in sample:
        first = body["body"][0] if body.get("kind") != "myth" else body["fact"]
        first_es = es["body"][0] if body.get("kind") != "myth" else es["fact"]
        assert first not in public_json, i
        assert json.dumps(first, ensure_ascii=False) not in lang and json.dumps(first_es, ensure_ascii=False)[1:-1] not in lang, i


# ==================== LIVE ====================

FIXTURE = """
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub', '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
-- Supabase's default privileges: every new table is granted to anon / authenticated unless revoked.
alter default privileges in schema public grant all on tables to anon, authenticated;
create table public.profiles (id uuid primary key references auth.users(id) on delete cascade, email text,
  approved boolean not null default false, is_admin boolean not null default false);
alter table public.profiles enable row level security;
create policy "profiles: read own row" on public.profiles for select to authenticated using (id = auth.uid());
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $$;
create function public.is_approved() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select approved from public.profiles where id = auth.uid()), false) $$;
grant execute on function public.is_admin(), public.is_approved() to authenticated;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a', 'admin@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com'), ('00000000-0000-0000-0000-00000000000c', 'c@example.com'),
  ('00000000-0000-0000-0000-00000000000d', 'pending@example.com');
insert into public.profiles (id, email, approved, is_admin) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@example.com', true, true),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com', true, false),
  ('00000000-0000-0000-0000-00000000000c', 'c@example.com', true, false),
  ('00000000-0000-0000-0000-00000000000d', 'pending@example.com', false, false);
"""
ADMIN, B, C_ID, PENDING = ("00000000-0000-0000-0000-00000000000" + x for x in "abcd")


def _prefix():
    override = os.environ.get("TDW_SCRATCH_PG")
    cands = [override.split()] if override else []
    if shutil.which("psql"):
        cands.append(["psql"])
    for c in cands:
        try:
            r = subprocess.run([*c, "-d", "postgres", "-Atc", "select 1"], capture_output=True, text=True, timeout=15)
        except Exception:
            continue
        if r.returncode == 0 and r.stdout.strip() == "1":
            return c
    return None


@pytest.fixture(scope="module")
def db():
    prefix = _prefix()
    if prefix is None:
        pytest.skip("no local PostgreSQL reachable - live layer skipped (static layer still ran)")
    name = f"tdw_mig064_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (FIXTURE, SQL, SEED, SQL, SEED):       # applied twice: both files are re-runnable
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True, encoding="utf-8")
            assert r.returncode == 0, r.stderr

        def run(sql: str, uid: str | None = None) -> str:
            pre = "" if uid is None else (f"set role authenticated; set request.jwt.claims = '{{\"sub\":\"{uid}\"}}';\n")
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=pre + sql, capture_output=True, text=True, encoding="utf-8")
            return (r.stdout or "") + (r.stderr or "")
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def count(db, table: str, uid: str | None) -> str:
    return db(f"select count(*) from public.{table};", uid=uid).strip()


def test_l01_anon_reads_and_writes_nothing(db):
    for t in TABLES:
        assert "permission denied" in db(f"set role anon; select count(*) from public.{t};"), t
    assert "permission denied" in db("set role anon; select public.request_learn_access('money');")
    assert "permission denied" in db(f"set role anon; select public.admin_set_tester('{B}', true);")


def test_l02_a_customer_without_a_grant_sees_the_catalog_but_no_lesson(db):
    assert count(db, "learn_courses", B) == "19"
    assert count(db, "learn_content", B) == "0"
    assert count(db, "learn_grants", B) == "0"


def test_l03_the_admin_reads_every_lesson(db):
    assert count(db, "learn_content", ADMIN) == "61"


def test_l04_a_customer_cannot_write_the_tables_or_call_admin_functions(db):
    assert "permission denied" in db(f"insert into public.learn_grants (user_id, course_id) values ('{B}', 'ALL');", uid=B)
    assert "permission denied" in db("insert into public.learn_content (id, course_id, body) values ('x-y', 'money', '{}');", uid=B)
    assert "permission denied" in db(f"insert into public.learn_access_requests (user_id, course_id, status) values ('{B}', 'money', 'approved');", uid=B)
    for call in (f"public.admin_learn_grant('{B}', 'money')", f"public.admin_learn_revoke('{B}', 'money')",
                 "public.admin_learn_decide(1, true)", f"public.admin_set_tester('{C_ID}', true)"):
        assert "administrators only" in db(f"select {call};", uid=B), call
    assert count(db, "learn_content", B) == "0"


def test_l05_request_access_one_pending_per_class_and_own_rows_only(db):
    assert db("select public.request_learn_access('money', 'Please');", uid=B).strip() == "pending"
    assert db("select public.request_learn_access('money');", uid=B).strip() == "pending"
    assert db("select count(*), min(status), min(note) from public.learn_access_requests;", uid=B).strip() == "1|pending|Please"
    assert count(db, "learn_access_requests", C_ID) == "0", "another customer never sees the request"
    assert "no such class" in db("select public.request_learn_access('not-a-class');", uid=B)
    assert "approved accounts only" in db("select public.request_learn_access('money');", uid=PENDING)


def test_l06_approving_a_request_grants_exactly_that_class(db):
    rid = db(f"select id from public.learn_access_requests where user_id = '{B}' and status = 'pending';", uid=ADMIN).strip()
    assert db(f"select public.admin_learn_decide({rid}, true);", uid=ADMIN).strip() == "approved"
    assert "already approved" in db(f"select public.admin_learn_decide({rid}, false);", uid=ADMIN)
    assert db("select count(*), count(*) filter (where course_id = 'money') from public.learn_content;", uid=B).strip() == "4|4"
    assert db("select public.request_learn_access('money');", uid=B).strip() == "granted"
    assert count(db, "learn_content", C_ID) == "0"


def test_l07_decline_grants_nothing(db):
    db("select public.request_learn_access('myths');", uid=C_ID)
    rid = db(f"select id from public.learn_access_requests where user_id = '{C_ID}';", uid=ADMIN).strip()
    assert db(f"select public.admin_learn_decide({rid}, false);", uid=ADMIN).strip() == "declined"
    assert count(db, "learn_content", C_ID) == "0"
    # Declined, the account may ask again.
    assert db("select public.request_learn_access('myths');", uid=C_ID).strip() == "pending"


def test_l08_all_courses_grant_and_revoke(db):
    db(f"select public.admin_learn_grant('{C_ID}', 'ALL');", uid=ADMIN)
    assert count(db, "learn_content", C_ID) == "61"
    assert db(f"select status from public.learn_access_requests where user_id = '{C_ID}' order by id desc limit 1;", uid=ADMIN).strip() == "approved"
    assert db(f"select public.admin_learn_revoke('{C_ID}', 'ALL');", uid=ADMIN).strip() == "t"
    assert count(db, "learn_content", C_ID) == "0"
    assert "no such class" in db(f"select public.admin_learn_grant('{C_ID}', 'nope');", uid=ADMIN)


def test_l09_an_unapproved_account_with_a_grant_reads_nothing(db):
    db(f"select public.admin_learn_grant('{PENDING}', 'ALL');", uid=ADMIN)
    assert count(db, "learn_content", PENDING) == "0"
    assert count(db, "learn_courses", PENDING) == "0"


def test_l10_tester_mark_is_admin_only_and_defaults_false(db):
    assert db(f"select is_tester from public.profiles where id = '{C_ID}';").strip() == "f"
    assert db(f"select public.admin_set_tester('{C_ID}', true);", uid=ADMIN).strip() == "t"
    assert db(f"select is_tester from public.profiles where id = '{C_ID}';").strip() == "t"
    assert "not on an administrator" in db(f"select public.admin_set_tester('{ADMIN}', true);", uid=ADMIN)
    db(f"select public.admin_set_tester('{C_ID}', false);", uid=ADMIN)
    assert db(f"select is_tester from public.profiles where id = '{C_ID}';").strip() == "f"
    # A new sign-up is not a tester.
    db("insert into auth.users values ('00000000-0000-0000-0000-00000000000e', 'e@example.com');"
       "insert into public.profiles (id, email) values ('00000000-0000-0000-0000-00000000000e', 'e@example.com');")
    assert db("select is_tester from public.profiles where id = '00000000-0000-0000-0000-00000000000e';").strip() == "f"


def test_l11_deleting_an_account_removes_its_grants_and_requests(db):
    db(f"delete from auth.users where id = '{B}';")
    assert db(f"select count(*) from public.learn_grants where user_id = '{B}'; "
              f"select count(*) from public.learn_access_requests where user_id = '{B}';").split() == ["0", "0"]
