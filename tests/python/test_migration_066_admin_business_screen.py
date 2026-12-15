"""Migration 066 (2026-12-14, master plan section 6): the admin outreach tracker and admin_coverage().

Static layer: RLS shape (PERMISSIVE select / insert / update for is_admin(), RESTRICTIVE is_approved() on top,
InitPlans, grants revoked before the explicit ones, no delete, no anon), admin_coverage() checks is_admin() first.
Live layer (needs a local PostgreSQL, e.g. TDW_SCRATCH_PG="psql -h localhost -p 55432 -U postgres"): applied twice
verbatim on a minimal auth + profiles + properties fixture, then reads and writes as anon, a customer, an unapproved
admin and an administrator.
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
SQL = (ROOT / "scripts" / "migrations" / "066_admin_business_screen.sql").read_text(encoding="utf-8")


def code(sql: str) -> str:
    return re.sub(r"\s+", " ", " ".join(ln.split("--", 1)[0] for ln in sql.splitlines())).lower().strip()


C = code(SQL)


def test_outreach_policies_are_admin_permissive_with_restrictive_approval():
    for cmd in ("select", "insert", "update"):
        assert re.search(rf'on public\.outreach_requests as permissive for {cmd} to authenticated (using|with check) \(\(select public\.is_admin\(\)\)\)', C), cmd
    assert 'on public.outreach_requests as restrictive for all to authenticated using ((select public.is_approved())) with check ((select public.is_approved()))' in C
    assert not re.search(r"on public\.outreach_requests as permissive for (delete|all)", C)


def test_grants_revoked_first_and_never_to_anon():
    revoke = C.index("revoke all on table public.outreach_requests from anon, authenticated")
    grant = C.index("grant select, insert, update on table public.outreach_requests to authenticated")
    assert revoke < grant
    assert "to anon" not in C.replace("from anon", "")


def test_admin_coverage_checks_admin_first():
    body = C[C.index("create or replace function public.admin_coverage()"):]
    body = body[:body.index("$$;")]
    assert "security definer" in body and "set search_path = public" in body
    assert body[body.index("begin"):].startswith("begin if not public.is_admin() then")
    assert "revoke all on function public.admin_coverage() from public, anon" in C


def test_trigger_function_not_callable_by_clients():
    assert "revoke all on function public.outreach_requests_touch() from public, anon, authenticated" in C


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
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
create table public.profiles (id uuid primary key, approved boolean not null default false, is_admin boolean not null default false);
alter table public.profiles enable row level security;
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $$;
create function public.is_approved() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select approved from public.profiles where id = auth.uid()), false) $$;
grant execute on function public.is_admin(), public.is_approved() to authenticated;
insert into public.profiles values
  ('00000000-0000-0000-0000-00000000000a', true, true),
  ('00000000-0000-0000-0000-00000000000b', true, false),
  ('00000000-0000-0000-0000-00000000000c', false, true);
create table public.properties (id bigserial primary key, state text, ledger_type text, source text, county text,
  status text, sale_date date, last_seen_at timestamptz);
insert into public.properties (state, ledger_type, source, county, status, sale_date, last_seen_at) values
  ('FL', 'buy', 'laft', 'Alachua', 'active', null, now()),
  ('FL', 'buy', 'laft', 'Baker', 'available', null, null),
  ('FL', 'buy', 'laft', 'Baker', 'active', null, now() - interval '9 days'),
  ('FL', 'buy', 'laft', 'Clay', 'closed', null, now()),
  ('FL', 'auctions', 'auction', 'Duval', 'active', current_date + 5, now() - interval '9 days'),
  ('FL', 'auctions', 'auction', 'Duval', 'active', current_date - 5, now() - interval '9 days'),
  ('TX', 'auctions', 'auction', 'Harris', 'active', current_date + 1, now());
"""
ADMIN, CUST, UNAPPROVED_ADMIN = ("00000000-0000-0000-0000-00000000000" + x for x in "abc")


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
    name = f"tdw_mig066_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (FIXTURE, SQL, SQL):       # applied twice: re-runnable
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True, encoding="utf-8")
            assert r.returncode == 0, r.stderr

        def run(sql: str, uid: str | None = None, anon: bool = False) -> str:
            pre = "set role anon;\n" if anon else ("" if uid is None else
                  f"set role authenticated; set request.jwt.claims = '{{\"sub\":\"{uid}\"}}';\n")
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=pre + sql, capture_output=True, text=True, encoding="utf-8")
            return (r.stdout or "") + (r.stderr or "")
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


INSERT = "insert into public.outreach_requests (state, county, office, status, sent_on) values ('FL', 'Collier', 'Clerk', 'sent', '2026-12-10') returning county;"


def test_admin_writes_and_reads_outreach(db):
    assert db(INSERT, ADMIN).strip() == "Collier"
    out = db("update public.outreach_requests set status = 'replied', replied_on = '2026-12-11', updated_by = null where county = 'Collier' returning status, updated_by;", ADMIN)
    assert out.strip() == f"replied|{ADMIN}", "updated_by is the server's"
    assert db("select count(*) from public.outreach_requests;", ADMIN).strip() == "1"


def test_others_cannot_read_or_write_outreach(db):
    db(INSERT, ADMIN)
    assert db("select count(*) from public.outreach_requests;", CUST).strip() == "0"
    assert "row-level security" in db(INSERT, CUST)
    assert "row-level security" in db(INSERT, UNAPPROVED_ADMIN), "RESTRICTIVE is_approved() narrows an unapproved admin"
    assert db("select count(*) from public.outreach_requests;", UNAPPROVED_ADMIN).strip() == "0"
    assert "permission denied" in db("select count(*) from public.outreach_requests;", anon=True)
    assert "permission denied" in db("delete from public.outreach_requests;", ADMIN)
    assert "check constraint" in db("insert into public.outreach_requests (state, county, status) values ('FL', 'X', 'maybe');", ADMIN)


def test_admin_coverage(db):
    rows = db("select state, ledger_type, active_rows, counties_with_rows, unconfirmed_rows from public.admin_coverage();", ADMIN).split()
    assert rows == ["FL|auctions|2|1|1", "FL|buy|3|2|2", "TX|auctions|1|1|0"], rows
    assert "admin only" in db("select * from public.admin_coverage();", CUST)
    assert "permission denied" in db("select * from public.admin_coverage();", anon=True)
    assert "permission denied" in db("select public.outreach_requests_touch();", ADMIN)
