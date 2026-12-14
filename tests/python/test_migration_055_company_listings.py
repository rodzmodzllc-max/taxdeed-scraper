"""Migration 055: the free company directory (/list-your-company).

Static layer: grants, the form page, the links, the state list.
Live layer (needs a local PostgreSQL, e.g. TDW_SCRATCH_PG): 055 applied twice,
then who can read and write what.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
from harvesters.governance import states  # noqa: E402

SQL = (REPO / "scripts" / "migrations" / "055_company_listings.sql").read_text(encoding="utf-8")
PAGE = (REPO / "list-your-company.html").read_text(encoding="utf-8")   # root-only, built by scripts/build_public_guides.py
FUNCTIONS = REPO / "supabase" / "functions"
CORE = (FUNCTIONS / "_shared" / "company_listing_core.js").read_text(encoding="utf-8")


def test_no_client_role_touches_the_table():
    assert "enable row level security" in SQL
    assert "revoke all on public.company_listings from public, anon, authenticated;" in SQL
    assert re.findall(r"grant [^;]+ on public\.company_listings to ([^;]+);", SQL) == ["service_role"]
    assert "create policy" not in SQL.lower()


def test_the_public_function_returns_public_fields_of_approved_rows_only():
    body = SQL[SQL.index("function public.company_listings_for"):SQL.index("revoke all on function public.company_listings_for")]
    assert "contact_email" not in body and "reviewed_by" not in body and "l.status = 'approved'" in body
    for fn in ("admin_company_listings()", "admin_company_listing_action(uuid, text)"):
        assert f"revoke all on function public.{fn} from public, anon, authenticated;" in SQL
        assert f"grant execute on function public.{fn} to authenticated;" in SQL
    assert SQL.count("if not coalesce(public.is_admin(), false) then") == 2


def _options(name):
    return re.findall(r'<option value="(\w+)">', re.search(rf'<select name="{name}".*?</select>', PAGE, re.S).group(0))


def _core(name):
    return re.findall(r'"(\w+)"', re.search(rf"export const {name} = Object\.freeze\(\[([^\]]+)\]", CORE).group(1))


def test_form_function_and_table_agree():
    services = re.findall(r"'(\w+)'", re.search(r"service in \(([^)]+)\)", SQL).group(1))
    assert _options("service") == services == _core("SERVICES")
    assert set(_options("state")) == set(_core("STATES")) == set(states.PRODUCTION_STATES)
    for f in ("app.js", "admin.js"):
        src = (REPO / "public" / f).read_text(encoding="utf-8")
        labels = re.search(r"var (?:LISTED|COMPANY)_SERVICES = \{([^}]+)\}", src).group(1)
        assert re.findall(r'(\w+): "', labels) == services, f


def test_page_promises_only_what_is_true():
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", PAGE))
    for s in ("free now", "person reviews each", "not an endorsement", "do not check the quality of your work",
              "no fee for a customer", "I represent this business"):
        assert s in text, s
    assert not re.search(r"free forever|always be free|recommended", text, re.I)
    assert 'name="status"' not in PAGE and "sponsored" not in PAGE.lower()
    assert "<script>" not in PAGE                       # the site allows no inline script
    fn = (FUNCTIONS / "company-listing" / "index.ts").read_text(encoding="utf-8")
    assert "resend" not in fn.lower()                   # it sends no e-mail


def test_page_is_linked_and_in_the_sitemap():
    assert "https://taxacq.com/list-your-company<" in (REPO / "sitemap.xml").read_text(encoding="utf-8")
    for page in ["index.html", *(f"{s.lower()}.html" for s in states.PRODUCTION_STATES if s != "FL")]:
        html = (REPO / "public" / page).read_text(encoding="utf-8")
        assert html.count('href="list-your-company.html"') >= 2, page


# ------------------------------------------------------------------- live
def _prefix():
    override = os.environ.get("TDW_SCRATCH_PG")
    for c in ([override.split()] if override else []) + ([["psql"]] if shutil.which("psql") else []):
        try:
            r = subprocess.run([*c, "-d", "postgres", "-Atc", "select 1"], capture_output=True, text=True, timeout=15)
        except Exception:
            continue
        if r.returncode == 0 and r.stdout.strip() == "1":
            return c
    return None


ADMIN, CUSTOMER = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
FIXTURE = f"""
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
-- What Supabase does by default: every new table and function is open.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.is_admin() returns boolean language sql stable as $$ select auth.uid() = '{ADMIN}'::uuid $$;
"""


@pytest.fixture(scope="module")
def db():
    pre = _prefix()
    if not pre:
        pytest.skip("no local PostgreSQL")
    name = "t055_" + uuid.uuid4().hex[:8]

    def run(database, sql):
        return subprocess.run([*pre, "-d", database, "-v", "ON_ERROR_STOP=1", "-qAt"], input=sql,
                              capture_output=True, text=True, encoding="utf-8", timeout=60)

    def q(sql, role=None, uid=""):
        r = run(name, (f"set role {role}; set test.uid = '{uid}';\n" if role else "") + sql + ";")
        return (r.returncode, r.stdout.strip() if r.returncode == 0 else r.stderr)

    made = run("postgres", f"create database {name};")
    assert made.returncode == 0, made.stderr
    try:
        for sql in (FIXTURE, SQL, SQL):      # twice: it can be run again
            rc, out = q(sql)
            assert rc == 0, out
        yield q
    finally:
        run("postgres", f"drop database {name};")


def ins(name="FIXTURE A", service="title", counties="{Bay}", phone="555 010 0100", website="https://example.com/", email="a@example.com", status="pending"):
    return ("insert into public.company_listings (company_name, service, state, counties, phone, website, contact_email, accepted_terms_at, status) "
            f"values ('{name}', '{service}', 'FL', '{counties}', '{phone}', '{website}', '{email}', now(), '{status}')")


def test_live_grants_and_review(db):
    assert db(ins(), "service_role")[0] == 0
    assert "duplicate key" in db(ins(name="fixture a"), "service_role")[1]
    for role, uid in (("anon", ""), ("authenticated", CUSTOMER), ("authenticated", ADMIN)):
        for sql in ("select * from public.company_listings", "select company_name from public.company_listings", ins(email="b@example.com"),
                    "update public.company_listings set status = 'approved', sponsored = true", "delete from public.company_listings"):
            rc, out = db(sql, role, uid)
            assert rc != 0 and "permission denied" in out, (role, sql, out)
    listing = db("select id from public.company_listings")[1]

    def act(action):
        return f"select public.admin_company_listing_action('{listing}', '{action}')"
    for role, uid in (("anon", ""), ("authenticated", CUSTOMER), ("authenticated", "")):
        assert db(act("approve"), role, uid)[0] != 0
        assert db("select * from public.admin_company_listings()", role, uid)[0] != 0
    public = "select row_to_json(x) from public.company_listings_for('fl') x"
    assert db(public, "anon") == (0, "")                                     # pending is never public
    assert "a@example.com" in db("select contact_email from public.admin_company_listings()", "authenticated", ADMIN)[1]
    assert db(act("approve"), "authenticated", ADMIN) == (0, "approve")
    rc, out = db(public, "anon")
    assert rc == 0 and "FIXTURE A" in out and '"sponsored":false' in out and "a@example.com" not in out and "reviewed" not in out
    assert db("select reviewed_by from public.company_listings")[1] == ADMIN
    assert db(act("sponsor"), "authenticated", ADMIN)[0] != 0
    assert db(act("decline"), "authenticated", ADMIN)[0] == 0 and db(public, "anon") == (0, "")
    assert db(act("remove"), "authenticated", ADMIN)[0] == 0 and db("select count(*) from public.company_listings")[1] == "0"
    assert "no such listing" in db(act("approve"), "authenticated", ADMIN)[1]


def test_live_checks(db):
    for bad in (ins(website="http://example.com"), ins(website="javascript:alert(1)"), ins(name="x"), ins(email="nope"), ins(status="live"),
                ins(counties="{}"), ins(website="", phone=""), ins(phone="call me"), ins(service="casino")):
        rc, out = db(bad, "service_role")
        assert rc != 0 and "violates check" in out, (bad, out)
