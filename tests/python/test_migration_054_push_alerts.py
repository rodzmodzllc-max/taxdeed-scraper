"""Migration 054 (2026-12-07): push notifications.

Static layer: grants, the switch, the workflow, the service worker.
Live layer (needs a local PostgreSQL, as for 053): 053's fixture, 053, then 054
twice; then keys, devices, who is pushed, what, when, and how often.
"""
from __future__ import annotations

import json
import re
import subprocess
import uuid
from pathlib import Path

import pytest
import test_migration_053_saved_search_emails as m53
from test_migration_053_saved_search_emails import ROOT, U, V, S, P, _prefix, ask, code

SQL = (ROOT / "scripts" / "migrations" / "054_push_alerts.sql").read_text(encoding="utf-8")
C = code(SQL)
TABLES = ("push_keys", "push_devices", "push_batches", "push_items")
SIGNED_IN = {"push_device_info", "save_push_device", "remove_push_device", "admin_push_alerts_mode", "admin_set_push_alerts"}
PLAIN = {"push_endpoint_ok", "push_open_until"}                    # read no table
ENDPOINTS = json.loads((ROOT / "tests" / "billing" / "fixtures" / "push_endpoints.json").read_text(encoding="utf-8"))
KEY, PRIV, AUTH = "B" + "x" * 86, "y" * 43, "z" * 22


def test_s01_tables_and_functions_are_closed():
    for t in TABLES:
        assert re.search(rf"alter table public\.{t} +enable row level security", C), t
        assert re.search(rf"revoke all on public\.{t} +from public, anon, authenticated", C), t
    assert "create policy" not in C
    assert re.findall(r"grant ([^;']*) to (anon|authenticated)", C) == [("execute on function public.%s", "authenticated")]      # only the loop below grants
    service, signed_in = (set(re.findall(r"'(\w+)\(", a)) for a in re.findall(r"foreach f in array array\[(.*?)\] loop", C))
    names = set(re.findall(r"create or replace function public\.(\w+)", C)) - {"stamp_alert_push_choices"}
    assert signed_in == SIGNED_IN and service == names - SIGNED_IN
    assert C.count("security definer set search_path = public") == len(names - PLAIN)
    # No function a customer can call takes a user id.
    for f in SIGNED_IN:
        args = re.search(rf"create or replace function public\.{f}\(([^)]*)\)", C).group(1)
        assert "uuid" not in args, f


def test_s02_off_by_default_and_one_switch():
    assert "values ('push_alerts', '{\"mode\": \"off\"}'::jsonb) on conflict (key) do nothing" in C
    wf = (ROOT / ".github" / "workflows" / "push-alerts.yml").read_text(encoding="utf-8")
    assert "vars." not in wf and "secrets." not in wf and "if: github" not in wf and "cancel-in-progress: false" in wf
    assert re.search(r"dry_run:\s+description:.*\s+type: boolean\s+default: true", wf)


def test_s03_no_private_key_is_in_the_repository_or_reaches_the_browser():
    for path in ("public/app.js", "public/sw.js", "public/admin.js"):
        text = (ROOT / path).read_text(encoding="utf-8")
        assert "private_key" not in text and "push_keypair" not in text, path
    info = re.search(r"function public\.push_device_info\(\).*?\$\$;", C).group(0)
    assert "private_key" not in info


# ==================== LIVE ====================

@pytest.fixture(scope="module")
def db():
    prefix = _prefix()
    if prefix is None:
        pytest.skip("no local PostgreSQL reachable - live layer skipped (static layer still ran)")
    name = f"tdw_mig054_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (m53.FIXTURE, m53.SQL, SQL, SQL):
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True, encoding="utf-8")
            assert r.returncode == 0, r.stderr

        def run(sql: str) -> str:
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=sql, capture_output=True, text=True, encoding="utf-8")
            return ((r.stdout or "") + (r.stderr or "")).strip()
        # The clock: the quiet hours are tested by themselves, then held open, so the rest runs at any hour.
        run.applied_mode = run("select value->>'mode' from public.app_settings where key = 'push_alerts';")
        run.hours = run("select string_agg((public.push_open_until(('2026-12-07 ' || h || ':59')::timestamp at time zone 'America/New_York') is not null)::int::text, '' order by h) "
                        "from generate_series(0, 23) h;")
        run.until = run("select public.push_open_until('2026-12-07 13:00-05') = '2026-12-07 21:00-05', public.push_open_until('2026-07-07 08:00-04') = '2026-07-07 21:00-04';")
        hold(run, "now() + interval '1 hour'")
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def hold(db, value):
    assert db(f"create or replace function public.push_open_until(p_at timestamptz default now()) returns timestamptz language sql stable "
              f"set search_path = public as $$ select {value} $$;") == ""


def endpoint(n=1):
    return f"https://fcm.googleapis.com/fcm/send/{n}"


def reset(db, extra="", mode="on"):
    """Push on; U approved, both push types chosen two days ago, one device, one search, one new match."""
    m53.reset(db, f"""insert into public.app_settings (key, value) values ('push_alerts', '{{"mode": "{mode}"}}');
truncate public.push_keys; insert into public.push_keys (public_key, private_key) values ('{KEY}', '{PRIV}');
update public.alert_preferences set email_matches = false, push_matches = true, push_changes = true;
alter table public.alert_preferences disable trigger user;
update public.alert_preferences set push_matches_since = now() - interval '2 days', push_changes_since = now() - interval '2 days';
alter table public.alert_preferences enable trigger user;
insert into public.push_devices (user_id, endpoint, p256dh, auth) values ('{U}', '{endpoint()}', '{KEY}', '{AUTH}');
{extra}""")


def save(db, uid, url, key=KEY, auth=AUTH, role="authenticated"):
    return ask(db, uid, f"select public.save_push_device('{url}', '{key}', '{auth}');", role)


def claim(db):
    return json.loads(db("set role service_role; select coalesce(jsonb_agg(to_jsonb(c)), '[]') from public.claim_push_alerts() c;"))


def finish(db, row, outcome, gone="{}"):
    return db(f"set role service_role; select public.finish_push_alert('{row['batch_id']}', '{outcome}', '{gone}');")


def due(db):
    return json.loads(db("set role service_role; select public.preview_push_alerts();"))["alerts"]


def another_alert(db):
    db(f"insert into public.user_alerts (user_id, kind, property_id, saved_search_id) values ('{U}', 'saved_search_new_match', '{P}', '{S}');")


def test_l00_applying_leaves_it_off_and_the_night_is_quiet(db):
    assert db.applied_mode == "off"
    assert db.hours == "0" * 8 + "1" * 13 + "0" * 3                # 8 AM to 9 PM, US Eastern
    assert db.until == "t|t"                                       # winter and summer time


def test_l01_customers_and_anon_reach_nothing_of_the_tables(db):
    reset(db)
    for role in ("anon", "authenticated"):
        for t in TABLES:
            for q in (f"select * from public.{t}", f"delete from public.{t}", f"insert into public.{t} default values"):
                assert "permission denied" in db(f"set role {role}; {q};"), (role, q)
        for q in ("select * from public.push_keypair()", f"select * from public.store_push_keypair('{KEY}', '{PRIV}')", "select * from public.claim_push_alerts()",
                  "select public.preview_push_alerts()", f"select public.finish_push_alert('{U}', 'sent')", f"select public.push_offered_to('{U}')"):
            assert "permission denied" in db(f"set role {role}; {q};"), (role, q)
    for f in ("push_device_info()", f"save_push_device('{endpoint()}', '{KEY}', '{AUTH}')", f"remove_push_device('{endpoint()}')",
              "admin_push_alerts_mode()", "admin_set_push_alerts('on')"):
        assert "permission denied" in db(f"set role anon; select public.{f};"), f


def test_l02_the_first_key_pair_stays(db):
    reset(db)
    db("truncate public.push_keys;")
    assert db("select count(*) from public.push_keypair();") == "0"
    store = "set role service_role; select * from public.store_push_keypair('{}', '{}');"
    first = db(store.format(KEY, PRIV))
    assert first == f"{KEY}|{PRIV}"
    assert db(store.format("B" + "o" * 86, "o" * 43)) == first     # a second first call gets the stored pair
    assert "duplicate key" in db(f"insert into public.push_keys (public_key, private_key) values ('{KEY}', '{PRIV}');")
    assert "violates check" in db(f"insert into public.push_keys values (false, '{KEY}', '{PRIV}');")


def test_l03_the_app_learns_the_public_key_only_when_push_is_offered(db):
    reset(db)
    info = lambda uid: json.loads(ask(db, uid, "select public.push_device_info();"))
    assert info(U) == {"key": KEY, "devices": 1}
    assert info(V) == {"key": None, "devices": 0}                  # not admitted
    db("update public.app_settings set value = '{\"mode\": \"test\"}' where key = 'push_alerts';")
    assert info(U) == {"key": None, "devices": 1}                  # test: administrators only
    assert save(db, U, endpoint(2)) == "f" and db("select count(*) from public.push_devices;") == "1"
    db(f"update public.profiles set is_admin = true where id = '{U}';")
    assert info(U)["key"] == KEY
    db("update public.app_settings set value = '{\"mode\": \"off\"}' where key = 'push_alerts';")
    assert info(U)["key"] is None
    assert db("set role authenticated; select public.push_device_info()->>'key' is null;") == "t"      # nobody signed in


def test_l04_only_a_browsers_push_address_is_stored(db):
    reset(db)
    q = lambda u: "E'" + u.replace("\\", "\\\\").replace("'", "''").replace("\n", "\\n") + "'"
    for u in ENDPOINTS["good"]:
        assert db(f"select public.push_endpoint_ok({q(u)});") == "t", u
    for u in ENDPOINTS["bad"]:
        assert db(f"select public.push_endpoint_ok({q(u)});") == "f", u
        assert "not a browser push address" in ask(db, U, f"select public.save_push_device({q(u)}, '{KEY}', '{AUTH}');"), u
        assert "violates check" in db(f"insert into public.push_devices (user_id, endpoint, p256dh, auth) values ('{U}', {q(u)}, '{KEY}', '{AUTH}');"), u
    assert db("select public.push_endpoint_ok(null);") == "f"
    assert "violates check" in save(db, U, endpoint(5), key="short")
    assert "violates check" in save(db, U, endpoint(5), auth="short")


def test_l05_a_device_belongs_to_one_account_and_moves(db):
    reset(db, "update public.profiles set approved = true;")
    assert save(db, U, endpoint()) == "t" and db("select count(*) from public.push_devices;") == "1"
    assert save(db, V, endpoint()) == "t"
    assert db("select user_id, count(*) over () from public.push_devices;") == f"{V}|1"
    assert claim(db) == []                                         # U has no device any more
    assert ask(db, U, f"select public.remove_push_device('{endpoint()}');") == "f"         # not U's
    assert ask(db, V, f"select public.remove_push_device('{endpoint()}');") == "t"
    assert db("select count(*) from public.push_devices;") == "0"
    db("update public.profiles set access_revoked_at = now();")
    assert save(db, U, endpoint()) == "f"
    assert db(f"set role authenticated; select public.save_push_device('{endpoint()}', '{KEY}', '{AUTH}');") == "f"


def test_l06_ten_devices_the_eleventh_replaces_the_one_not_seen_for_longest(db):
    reset(db, f"insert into public.push_devices (user_id, endpoint, p256dh, auth, last_seen_at) select '{U}', '{endpoint('n')}' || g, '{KEY}', '{AUTH}', now() - g * interval '1 day' from generate_series(1, 9) g;")
    assert save(db, U, endpoint("new")) == "t"
    assert db("select count(*), count(*) filter (where endpoint like '%/n9'), count(*) filter (where endpoint like '%/new') from public.push_devices;") == "10|0|1"


def test_l07_one_grouped_push_then_never_the_same_alert_again(db):
    reset(db, f"""insert into public.properties (id, source, county) values ('{V}', 'laft', 'Polk');
insert into public.user_alerts (user_id, kind, property_id, saved_search_id) values ('{U}', 'saved_search_new_match', '{V}', '{S}'), ('{U}', 'saved_search_new_match', '{V}', '{S}');
insert into public.bid_list values ('{U}', '{P}');
insert into public.property_change_events (id, property_id, kind, field) values (9001, '{P}', 'sale_date_changed', 'sale_date') on conflict do nothing;
insert into public.user_alerts (user_id, kind, property_id, change_event_id) values ('{U}', 'watched_auction', '{P}', 9001);""")
    rows = claim(db)
    assert len(rows) == 1
    r = rows[0]
    assert (r["matches"], r["changes"], r["place_count"]) == (2, 1, 2)
    assert r["places"] == [{"state": "FL", "county": "Bay"}, {"state": "FL", "county": "Polk"}]
    assert [d["endpoint"] for d in r["devices"]] == [endpoint()]
    assert set(r) == {"batch_id", "send_until", "matches", "changes", "place_count", "places", "devices"}      # no address, name or e-mail
    assert claim(db) == []
    assert finish(db, r, "sent") == "t" and finish(db, r, "failed") == "f"
    db("update public.push_batches set created_at = now() - interval '2 days';")
    assert claim(db) == []


def test_l08_three_hours_apart_and_two_a_day(db):
    reset(db)
    finish(db, claim(db)[0], "sent")
    another_alert(db)
    assert due(db) == 0
    # Two earlier pushes today, long enough ago: no third. (Held at the start of the Eastern day so it works at any hour.)
    day = "date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York'"
    late = db(f"select (now() - ({day}) > interval '3 hours')::int;")
    db(f"update public.push_batches set created_at = {day};")
    assert str(due(db)) == late                                    # one today: a second may go
    db(f"insert into public.push_batches (user_id, status, locked_until, created_at) values ('{U}', 'sent', now(), {day});")
    assert due(db) == 0
    db(f"update public.push_batches set created_at = least({day} - interval '1 second', now() - interval '4 hours');")
    assert due(db) == 1                                            # yesterday's do not count


def test_l09_refused_is_tried_again_later_and_a_lost_run_never(db):
    reset(db)
    finish(db, claim(db)[0], "failed")
    assert claim(db) == []                                         # not in the same run
    db("update public.push_batches set created_at = now() - interval '31 minutes';")
    r = claim(db)
    assert len(r) == 1                                             # its alert was free again
    db("update public.push_batches set locked_until = now() - interval '1 minute', created_at = now() - interval '4 hours' where status = 'sending';")
    assert claim(db) == []
    assert db("select status from public.push_batches where id = '%s';" % r[0]["batch_id"]) == "unknown"
    assert finish(db, r[0], "failed") == "f" and claim(db) == []   # too late to free it


def test_l10_a_dead_address_is_removed_but_only_that_persons(db):
    reset(db, f"insert into public.push_devices (user_id, endpoint, p256dh, auth) values ('{V}', '{endpoint(2)}', '{KEY}', '{AUTH}');")
    r = claim(db)[0]
    ids = db("select string_agg(id::text, ',') from public.push_devices;")
    finish(db, r, "failed", "{%s}" % ids)
    assert db("select user_id from public.push_devices;") == V


@pytest.mark.parametrize("change,count", [
    ("", 1),
    ("update public.alert_preferences set push_matches = false;", 0),
    ("update public.alert_preferences set saved_search_matches = false;", 0),
    ("delete from public.push_devices;", 0),
    ("update public.saved_searches set alerts_enabled = false;", 0),
    ("update public.profiles set access_revoked_at = now();", 0),
    ("update public.profiles set approved = false;", 0),
    ("update auth.users set banned_until = now() + interval '1 day';", 0),
    ("update auth.users set email_confirmed_at = null;", 1),                        # push needs no e-mail address
    ("update public.user_alerts set created_at = now() - interval '37 hours';", 0),
    ("update public.user_alerts set read_at = now();", 0),
    ("update public.properties set status = 'closed';", 0),
    ("update public.properties set publication_status = 'UNREVIEWED';", 0),
    (f"insert into public.hidden values ('{U}', '{P}');", 0),
    ("update public.app_settings set value = '{\"mode\": \"off\"}' where key = 'push_alerts';", 0),
    ("update public.app_settings set value = '{\"mode\": \"test\"}' where key = 'push_alerts';", 0),
    ("update public.app_settings set value = '{\"mode\": \"test\"}' where key = 'push_alerts'; update public.profiles set is_admin = true;", 1),
    ("update public.app_settings set value = '{\"mode\": \"off\"}' where key = 'saved_search_email';", 1),    # the two switches are separate
])
def test_l11_who_and_which(db, change, count):
    reset(db, change)
    assert due(db) == count
    assert len(claim(db)) == count


def test_l12_nothing_in_the_quiet_hours(db):
    reset(db)
    try:
        hold(db, "null::timestamptz")
        assert claim(db) == [] and db("select count(*) from public.push_batches;") == "0"
        assert json.loads(db("select public.preview_push_alerts();"))["quiet_hours"] is True
    finally:
        hold(db, "now() + interval '1 hour'")
    assert len(claim(db)) == 1


def test_l13_the_choice_is_off_by_default_and_its_time_is_the_servers(db):
    reset(db, f"insert into public.alert_preferences (user_id) values ('{V}');")
    assert db(f"select push_matches, push_changes from public.alert_preferences where user_id = '{V}';") == "f|f"
    db(f"update public.alert_preferences set push_matches = true, push_matches_since = '2020-01-01' where user_id = '{V}';")
    assert db(f"select push_matches_since > now() - interval '1 minute' from public.alert_preferences where user_id = '{V}';") == "t"
    db(f"update public.alert_preferences set saved_search_matches = false where user_id = '{V}';")
    assert db(f"select push_matches, push_matches_since is null from public.alert_preferences where user_id = '{V}';") == "f|t"


def test_l14_only_an_administrator_reads_or_sets_the_mode(db):
    reset(db, f"update public.profiles set is_admin = true where id = '{V}';", mode="off")
    assert ask(db, U, "select public.admin_push_alerts_mode() is null;") == "t"
    assert "administrators only" in ask(db, U, "select public.admin_set_push_alerts('on');")
    for m in ("test", "on", "off"):
        assert ask(db, V, f"select public.admin_set_push_alerts('{m}');") == m == ask(db, V, "select public.admin_push_alerts_mode();")
    for bad in ("'ON'", "null"):
        assert "off, test or on" in ask(db, V, f"select public.admin_set_push_alerts({bad});")


def test_l15_deleting_the_account_removes_its_devices_and_pushes(db):
    reset(db)
    claim(db)
    db(f"delete from auth.users where id = '{U}';")
    assert db(" union all ".join(f"select count(*) from public.{t}" for t in TABLES[1:]) + ";").split() == ["0"] * 3
