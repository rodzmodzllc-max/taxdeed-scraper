"""Migration 069 (ref_visits): anonymous ref-visit counting stores the ref, the page path and the time only, written by
the record_ref_visit function (070) and read by admins. Static checks; no database needed."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SQL = (ROOT / "scripts" / "migrations" / "069_ref_visits.sql").read_text(encoding="utf-8").lower()


def test_columns_are_only_ref_page_and_time():
    body = SQL.split("create table if not exists public.ref_visits (", 1)[1].split(");", 1)[0]
    cols = [line.strip().split()[0] for line in body.splitlines() if line.strip()]
    assert cols == ["id", "ref", "page", "created_at"]
    for forbidden in ("ip", "user_agent", "user_id", "email", "cookie"):
        assert forbidden not in cols


def test_no_client_can_write_and_only_admins_read():
    assert "revoke all on public.ref_visits from public, anon, authenticated" in SQL
    assert "grant insert" not in SQL.replace("grant select, insert on public.ref_visits to service_role", "")
    assert "using ((select public.is_admin()))" in SQL
    assert "enable row level security" in SQL


def test_boot_js_sends_only_the_ref_and_the_page():
    for p in ("public/boot.js", "boot.js"):
        js = (ROOT / p).read_text(encoding="utf-8")
        assert 'JSON.stringify({ p_ref: ref, p_page: page })' in js
        assert "/rest/v1/rpc/record_ref_visit" in js and 'credentials: "omit"' in js
    assert (ROOT / "public" / "boot.js").read_text(encoding="utf-8") == (ROOT / "boot.js").read_text(encoding="utf-8")


def test_only_the_live_site_sends_the_beacon():
    js = (ROOT / "public" / "boot.js").read_text(encoding="utf-8")
    assert r"taxacq\.com$|^rodz-taxdeeds\.pages\.dev$/.test(location.hostname)" in js
    assert "if (live && " in js


SQL70 = (ROOT / "scripts" / "migrations" / "070_record_ref_visit.sql").read_text(encoding="utf-8").lower()


def test_070_function_inserts_only_ref_and_page_and_validates_both():
    assert "security definer" in SQL70 and "set search_path = public" in SQL70
    assert "insert into public.ref_visits (ref, page) values (v_ref, v_page)" in SQL70
    assert SQL70.count("insert into") == 1 and "select " not in SQL70.split("begin", 1)[1]
    assert "'^[a-z0-9_-]{1,40}$'" in SQL70 and "'^/[a-za-z0-9/_.-]{0,159}$'" in SQL70
    assert "returns void" in SQL70


def test_070_grants_only_execute_and_never_opens_the_table():
    assert "revoke all on function public.record_ref_visit(text, text) from public" in SQL70
    assert "grant execute on function public.record_ref_visit(text, text) to anon, authenticated, service_role" in SQL70
    assert "on public.ref_visits" not in SQL70.replace("insert into public.ref_visits", "")
