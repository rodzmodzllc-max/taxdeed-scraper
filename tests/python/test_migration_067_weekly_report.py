"""Migration 067 (2026-12-15): the free weekly e-mail "New this week".

Static layer: grants, the one switch in the database, the workflow, the form on the public pages, the
Spanish text and the privacy page.
Live layer (needs a local PostgreSQL, e.g. TDW_SCRATCH_PG): 067 applied twice on a minimal fixture, then
who may be written to, how often, and what happens when a run stops half way.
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
SQL = (ROOT / "scripts" / "migrations" / "067_weekly_report.sql").read_text(encoding="utf-8")
C = re.sub(r"\s+", " ", " ".join(ln.split("--", 1)[0] for ln in SQL.splitlines())).lower().strip()
TABLES = ("weekly_report_subscribers", "weekly_report_sends")


def test_s01_tables_and_functions_are_for_the_service_role_only():
    for t in TABLES:
        assert re.search(rf"alter table public\.{t} +enable row level security", C), t
        assert re.search(rf"revoke all on public\.{t} +from public, anon, authenticated", C), t
    assert "create policy" not in C
    names = set(re.findall(r"create or replace function public\.(\w+)", C))
    assert names == set(re.findall(r"'(\w+)\([a-z, \[\]]*\)'", C))
    assert C.count("security definer set search_path = public") == len(names) - 1      # weekly_report_week reads no table
    assert not re.search(r"grant [^;]*to (anon|authenticated)", C)


def test_s02_the_switch_is_in_the_database_and_starts_off():
    assert "values ('weekly_report', '{\"mode\": \"off\"}'::jsonb) on conflict (key) do nothing" in C
    wf = (ROOT / ".github" / "workflows" / "weekly-report.yml").read_text(encoding="utf-8")
    assert "vars." not in wf and "secrets." not in wf and "if: github" not in wf and "cancel-in-progress: false" in wf
    assert re.search(r"dry_run:\s+description:.*\s+type: boolean\s+default: true", wf)
    assert re.findall(r'cron: "(\d+) \d+ \* \* (\d)"', wf) == [("23", "1"), ("37", "1")]


def test_s03_the_form_is_on_every_guide_and_listings_page_and_in_spanish():
    pages = [p for d in ("guides", "listings") for p in (ROOT / d).rglob("*.html")]
    assert len(pages) > 300
    for p in pages:
        form = re.findall(r'<form class="g-weekly".*?</form>', p.read_text(encoding="utf-8"), re.S)
        assert len(form) == 1 and "/weekly-report?action=subscribe" in form[0] and 'name="website"' in form[0], p
    assert '<input type="hidden" name="states" value="TX">' in (ROOT / "listings" / "tx.html").read_text(encoding="utf-8")
    assert (ROOT / "listings" / "index.html").read_text(encoding="utf-8").count('type="checkbox" name="states"') == 15
    es = (ROOT / "public" / "lang-es.js").read_text(encoding="utf-8")
    assert es == (ROOT / "lang-es.js").read_text(encoding="utf-8")
    for page in [ROOT / "listings" / "index.html", *(ROOT / "alerts").glob("weekly-*.html")]:
        html = page.read_text(encoding="utf-8")
        part = re.search(r'<form class="g-weekly".*?</form>', html, re.S) if page.parent.name == "listings" else \
            re.search(r"<main.*?</main>", html, re.S)
        part = re.sub(r'<div class="g-(?:hp|w-states)".*?</div>', "", part.group(0), flags=re.S)
        for s in {x.strip() for x in re.findall(r">([^<>]*[A-Za-z][^<>]*)<", part)} | set(re.findall(r'placeholder="([^"]+)"', part)):
            assert json.dumps(s.replace("&#x27;", "'"), ensure_ascii=False) + ":" in es, s


def test_s04_the_privacy_page_says_what_is_kept():
    text = (ROOT / "public" / "privacy.html").read_text(encoding="utf-8")
    assert text == (ROOT / "privacy.html").read_text(encoding="utf-8")
    part = text.split('"New this week"', 1)[1].split("<h2>", 1)[0]
    for word in ("states you chose", "confirm", "30 days", "unsubscribe", "Resend"):
        assert word in part, word


# ==================== LIVE ====================

FIXTURE = """
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create schema auth;
create table auth.users (id uuid primary key, email varchar(255));
create table public.profiles (id uuid primary key references auth.users(id), is_admin boolean not null default false);
create table public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a', 'Admin@example.com'), ('00000000-0000-0000-0000-00000000000b', 'u@example.com');
insert into public.profiles values ('00000000-0000-0000-0000-00000000000a', true), ('00000000-0000-0000-0000-00000000000b', false);
"""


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


@pytest.fixture(scope="module")
def db():
    prefix = _prefix()
    if prefix is None:
        pytest.skip("no local PostgreSQL reachable - live layer skipped (static layer still ran)")
    name = f"tdw_mig067_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)

    def psql(sql, stop):
        return subprocess.run([*prefix, "-d", name, "-v", f"ON_ERROR_STOP={stop}", "-Atq"], input=sql, capture_output=True, text=True, encoding="utf-8")
    try:
        for sql in (FIXTURE, SQL, SQL):
            r = psql(sql, 1)
            assert r.returncode == 0, r.stderr

        def run(sql: str, role: str = "service_role") -> str:
            r = psql(f"set role {role}; {sql}" if role else sql, 0)
            return ((r.stdout or "") + (r.stderr or "")).strip()
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def setup(db, mode, open_now=True):
    """The mode, empty tables and - so a test does not depend on today's weekday - the sending window."""
    out = db(f"""set client_min_messages = warning; truncate public.weekly_report_subscribers cascade;
insert into public.app_settings (key, value) values ('weekly_report', '{mode}') on conflict (key) do update set value = excluded.value;
create or replace function public.weekly_report_open(p_at timestamptz default now()) returns boolean language sql stable as
  $$ select {str(open_now).lower()} and public.weekly_report_mode() <> 'off' $$;""", None)
    assert out == "", out


ON, TEST, OFF = '{"mode": "on"}', '{"mode": "test"}', '{"mode": "off"}'


def rows(db, sql):
    return json.loads(db(f"select coalesce(jsonb_agg(to_jsonb(c)), '[]') from {sql} c;"))


def subscribe(db, email, states="{}"):
    return rows(db, f"public.weekly_report_subscribe('{email}', '{states}')")


def confirmed(db, email, states="{}"):
    r = subscribe(db, email, states)[0]
    assert db(f"select public.weekly_report_confirm('{r['confirm_token']}');") == "t"
    return r


def claim(db):
    return rows(db, "public.claim_weekly_reports()")


def later(db, minutes):
    db(f"update public.weekly_report_subscribers set confirm_sent_at = confirm_sent_at - interval '{minutes} minutes';")


def test_l00_applied_twice_it_is_off_and_the_window_is_monday_morning_eastern(db):
    assert db("select public.weekly_report_mode();") == "off"
    ask = lambda t: db(f"select public.weekly_report_open('{t}');")
    assert ask("2026-12-14 12:23Z") == "f"                                   # off is never open
    db(f"update public.app_settings set value = '{ON}' where key = 'weekly_report';", None)
    assert [ask(t) for t in ("2026-12-14 11:59Z", "2026-12-14 12:23Z", "2026-12-15 15:00Z", "2026-12-16 12:23Z", "2026-07-13 11:30Z")] == list("fttft")
    assert re.fullmatch(r"\d{4}-\d\d-\d\d", db("select public.weekly_report_week();"))
    assert db("select extract(isodow from public.weekly_report_week());") == "1"
    db(f"update public.app_settings set value = '{TEST}' where key = 'weekly_report';", None)
    assert ask("2026-12-16 12:23Z") == "t"


def test_l01_customers_and_anon_reach_nothing(db):
    setup(db, ON)
    for role in ("anon", "authenticated"):
        for q in (*(f"select * from public.{t}" for t in TABLES), "select public.weekly_report_mode()", "select public.preview_weekly_report()",
                  "select * from public.claim_weekly_reports()", "select * from public.weekly_report_subscribe('a@b.co')",
                  f"select public.weekly_report_confirm('{uuid.uuid4()}')", "update public.app_settings set value = '{}'"):
            assert "permission denied" in db(q + ";", role), (role, q)


@pytest.mark.parametrize("mode", [OFF, '{"mode": "yes"}', "{}", "true"])
def test_l02_off_keeps_no_address_and_hands_out_nobody(db, mode):
    setup(db, ON)
    confirmed(db, "a@example.com")
    db(f"update public.app_settings set value = '{mode}' where key = 'weekly_report';", None)
    assert subscribe(db, "b@example.com") == [] and claim(db) == []
    assert db("select count(*) from public.weekly_report_subscribers;") == "1"
    assert json.loads(db("select public.preview_weekly_report();"))["people"] == 0


def test_l03_test_mode_is_for_administrators_only(db):
    setup(db, ON)
    for e in ("admin@example.com", "u@example.com", "stranger@example.com"):
        confirmed(db, e)
    db(f"update public.app_settings set value = '{TEST}' where key = 'weekly_report';", None)
    assert [r["email"] for r in claim(db)] == ["admin@example.com"]
    assert subscribe(db, "new@example.com") == []


def test_l04_nobody_is_mailed_before_confirming_and_then_once_a_week(db):
    setup(db, ON)
    r = subscribe(db, " A@Example.com ", "{TX,FL,TX}")[0]
    assert r["email"] == "a@example.com" and r["states"] == ["FL", "TX"] and r["token"] != r["confirm_token"]
    assert claim(db) == []
    assert db(f"select public.weekly_report_confirm('{r['token']}');") == "f"          # the unsubscribe token confirms nothing
    assert [db(f"select public.weekly_report_confirm('{r['confirm_token']}');") for _ in range(2)] == ["t", "t"]
    c = claim(db)
    assert len(c) == 1 and c[0]["states"] == ["FL", "TX"] and c[0]["token"] == r["token"] and c[0]["attempt"] == 1
    assert claim(db) == []
    fin = f"select public.finish_weekly_report('{c[0]['send_id']}', 1, 'sent', 'm1');"
    assert db(fin) == "t" and db(fin) == "f" and claim(db) == []
    db("update public.weekly_report_sends set week = week - 7;")
    assert len(claim(db)) == 1


def test_l05_outside_the_window_nobody(db):
    setup(db, ON, open_now=False)
    confirmed(db, "a@example.com")
    assert claim(db) == []


def test_l06_a_stranger_cannot_change_or_flood_an_address(db):
    setup(db, ON)
    confirmed(db, "a@example.com", "{TX}")
    assert subscribe(db, "a@example.com", "{TX}") == []                                # gets exactly this already
    later(db, 11)
    assert len(subscribe(db, "a@example.com", "{FL}")) == 1
    assert claim(db)[0]["states"] == ["TX"]                                            # nothing changed without the link
    assert subscribe(db, "A@example.com", "{AL}") == []                                # 10 minutes
    for n in (1, 1, 0):                                                                # 3 without an answer, then 30 days
        later(db, 11)
        assert len(subscribe(db, "a@example.com", "{FL}")) == n
    later(db, 31 * 24 * 60)
    assert len(subscribe(db, "a@example.com", "{FL}")) == 1


def test_l07_unsubscribe_stops_everything_and_an_old_link_does_not_restart_it(db):
    setup(db, ON)
    r = confirmed(db, "a@example.com")
    stop = f"select public.weekly_report_unsubscribe('{r['token']}');"
    assert db(stop) == "t" and db(stop) == "t" and claim(db) == []
    assert db(f"select public.weekly_report_confirm('{r['confirm_token']}');") == "f"
    assert db(f"select public.weekly_report_unsubscribe('{uuid.uuid4()}');") == "f"
    later(db, 11)
    again = subscribe(db, "a@example.com")[0]
    assert claim(db) == []
    assert db(f"select public.weekly_report_confirm('{again['confirm_token']}');") == "t" and len(claim(db)) == 1


def test_l08_a_failed_confirmation_can_be_asked_for_again_at_once(db):
    setup(db, ON)
    r = subscribe(db, "a@example.com")[0]
    assert subscribe(db, "a@example.com") == []
    db(f"select public.weekly_report_confirm_failed('{r['id']}', 'HTTP_500');")
    assert len(subscribe(db, "a@example.com")) == 1


def test_l09_a_stopped_run_is_claimed_again_under_the_same_id(db):
    setup(db, ON)
    r = confirmed(db, "a@example.com")
    first = claim(db)[0]
    db("update public.weekly_report_sends set locked_until = now() - interval '1 minute';")
    second = claim(db)[0]
    assert (second["send_id"], second["attempt"]) == (first["send_id"], 2)
    assert db(f"select public.finish_weekly_report('{first['send_id']}', 1, 'sent');") == "f"      # the lost run answers late
    assert db(f"select public.finish_weekly_report('{first['send_id']}', 2, 'failed', null, 'HTTP_500');") == "t"
    assert claim(db) == []                                                             # half an hour first
    db("update public.weekly_report_sends set next_attempt_at = now();")
    db(f"select public.weekly_report_unsubscribe('{r['token']}');")
    assert claim(db) == [] and db("select status, last_error from public.weekly_report_sends;") == "skipped|NOT_WANTED"


def test_l10_retries_end_after_20_hours(db):
    setup(db, ON)
    confirmed(db, "a@example.com")
    claim(db)
    db("update public.weekly_report_sends set locked_until = now() - interval '1 minute', created_at = now() - interval '21 hours';")
    assert claim(db) == [] and db("select status from public.weekly_report_sends;") == "expired"


def test_l11_old_requests_and_stopped_addresses_are_deleted(db):
    setup(db, ON)
    confirmed(db, "keep@example.com")
    confirmed(db, "stopped@example.com")
    subscribe(db, "never@example.com")
    db("""update public.weekly_report_subscribers set created_at = now() - interval '31 days', confirm_sent_at = now() - interval '31 days';
update public.weekly_report_subscribers set unsubscribed_at = now() - interval '31 days' where email like 'stopped%';""")
    db(f"update public.app_settings set value = '{OFF}' where key = 'weekly_report';", None)
    claim(db)                                                                          # also while it is off
    assert db("select email from public.weekly_report_subscribers;") == "keep@example.com"


def test_l12_bad_values_are_refused(db):
    setup(db, ON)
    assert "violates check constraint" in db("select * from public.weekly_report_subscribe('not an address');")
    assert "violates check constraint" in db("select * from public.weekly_report_subscribe('a@b.co', '{Texas}');")
