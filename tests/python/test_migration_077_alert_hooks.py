"""Migration 077 (2026-12-29): better alert e-mails - "right away" e-mails, sale-date reminders, richer items.

STATIC: grants (write_timed_alerts is service_role only), the switch is still 053's, no policy change, the reminder
kind is known to the in-app list and the e-mail, the app offers the three frequencies.
LIVE (needs a local PostgreSQL, e.g. TDW_SCRATCH_PG="psql -h localhost -U postgres"; skipped otherwise): 053's fixture
plus the 024 kind check and auction_events, 053 then 077 applied twice, then: instant once per run and never twice
within an hour, daily unchanged, reminders 3 days and 1 day before (once each, only while that is the sale date,
only for a watched, current auction), the new-sale-date flag and the county-published sold amount.
"""
from __future__ import annotations

import json
import re
import subprocess
import uuid
from pathlib import Path

import pytest

import scratch_pg
import test_migration_053_saved_search_emails as m053

ROOT = Path(__file__).resolve().parents[2]
SQL = (ROOT / "scripts" / "migrations" / "077_alert_hooks.sql").read_text(encoding="utf-8")
APP = (ROOT / "public" / "app.js").read_text(encoding="utf-8")
CORE = (ROOT / "supabase" / "functions" / "_shared" / "saved_search_email_core.js").read_text(encoding="utf-8")
C = m053.code(SQL)
U, P, S = m053.U, m053.P, m053.S


def test_s01_grants_and_no_policy_change():
    assert "revoke all on function public.write_timed_alerts() from public, anon, authenticated;" in C
    assert "grant execute on function public.write_timed_alerts() to service_role;" in C
    for word in ("create policy", "drop policy", "alter policy", "grant select", "grant insert", "grant update",
                 "to anon", "to authenticated"):
        assert word not in C, word
    for f in ("write_timed_alerts", "alert_tellable", "alert_email_due", "claim_saved_search_emails"):
        body = C[C.index(f"create or replace function public.{f}("):]
        assert "security definer set search_path = public" in body[:600], f


def test_s02_the_switch_is_still_053s_and_the_claim_never_reads_a_bidder():
    claim = C[C.index("create or replace function public.claim_saved_search_emails("):]
    assert "if public.saved_search_email_mode() not in ('test', 'on') then return; end if;" in claim
    assert claim.index("saved_search_email_mode()") < claim.index("perform public.write_timed_alerts();")
    assert "winning_bidder_ref" not in C and "outcome_raw = 'auction sold'" in C


def test_s03_the_reminder_kind_is_known_everywhere_it_is_shown():
    assert "'watched_sale_reminder'" in C
    assert "watched_sale_reminder:" in APP                         # ALERT_KIND_LABELS in the app
    assert "watched_sale_reminder" in CORE                         # the e-mail says it in its own words
    assert '<option value="instant"' in APP and "email_frequency" in APP


# ==================== LIVE ====================

EXTRA_FIXTURE = """
alter table public.user_alerts add column if not exists detail text;
alter table public.user_alerts add constraint user_alerts_kind_check check (kind in ('watched_status', 'watched_acquisition',
  'watched_source', 'watched_auction', 'watched_field', 'saved_search_new_match'));
alter table public.properties add column if not exists acreage numeric;
create table public.auction_events (id uuid primary key default gen_random_uuid(), property_id uuid, state text, county text,
  scheduled_sale_date date, outcome text, outcome_raw text, winning_bid numeric, winning_bidder_ref text,
  first_seen_at timestamptz default now());
"""


@pytest.fixture(scope="module")
def db():
    prefix = scratch_pg.prefix()
    if prefix is None:
        pytest.skip("no local PostgreSQL reachable - live layer skipped (static layer still ran)")
    name = f"tdw_mig077_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (m053.FIXTURE, EXTRA_FIXTURE, m053.SQL, SQL, SQL):     # 077 is re-runnable
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True, encoding="utf-8")
            assert r.returncode == 0, r.stderr

        def run(sql: str) -> str:
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=sql, capture_output=True, text=True, encoding="utf-8")
            return ((r.stdout or "") + (r.stderr or "")).strip()
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def reset(db, extra="", frequency="daily"):
    m053.reset(db, f"truncate public.auction_events;\nupdate public.alert_preferences set email_frequency = '{frequency}';\n{extra}")


def claim(db):
    return m053.claim(db)


def new_match(db):
    db(f"insert into public.user_alerts (user_id, kind, property_id, saved_search_id) values ('{U}', 'saved_search_new_match', '{P}', '{S}');")


def test_l00_applied_twice_and_the_old_key_is_gone(db):
    keys = db("select conname from pg_constraint where conrelid = 'public.alert_email_batches'::regclass and contype = 'u' order by 1;")
    assert keys == "alert_email_batches_user_day_slot_key"
    reset(db, frequency="instant")
    assert db("select email_frequency from public.alert_preferences;") == "instant"
    assert "violates check constraint" in db("update public.alert_preferences set email_frequency = 'hourly';")


def test_l01_instant_is_once_per_run_and_never_twice_within_an_hour(db):
    reset(db, frequency="instant")
    rows = claim(db)
    assert len(rows) == 1 and rows[0]["frequency"] == "instant"
    assert db("select slot = 1 + extract(hour from now() at time zone 'utc')::int from public.alert_email_batches;") == "t"
    assert m053.finish(db, rows[0], "sent") == "t"
    new_match(db)
    assert claim(db) == []                                         # the same run, or within the hour
    db("update public.alert_email_batches set created_at = now() - interval '61 minutes', updated_at = now() - interval '61 minutes', slot = 0;")
    again = claim(db)
    assert len(again) == 1 and len(again[0]["items"]) == 1         # a later run: only the new alert
    assert db("select count(*) from public.alert_email_batches;") == "2"


def test_l02_daily_is_still_once_a_day(db):
    reset(db)
    rows = claim(db)
    assert len(rows) == 1 and db("select slot from public.alert_email_batches;") == "0"
    m053.finish(db, rows[0], "sent")
    new_match(db)
    assert claim(db) == []


WATCH = f"""update public.alert_preferences set email_matches = false, email_changes = true;
alter table public.alert_preferences disable trigger user;
update public.alert_preferences set email_changes_since = now() - interval '2 days';
alter table public.alert_preferences enable trigger user;
delete from public.user_alerts;
insert into public.bid_list values ('{U}', '{P}');
"""
TODAY = "(now() at time zone 'America/New_York')::date"


@pytest.mark.parametrize("days,title", [(3, "Sale in 3 days: "), (1, "Sale tomorrow: ")])
def test_l03_a_reminder_3_days_and_1_day_before_once(db, days, title):
    reset(db, WATCH + f"update public.properties set sale_date = {TODAY} + {days}, address = '1 Main St';")
    rows = claim(db)
    assert len(rows) == 1 and rows[0]["changes"] == 1
    it = rows[0]["items"][0]
    assert (it["kind"], it["type"]) == ("watched_sale_reminder", "change")
    got = db("select title || '|' || detail from public.user_alerts;")
    assert got.startswith(title + "1 Main St (Bay, FL)|Sale date: ")
    assert db("set role service_role; select public.write_timed_alerts();") == "0"     # never twice
    assert db("select count(*) from public.user_alerts;") == "1"


@pytest.mark.parametrize("extra,count", [
    ("", 1),
    (f"update public.properties set sale_date = {TODAY} + 2;", 0),                        # not 3 or 1 day before
    ("delete from public.bid_list;", 0),                                                  # not watched
    ("update public.alert_preferences set watch_changes = false;", 0),                    # watchlist alerts off
    ("update public.properties set status = 'closed';", 0),                               # not current
    ("update public.properties set source = 'laft';", 0),                                 # not an auction
])
def test_l04_who_gets_a_reminder(db, extra, count):
    reset(db, WATCH + f"update public.properties set sale_date = {TODAY} + 3;\n" + extra)
    assert db("set role service_role; select public.write_timed_alerts();") == str(count)


def test_l05_a_reminder_is_told_only_while_that_is_the_sale_date(db):
    reset(db, WATCH + f"update public.properties set sale_date = {TODAY} + 3;")
    assert db("set role service_role; select public.write_timed_alerts();") == "1"
    db(f"update public.properties set sale_date = {TODAY} + 10;")
    assert m053.due(db) == 0 and claim(db) == []


def test_l06_new_sale_date_and_the_county_published_sold_amount(db):
    reset(db, f"insert into public.auction_events (state, county, scheduled_sale_date, first_seen_at) values ('FL', 'Bay', current_date + 9, now());")
    it = claim(db)[0]["items"][0]
    assert it["new_sale_date"] is True                              # first seen with this alert, not a day before
    reset(db, f"insert into public.auction_events (state, county, scheduled_sale_date, first_seen_at) values ('FL', 'Bay', current_date + 9, now() - interval '5 days');")
    assert claim(db)[0]["items"][0]["new_sale_date"] is False
    # a watched result: the county's own "Auction Sold" amount, nothing else
    reset(db, WATCH + f"""update public.properties set status = 'closed';
insert into public.property_change_events (id, property_id, kind, field, old_value, new_value) values (7, '{P}', 'result_published', 'result_amount', null, '5000');
insert into public.user_alerts (user_id, kind, property_id, change_event_id) values ('{U}', 'watched_status', '{P}', 7);
insert into public.auction_events (property_id, state, county, outcome, outcome_raw, winning_bid, winning_bidder_ref)
  values ('{P}', 'FL', 'Bay', 'sold', 'Auction Sold', 5000, 'BIDDER-SECRET'), ('{P}', 'FL', 'Bay', 'sold', 'Bidder Walked Away', 9999, null);""")
    rows = claim(db)
    it = rows[0]["items"][0]
    assert float(it["sold_amount"]) == 5000 and "BIDDER-SECRET" not in json.dumps(rows)


def test_l07_customers_cannot_write_reminders(db):
    reset(db)
    for role in ("anon", "authenticated"):
        assert "permission denied" in db(f"set role {role}; select public.write_timed_alerts();"), role


def test_l08_off_writes_nothing(db):
    reset(db, WATCH + f"update public.properties set sale_date = {TODAY} + 3;\nupdate public.app_settings set value = '{{\"mode\": \"off\"}}';")
    assert claim(db) == [] and db("select count(*) from public.user_alerts;") == "0"
