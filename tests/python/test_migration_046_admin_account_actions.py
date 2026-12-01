"""Migration 046 (2026-11-30, owner): admin account actions - extend a trial,
cancel, restore, approve, delete an account, and the free-period switch.

Static layer: the file's shape. Live layer (needs a local PostgreSQL, e.g.
TDW_SCRATCH_PG): a minimal auth + profiles + 043 fixture, then 046 applied
verbatim, then every action exercised as an admin, a customer and anon.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SQL = (ROOT / "scripts" / "migrations" / "046_admin_account_actions.sql").read_text(encoding="utf-8")


def code(sql: str) -> str:
    return re.sub(r"\s+", " ", " ".join(ln.split("--", 1)[0] for ln in sql.splitlines())).lower().strip()


C = code(SQL)
FUNCS = ("admin_account_action(uuid, text, integer)", "admin_delete_account(uuid)", "admin_set_open_access(boolean)",
         "admin_open_access_state()")


def test_every_function_is_admin_checked_first_and_never_granted_to_anon():
    for f in FUNCS:
        name = f.split("(")[0]
        assert f"revoke all on function public.{f} from public, anon" in C, f
        assert f"grant execute on function public.{f} to authenticated" in C, f
        body = C[C.index(f"create or replace function public.{name}("):]
        assert "public.is_admin()" in body[:900], name


def test_is_approved_is_untouched_and_open_access_refuses_a_cancelled_account():
    assert "function public.is_approved()" not in C
    assert "and not exists (select 1 from public.profiles where id = auth.uid() and access_revoked_at is not null)" in C


def test_no_admin_and_no_self():
    assert C.count("p_user = auth.uid()") == 2
    assert "if target.is_admin then" in C
    assert "where id = p_user and is_admin" in C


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
create table public.profiles (id uuid primary key references auth.users(id) on delete cascade, email text,
  approved boolean not null default false, is_admin boolean not null default false,
  requested_at timestamptz default now(), approved_at timestamptz, trial_ends_at timestamptz);
create table public.favorites (user_id uuid references auth.users(id) on delete cascade, property_id int);
alter table public.profiles enable row level security;
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $$;
create table public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
insert into public.app_settings values ('open_access', '{"enabled": true}');
create function public.open_access() returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and coalesce((select (value->>'enabled')::boolean from public.app_settings where key = 'open_access'), false) $$;
create function public.is_approved() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select approved or (trial_ends_at is not null and trial_ends_at > now()) from public.profiles where id = auth.uid()), false)
      or public.open_access() $$;
grant execute on function public.is_approved() to authenticated;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a', 'admin@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com'), ('00000000-0000-0000-0000-00000000000c', 'c@example.com'),
  ('00000000-0000-0000-0000-00000000000d', 'admin2@example.com');
insert into public.profiles (id, email, approved, is_admin, trial_ends_at) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@example.com', true, true, null),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com', false, false, now() + interval '2 days'),
  ('00000000-0000-0000-0000-00000000000c', 'c@example.com', false, false, null),
  ('00000000-0000-0000-0000-00000000000d', 'admin2@example.com', true, true, null);
insert into public.favorites values ('00000000-0000-0000-0000-00000000000c', 1);
"""
ADMIN, B, C_ID, ADMIN2 = ("00000000-0000-0000-0000-00000000000" + x for x in "abcd")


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
    name = f"tdw_mig046_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (FIXTURE, SQL):
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True)
            assert r.returncode == 0, r.stderr

        def run(sql: str, uid: str | None = None) -> str:
            pre = "" if uid is None else (f"set role authenticated; set request.jwt.claims = '{{\"sub\":\"{uid}\"}}';\n")
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=pre + sql, capture_output=True, text=True)
            return (r.stdout or "") + (r.stderr or "")
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def test_l01_a_customer_and_anon_can_do_nothing(db):
    out = db(f"select public.admin_account_action('{C_ID}', 'cancel');", uid=B)
    assert "administrators only" in out
    out = db(f"select public.admin_delete_account('{C_ID}');", uid=B)
    assert "administrators only" in out
    out = db("select public.admin_set_open_access(false);", uid=B)
    assert "administrators only" in out
    out = db(f"set role anon; select public.admin_delete_account('{C_ID}');")
    assert "permission denied" in out
    assert db("select public.admin_open_access_state();", uid=B).strip() == ""


def test_l02_extend_trial_adds_days_to_the_later_of_now_and_the_end(db):
    before = db(f"select round(extract(epoch from trial_ends_at - now()) / 3600)::int from public.profiles where id = '{B}';").strip()
    db(f"select public.admin_account_action('{B}', 'extend_trial', 7);", uid=ADMIN)
    after = db(f"select round(extract(epoch from trial_ends_at - now()) / 3600)::int from public.profiles where id = '{B}';").strip()
    assert abs(int(after) - (int(before) + 7 * 24)) <= 1
    assert "days must be" in db(f"select public.admin_account_action('{B}', 'extend_trial', 0);", uid=ADMIN)


def test_l03_cancel_blocks_even_in_the_free_period_and_restore_reverses_it(db):
    assert db("select public.is_approved();", uid=C_ID).strip() == "t"          # free period admits c
    db(f"select public.admin_account_action('{C_ID}', 'cancel');", uid=ADMIN)
    assert db("select public.is_approved(), public.open_access();", uid=C_ID).strip() == "f|f"
    db(f"select public.admin_account_action('{C_ID}', 'restore');", uid=ADMIN)
    assert db("select public.is_approved();", uid=C_ID).strip() == "t"


def test_l04_no_action_on_self_or_another_admin(db):
    assert "own account" in db(f"select public.admin_account_action('{ADMIN}', 'cancel');", uid=ADMIN)
    assert "administrator" in db(f"select public.admin_account_action('{ADMIN2}', 'cancel');", uid=ADMIN)
    assert "own account" in db(f"select public.admin_delete_account('{ADMIN}');", uid=ADMIN)
    assert "administrator" in db(f"select public.admin_delete_account('{ADMIN2}');", uid=ADMIN)


def test_l05_delete_removes_the_account_and_everything_it_owns(db):
    db(f"select public.admin_delete_account('{C_ID}');", uid=ADMIN)
    assert db(f"select count(*) from auth.users where id = '{C_ID}'; select count(*) from public.profiles where id = '{C_ID}'; "
              f"select count(*) from public.favorites where user_id = '{C_ID}';").split() == ["0", "0", "0"]
    assert "no such account" in db(f"select public.admin_delete_account('{C_ID}');", uid=ADMIN)


def test_l06_the_free_period_switch(db):
    assert db("select public.admin_open_access_state();", uid=ADMIN).strip() == "t"
    assert db("select public.admin_set_open_access(false);", uid=ADMIN).strip() == "f"
    assert db("select public.admin_open_access_state();", uid=ADMIN).strip() == "f"
    db("select public.admin_set_open_access(true);", uid=ADMIN)
