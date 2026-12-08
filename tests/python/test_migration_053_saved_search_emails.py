"""Migration 053 (2026-12-07): alert e-mails, by type, daily or weekly.

Static layer: grants, the one switch in the database, the workflow.
Live layer (needs a local PostgreSQL, e.g. TDW_SCRATCH_PG): a minimal auth +
024 fixture, 053 applied twice, then who is e-mailed, what, how often, and
what happens when a run stops half way.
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
SQL = (ROOT / "scripts" / "migrations" / "053_saved_search_emails.sql").read_text(encoding="utf-8")


def code(sql: str) -> str:
    return re.sub(r"\s+", " ", " ".join(ln.split("--", 1)[0] for ln in sql.splitlines())).lower().strip()


C = code(SQL)
TABLES = ("alert_email_tokens", "alert_email_batches", "alert_email_items")
SIGNED_IN = ("saved_search_email_offered()", "admin_saved_search_email_mode()", "admin_set_saved_search_email(text)")


def test_s01_tables_and_functions_are_for_the_service_role_only():
    for t in TABLES:
        assert re.search(rf"alter table public\.{t} +enable row level security", C), t
        assert re.search(rf"revoke all on public\.{t} +from public, anon, authenticated", C), t
    assert "create policy" not in C
    names = set(re.findall(r"create or replace function public\.(\w+)", C)) - {"stamp_alert_email_choices"}
    listed = set(re.findall(r"'(\w+)\([a-z, ]*\)'", C))
    assert names - listed == {f.split("(")[0] for f in SIGNED_IN}
    assert C.count("security definer set search_path = public") == len(names - {"alert_week_start"})     # that one reads no table
    # The only grants to a customer role: one question about oneself, and two that check is_admin().
    assert sorted(re.findall(r"grant ([^;]*) to (?:anon|authenticated)[^;]*;", C)) == sorted(f"execute on function public.{f}" for f in SIGNED_IN)
    for f in SIGNED_IN:
        assert f"revoke all on function public.{f} from public, anon, authenticated" in C, f
    assert not re.search(r"(grant|policy)[^;]*app_settings", C)


def test_s02_there_is_one_switch_and_it_is_in_the_database():
    assert "values ('saved_search_email', '{\"mode\": \"off\"}'::jsonb) on conflict (key) do nothing" in C
    for path in ("config.js", "public/app.js", "tests/config.js", ".github/workflows/saved-search-email.yml",
                 "supabase/functions/saved-search-email/index.ts", "supabase/functions/_shared/saved_search_email_core.js"):
        text = (ROOT / path).read_text(encoding="utf-8")
        assert "savedSearchEmail" not in text and "SAVED_SEARCH_EMAIL" not in text, path
    wf = (ROOT / ".github" / "workflows" / "saved-search-email.yml").read_text(encoding="utf-8")
    assert "vars." not in wf and "if: github" not in wf          # off means: the database hands out nobody
    assert re.search(r"dry_run:\s+description:.*\s+type: boolean\s+default: true", wf)
    assert "secrets." not in wf and "cancel-in-progress: false" in wf


def test_s03_the_app_offers_nothing_unless_the_database_says_so():
    app = (ROOT / "public" / "app.js").read_text(encoding="utf-8")
    assert 'sb.rpc("saved_search_email_offered")' in app and "!error && data === true" in app
    assert "E-mail alerts are not available yet" in app and "; alerts appear here only" in app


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
grant usage on schema auth to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
create table auth.users (id uuid primary key, email varchar(255), email_confirmed_at timestamptz default now(),
  banned_until timestamptz, deleted_at timestamptz);
create table public.profiles (id uuid primary key references auth.users(id) on delete cascade, approved boolean not null default false,
  is_admin boolean not null default false, trial_ends_at timestamptz, access_revoked_at timestamptz);
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as
  $$ select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $$;
create table public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
create table public.properties (id uuid primary key default gen_random_uuid(), state text default 'FL', county text default 'Bay',
  source text not null, source_id text, harvester_source text, status text default 'active', delisted_at timestamptz,
  publication_status text, last_seen_at timestamptz default now(), sale_date date, address text, parcel text, case_no text,
  certificate_no text, bid numeric, min_bid numeric, purchase_amount numeric, purchase_amount_kind text, otc_provenance jsonb,
  inventory_type text, list_as_of date, url_auction text, purchase_url text, list_url text, document_url text);
create table public.hidden (user_id uuid, property_id uuid);
create table public.property_change_events (id bigserial primary key, property_id uuid, kind text, field text, old_value text, new_value text);
create table public.bid_list (user_id uuid references auth.users(id) on delete cascade, property_id uuid references public.properties(id) on delete cascade,
  primary key (user_id, property_id));
create table public.saved_searches (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade,
  name text, alerts_enabled boolean not null default true);
create table public.alert_preferences (user_id uuid primary key references auth.users(id) on delete cascade,
  watch_changes boolean not null default true, saved_search_matches boolean not null default true,
  email_enabled boolean not null default false, updated_at timestamptz not null default now());
create table public.user_alerts (id bigserial primary key, user_id uuid references auth.users(id) on delete cascade, kind text,
  property_id uuid references public.properties(id) on delete cascade, saved_search_id uuid references public.saved_searches(id) on delete cascade,
  change_event_id bigint, title text default 't', created_at timestamptz not null default now(), read_at timestamptz);
"""
U = "00000000-0000-0000-0000-00000000000a"
V = "00000000-0000-0000-0000-00000000000b"
S = "10000000-0000-0000-0000-00000000000a"
P = "20000000-0000-0000-0000-00000000000a"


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
    name = f"tdw_mig053_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (FIXTURE, SQL, SQL):
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True, encoding="utf-8")
            assert r.returncode == 0, r.stderr

        def run(sql: str) -> str:
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=sql, capture_output=True, text=True, encoding="utf-8")
            return ((r.stdout or "") + (r.stderr or "")).strip()
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def reset(db, extra="", mode='{"mode": "on"}'):
    """The switch on; one approved person (U) who turned e-mails on two days ago, one search, one listing, one alert."""
    out = db(f"""set client_min_messages = warning;
truncate auth.users, public.properties, public.app_settings, public.hidden cascade;
{f"insert into public.app_settings (key, value) values ('saved_search_email', '{mode}');" if mode else ""}
insert into auth.users (id, email) values ('{U}', 'u@example.com'), ('{V}', 'v@example.com');
insert into public.profiles (id, approved) values ('{U}', true), ('{V}', false);
insert into public.alert_preferences (user_id, email_matches) values ('{U}', true);
alter table public.alert_preferences disable trigger user;
update public.alert_preferences set email_matches_since = now() - interval '2 days';
alter table public.alert_preferences enable trigger user;
insert into public.saved_searches (id, user_id, name) values ('{S}', '{U}', 'Bay');
insert into public.properties (id, source, sale_date, bid) values ('{P}', 'auction', current_date + 9, 100);
insert into public.user_alerts (user_id, kind, property_id, saved_search_id) values ('{U}', 'saved_search_new_match', '{P}', '{S}');
{extra}""")
    assert out == "", out


def claim(db):
    """[{batch_id, attempt, email, token, total, items}] - as the service role."""
    out = db("set role service_role; select coalesce(jsonb_agg(to_jsonb(c)), '[]') from public.claim_saved_search_emails() c;")
    return json.loads(out)


def finish(db, row, outcome, maybe="false"):
    return db(f"set role service_role; select public.finish_saved_search_email('{row['batch_id']}', {row['attempt']}, '{outcome}', 'm', 'E', {maybe});")


def ask(db, uid, sql, role="authenticated"):
    return db(f"set role {role}; set request.uid = '{uid}'; {sql}")


def due(db):
    return json.loads(db("set role service_role; select public.preview_saved_search_emails();"))["alerts"]


def test_l00_applying_the_file_leaves_it_off(db):
    # The fixture applied 053 twice and nothing else has touched the setting yet.
    assert db("select value->>'mode' from public.app_settings where key = 'saved_search_email';") == "off"
    assert db("select public.saved_search_email_mode();") == "off"


def test_l01_customers_and_anon_reach_nothing(db):
    reset(db)
    for f in SIGNED_IN:
        assert "permission denied" in db(f"set role anon; select public.{f.replace('text', chr(39) + 'on' + chr(39))};"), f
    assert "permission denied" in db("set role authenticated; select * from public.app_settings;")
    assert "permission denied" in db("set role authenticated; update public.app_settings set value = '{\"mode\": \"on\"}';")
    assert "permission denied" in db("set role authenticated; select public.saved_search_email_mode();")
    for role in ("anon", "authenticated"):
        for q in (*(f"select * from public.{t}" for t in TABLES), "select public.preview_saved_search_emails()",
                  "select * from public.claim_saved_search_emails()", "select * from public.alert_email_recipients()",
                  f"select public.unsubscribe_saved_search_emails('{U}')", f"select public.alert_email_visible('{P}', '{U}')",
                  f"select public.finish_saved_search_email('{U}', 1, 'sent')"):
            assert "permission denied" in db(f"set role {role}; {q};"), (role, q)


def test_l02_one_email_a_day_and_no_alert_twice(db):
    reset(db)
    assert due(db) == 1
    rows = claim(db)
    assert [(r["email"], r["attempt"], r["total"]) for r in rows] == [("u@example.com", 1, 1)]
    assert rows[0]["items"][0]["search"] == "Bay" and rows[0]["items"][0]["registration_deadline"] is None
    assert claim(db) == []                                    # a second run while the first is sending
    assert finish(db, rows[0], "sent") == "t"
    assert finish(db, rows[0], "sent") == "f"                 # recorded once
    db(f"insert into public.user_alerts (user_id, kind, property_id, saved_search_id) values ('{U}', 'saved_search_new_match', '{P}', '{S}');")
    assert due(db) == 0 and claim(db) == []                   # a new alert waits for tomorrow
    db("update public.alert_email_batches set send_day = send_day - 1, created_at = now() - interval '24 hours', updated_at = now() - interval '24 hours';")
    again = claim(db)
    assert len(again) == 1 and len(again[0]["items"]) == 1    # only the new alert
    assert again[0]["items"][0]["alert_id"] != rows[0]["items"][0]["alert_id"]
    assert again[0]["token"] == rows[0]["token"]


def test_l03_a_run_that_stopped_is_resumed_with_the_same_batch(db):
    reset(db)
    first = claim(db)[0]
    db("update public.alert_email_batches set locked_until = now() - interval '1 minute';")
    second = claim(db)[0]
    assert second["batch_id"] == first["batch_id"] and second["attempt"] == 2
    assert finish(db, first, "failed") == "f"                 # the stopped run cannot overwrite the new one
    assert finish(db, second, "failed") == "t"
    # It may have been delivered the first time: never released, even after the retry window.
    db("update public.alert_email_batches set send_day = send_day - 1, created_at = now() - interval '30 hours', updated_at = now() - interval '30 hours';")
    assert claim(db) == []
    assert db("select status from public.alert_email_batches;") == "unknown"
    assert due(db) == 0


def test_l04_a_refused_email_is_retried_then_its_alerts_go_into_the_next_one(db):
    reset(db)
    r = claim(db)[0]
    finish(db, r, "failed")
    assert claim(db) == []                                    # not before the pause is over
    db("update public.alert_email_batches set next_attempt_at = now();")
    assert claim(db)[0]["batch_id"] == r["batch_id"]
    db("update public.alert_email_batches set status = 'failed', next_attempt_at = now(), send_day = send_day - 1, "
       "created_at = now() - interval '30 hours', updated_at = now() - interval '30 hours';")
    new = claim(db)
    assert len(new) == 1 and new[0]["batch_id"] != r["batch_id"]
    assert new[0]["items"][0]["alert_id"] == r["items"][0]["alert_id"]


@pytest.mark.parametrize("change,count", [
    ("", 1),
    ("update public.alert_preferences set email_matches = false;", 0),
    ("update public.alert_preferences set email_changes = true;", 1),
    ("update public.alert_preferences set saved_search_matches = false;", 0),
    ("delete from public.alert_preferences;", 0),
    ("update public.saved_searches set alerts_enabled = false;", 0),
    ("update public.profiles set access_revoked_at = now();", 0),
    ("update public.profiles set approved = false;", 0),
    ("update public.profiles set approved = false, trial_ends_at = now() - interval '1 hour';", 0),
    ("update public.profiles set approved = false, trial_ends_at = now() + interval '1 hour';", 1),
    ("update public.profiles set approved = false; insert into public.app_settings (key, value) values ('open_access', '{\"enabled\": true}');", 1),
    ("update public.profiles set access_revoked_at = now(); insert into public.app_settings (key, value) values ('open_access', '{\"enabled\": true}');", 0),
    ("update auth.users set email_confirmed_at = null;", 0),
    ("update auth.users set banned_until = now() + interval '1 day';", 0),
    ("update public.user_alerts set kind = 'watched_status';", 0),
    ("update public.user_alerts set created_at = now() - interval '3 days';", 0),
    ("update public.properties set status = 'closed';", 0),
    ("update public.properties set delisted_at = now();", 0),
    ("update public.properties set publication_status = 'UNREVIEWED';", 0),
    ("update public.properties set publication_status = 'APPROVED';", 1),
    ("update public.properties set sale_date = current_date - 1;", 0),
    ("update public.properties set sale_date = null;", 0),
    ("update public.properties set source = 'laft', sale_date = null, last_seen_at = now() - interval '8 days';", 0),
    ("update public.properties set source = 'laft', sale_date = null;", 1),
    ("update public.properties set source = 'laft', source_id = 'mi_detroit_landbank_lots';", 0),
    ("update public.properties set last_seen_at = now() - interval '3 days'; insert into public.properties (source, sale_date) values ('auction', current_date);", 0),
    (f"insert into public.hidden values ('{U}', '{P}');", 0),
    (f"insert into public.hidden values ('{V}', '{P}');", 1),
])
def test_l05_who_and_which_listings(db, change, count):
    reset(db, change)
    assert due(db) == count
    assert len(claim(db)) == count


def test_l06_publication_state_is_required_once_the_column_exists(db):
    reset(db)
    try:
        db("alter table public.properties add column publication_state text, add column registration_deadline date;")
        assert due(db) == 0
        db("update public.properties set publication_state = 'CUSTOMER_PUBLISHED', registration_deadline = '2027-01-02';")
        assert due(db) == 1
        assert claim(db)[0]["items"][0]["registration_deadline"] == "2027-01-02"
    finally:
        db("alter table public.properties drop column publication_state, drop column registration_deadline;")


def test_l07_the_opt_in_time_is_the_servers_per_type_and_survives_other_changes(db):
    reset(db, f"insert into public.alert_preferences (user_id, email_matches, email_matches_since) values ('{V}', true, '2020-01-01');")
    assert db(f"select email_matches_since > now() - interval '1 minute' from public.alert_preferences where user_id = '{V}';") == "t"
    db("update public.alert_preferences set email_changes = true, email_matches_since = '2020-01-01';")
    assert db(f"select email_matches_since between now() - interval '49 hours' and now() - interval '47 hours', "
              f"email_changes_since > now() - interval '1 minute' from public.alert_preferences where user_id = '{U}';") == "t|t"
    db("update public.alert_preferences set email_matches = false;")
    assert db("select count(email_matches_since), count(email_changes_since), bool_and(email_enabled) from public.alert_preferences;") == "0|2|t"
    db("update public.alert_preferences set email_matches = true;")
    assert due(db) == 0                                       # an alert from before the new opt-in is not sent


def test_l07b_a_type_without_its_in_app_alert_has_no_email_and_the_old_flag_is_no_consent(db):
    reset(db)
    db("update public.alert_preferences set email_changes = true, saved_search_matches = false;")
    assert db("select email_matches, email_changes, email_enabled from public.alert_preferences;") == "f|t|t"
    db("update public.alert_preferences set saved_search_matches = true, watch_changes = false;")
    assert db("select email_matches, email_changes, email_enabled from public.alert_preferences;") == "f|f|f"   # asked again, never silently back
    db("update public.alert_preferences set email_enabled = true;")                                             # an old open tab
    assert db("select email_matches, email_changes, email_enabled from public.alert_preferences;") == "f|f|f"
    assert "email_frequency_check" in db("update public.alert_preferences set email_frequency = 'hourly';")


def test_l08_unsubscribe_by_token_is_repeatable_and_stops_a_retry(db):
    reset(db, "update public.alert_preferences set email_changes = true;")
    r = claim(db)[0]
    finish(db, r, "failed")
    unsub = "set role service_role; select public.unsubscribe_saved_search_emails('{}');"
    assert db(unsub.format(uuid.uuid4())) == "f"
    assert db(unsub.format(r["token"])) == "t" and db(unsub.format(r["token"])) == "t"
    assert db("select email_enabled, email_matches, email_changes, saved_search_matches from public.alert_preferences;") == "f|f|f|t"
    db("update public.alert_email_batches set next_attempt_at = now();")
    assert claim(db) == []
    assert db("select status from public.alert_email_batches;") == "skipped"


def test_l09_a_listing_gone_between_two_attempts_is_not_shown(db):
    reset(db, f"""insert into public.properties (id, source) values ('{V}', 'laft');
insert into public.user_alerts (user_id, kind, property_id, saved_search_id) values ('{U}', 'saved_search_new_match', '{V}', '{S}');""")
    r = claim(db)[0]
    assert r["total"] == 2
    finish(db, r, "failed")
    db(f"update public.alert_email_batches set next_attempt_at = now(); update public.properties set status = 'closed' where id = '{P}';")
    r2 = claim(db)[0]
    assert r2["total"] == 1 and [i["property_id"] for i in r2["items"]] == [V]


def test_l10_deleting_the_account_removes_everything(db):
    reset(db)
    claim(db)
    db(f"delete from auth.users where id = '{U}';")
    assert db(" union all ".join(f"select count(*) from public.{t}" for t in TABLES) + ";").split() == ["0", "0", "0"]


@pytest.mark.parametrize("value", [None, "{}", "null", '"on"', "true", '["on"]', '{"mode": "off"}', '{"mode": "ON"}', '{"mode": "on "}',
                                   '{"mode": true}', '{"mode": null}', '{"mode": ["on"]}', '{"enabled": true}'])
def test_l11_anything_but_test_or_on_is_off_and_writes_nothing(db, value):
    reset(db, "update public.profiles set is_admin = true;", mode=value)
    assert db("select public.saved_search_email_mode();") == "off"
    assert ask(db, U, "select public.saved_search_email_offered();") == "f"
    assert json.loads(db("set role service_role; select public.preview_saved_search_emails();")) == {"sending": "off", "people": 0, "alerts": 0, "listings": 0}
    assert claim(db) == []
    assert db(" union all ".join(f"select count(*) from public.{t}" for t in TABLES) + ";").split() == ["0", "0", "0"]


def second_person(db):
    """V: approved, opted in two days ago, with a search and an alert of its own."""
    assert db(f"""set client_min_messages = warning; update public.profiles set approved = true;
insert into public.alert_preferences (user_id, email_matches) values ('{V}', true);
alter table public.alert_preferences disable trigger user;
update public.alert_preferences set email_matches_since = now() - interval '2 days';
alter table public.alert_preferences enable trigger user;
insert into public.saved_searches (id, user_id, name) values ('{V}', '{V}', 'Mine');
insert into public.user_alerts (user_id, kind, property_id, saved_search_id) values ('{V}', 'saved_search_new_match', '{P}', '{V}');""") == ""


def test_l12_test_mode_reaches_administrators_only_and_on_everybody(db):
    reset(db, mode='{"mode": "test"}')
    second_person(db)
    assert due(db) == 0 and claim(db) == []                   # nobody is an administrator
    assert ask(db, U, "select public.saved_search_email_offered();") == "f"
    db(f"update public.profiles set is_admin = true where id = '{U}';")
    assert [ask(db, u, "select public.saved_search_email_offered();") for u in (U, V)] == ["t", "f"]
    assert [r["email"] for r in claim(db)] == ["u@example.com"]
    db("update public.app_settings set value = '{\"mode\": \"on\"}' where key = 'saved_search_email';")
    assert [ask(db, u, "select public.saved_search_email_offered();") for u in (U, V, uuid.uuid4())] == ["t", "t", "f"]
    assert [r["email"] for r in claim(db)] == ["v@example.com"]


def test_l13_turning_it_off_stops_a_retry_and_test_drops_a_customers(db):
    reset(db)
    r = claim(db)[0]
    finish(db, r, "failed")
    db("update public.alert_email_batches set next_attempt_at = now();")
    setting = "update public.app_settings set value = '{{\"mode\": \"{}\"}}' where key = 'saved_search_email';"
    db(setting.format("off"))
    assert claim(db) == []
    assert db("select status, attempts from public.alert_email_batches;") == "failed|1"
    db(setting.format("test"))
    assert claim(db) == []                                    # U is not an administrator
    assert db("select status from public.alert_email_batches;") == "skipped"


def test_l14_only_an_administrator_reads_or_sets_the_mode(db):
    reset(db, f"update public.profiles set is_admin = true where id = '{V}';", mode=None)
    assert ask(db, U, "select public.admin_saved_search_email_mode() is null;") == "t"
    assert "administrators only" in ask(db, U, "select public.admin_set_saved_search_email('on');")
    assert "administrators only" in db("set role authenticated; select public.admin_set_saved_search_email('on');")
    assert db("select public.saved_search_email_mode();") == "off"
    assert ask(db, V, "select public.admin_saved_search_email_mode();") == "off"
    for mode in ("test", "on", "off"):
        assert ask(db, V, f"select public.admin_set_saved_search_email('{mode}');") == mode
        assert ask(db, V, "select public.admin_saved_search_email_mode();") == mode
    for bad in ("'ON'", "'yes'", "null"):
        assert "off, test or on" in ask(db, V, f"select public.admin_set_saved_search_email({bad});")
    assert db("select public.saved_search_email_mode();") == "off"


# ---------------- watchlist changes ----------------

def watch(db, event="sale_date_changed", field="sale_date", kind="watched_auction", extra=""):
    """U gets watchlist changes by e-mail (and no matches), watches P, and one change was recorded."""
    reset(db, f"""delete from public.user_alerts;
update public.alert_preferences set email_matches = false, email_changes = true;
alter table public.alert_preferences disable trigger user;
update public.alert_preferences set email_changes_since = now() - interval '2 days';
alter table public.alert_preferences enable trigger user;
truncate public.property_change_events;
insert into public.bid_list values ('{U}', '{P}');
insert into public.property_change_events (id, property_id, kind, field, old_value, new_value) values (7, '{P}', '{event}', '{field}', 'a', 'b');
insert into public.user_alerts (user_id, kind, property_id, change_event_id) values ('{U}', '{kind}', '{P}', 7);
{extra}""")


def test_l15_a_change_is_mailed_with_what_was_recorded_and_counted_apart(db):
    watch(db)
    r = claim(db)[0]
    assert (r["total"], r["changes"], r["frequency"]) == (0, 1, "daily")
    it = r["items"][0]
    assert (it["type"], it["event"], it["field"], it["old"], it["new"], it["search"]) == ("change", "sale_date_changed", "sale_date", "a", "b", None)


def test_l15b_every_kind_the_detector_writes_is_known_here():
    det = (ROOT / "scripts" / "detect_property_changes.py").read_text(encoding="utf-8")
    written = set(re.findall(r'"(watched_\w+)"', det))
    assert written == set(re.findall(r"'(watched_\w+)'", C)) and len(written) == 5
    assert 'watchers[str(w["property_id"])]' in det and "bid_list?select=user_id,property_id" in det      # the watchlist, not favourites


CLOSED = "update public.properties set status = 'closed';"


@pytest.mark.parametrize("event,extra,count", [
    ("sale_date_changed", "", 1),
    ("sale_date_changed", "delete from public.bid_list;", 0),                      # no longer watched
    ("sale_date_changed", "update public.alert_preferences set watch_changes = false;", 0),
    ("sale_date_changed", "update public.alert_preferences set email_changes = false, email_matches = true;", 0),
    ("sale_date_changed", CLOSED, 0),                                              # the statement is about a current listing
    ("sale_date_changed", "update public.properties set publication_status = 'UNREVIEWED';", 0),
    ("removed", "", 0),                                                            # it is on the list again
    ("removed", CLOSED, 1),
    ("removed", CLOSED + "update public.properties set publication_status = 'UNREVIEWED';", 0),
    ("removed", CLOSED + f"insert into public.hidden values ('{U}', '{P}');", 0),
    ("result_published", CLOSED, 1),
    ("reactivated", "", 1),
    ("sale_date_changed", "update public.user_alerts set change_event_id = null;", 0),
])
def test_l16_which_changes_may_be_told(db, event, extra, count):
    watch(db, event=event, extra=extra)
    assert due(db) == count
    assert len(claim(db)) == count


def test_l17_both_types_go_into_one_email(db):
    watch(db, extra=f"""update public.alert_preferences set email_matches = true;
alter table public.alert_preferences disable trigger user;
update public.alert_preferences set email_matches_since = now() - interval '2 days';
alter table public.alert_preferences enable trigger user;
insert into public.user_alerts (user_id, kind, property_id, saved_search_id) values ('{U}', 'saved_search_new_match', '{P}', '{S}');""")
    rows = claim(db)
    assert len(rows) == 1 and (rows[0]["total"], rows[0]["changes"]) == (1, 1)
    assert sorted(i["type"] for i in rows[0]["items"]) == ["change", "match"]
    # A type turned off between two attempts is left out of the retry.
    finish(db, rows[0], "failed")
    db("update public.alert_email_batches set next_attempt_at = now(); update public.alert_preferences set email_changes = false;")
    again = claim(db)[0]
    assert (again["total"], again["changes"]) == (1, 0) and [i["type"] for i in again["items"]] == ["match"]


# ---------------- weekly ----------------

def weekly(db, at):
    """Weekly; opted in 20 days ago; the one alert was written at this time."""
    reset(db, f"""update public.alert_preferences set email_frequency = 'weekly';
alter table public.alert_preferences disable trigger user;
update public.alert_preferences set email_matches_since = now() - interval '20 days';
alter table public.alert_preferences enable trigger user;
update public.user_alerts set created_at = {at};""")


def test_l18_weekly_holds_what_came_before_monday_and_goes_once_a_week(db):
    assert db("select extract(isodow from public.alert_week_start() at time zone 'America/New_York'), "
              "extract(hour from public.alert_week_start() at time zone 'America/New_York'), "
              "now() - public.alert_week_start() between interval '0' and interval '7 days 1 hour';") == "1|0|t"
    weekly(db, "public.alert_week_start()")                                        # this week's: waits for next Monday
    assert due(db) == 0
    db("update public.alert_preferences set email_frequency = 'daily';")
    assert due(db) == 1
    weekly(db, "public.alert_week_start() - interval '1 hour'")
    r = claim(db)[0]
    assert r["frequency"] == "weekly"
    finish(db, r, "sent")
    # Later the same week another older alert appears due: no second e-mail. A week later it goes.
    db(f"""insert into public.user_alerts (user_id, kind, property_id, saved_search_id, created_at)
 values ('{U}', 'saved_search_new_match', '{P}', '{S}', public.alert_week_start() - interval '1 minute');
update public.alert_email_batches set send_day = send_day - 3, created_at = now() - interval '3 days', updated_at = public.alert_week_start();""")
    assert due(db) == 0
    db("update public.alert_email_batches set updated_at = public.alert_week_start() - interval '1 second';")
    expected = db("select (now() - public.alert_week_start() > interval '20 hours')::int;")     # on a Monday the 20-hour rule still holds
    assert str(due(db)) == expected
    weekly(db, "now() - interval '15 days'")
    assert due(db) == 0
