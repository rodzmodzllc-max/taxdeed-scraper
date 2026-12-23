"""Migration 069 (ref_visits): anonymous ref-visit counting stores the ref, the page path and the time only, written by
the service role and read by admins. Static checks; no database needed."""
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
        assert 'JSON.stringify({ ref: ref, page: page })' in js
        assert "/functions/v1/ref-visit" in js
    assert (ROOT / "public" / "boot.js").read_text(encoding="utf-8") == (ROOT / "boot.js").read_text(encoding="utf-8")


def test_only_the_live_site_sends_the_beacon():
    js = (ROOT / "public" / "boot.js").read_text(encoding="utf-8")
    assert r"taxacq\.com$|^rodz-taxdeeds\.pages\.dev$/.test(location.hostname)" in js
    assert "if (live && " in js
