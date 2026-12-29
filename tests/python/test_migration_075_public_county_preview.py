"""Migration 075 (2026-12-29): "See listings before you sign up" - the signed-out county preview.

STATIC: the snapshot (public_preview_rows) holds only safe columns and is never granted to anon / authenticated;
get_public_preview() / get_public_preview_counties() are SECURITY DEFINER with a pinned search_path, executable by
anon, return only the safe columns (never parcel, case, owner, address, coordinates, photo or a link), carry the
customer-publication rules of 039 / 040, cap a county at 12 cards with no pagination parameter; refresh is
service_role only. The test stub mirrors the same columns, and the app feature-detects the function.
LIVE (needs a local PostgreSQL, e.g. TDW_SCRATCH_PG="psql -h localhost -U postgres"; skipped otherwise): applied
twice to a scratch database with a minimal properties table, anon reads the preview and the county list, never the
snapshot, a blocked / stale / passed / homestead row never shows, and a closed row drops out before a refresh.
"""
from __future__ import annotations

import re
import subprocess
import uuid
from pathlib import Path

import pytest

import scratch_pg

ROOT = Path(__file__).resolve().parents[2]
SQL = (ROOT / "scripts" / "migrations" / "075_public_county_preview.sql").read_text(encoding="utf-8")
STUB = (ROOT / "tests" / "vendor" / "supabase-stub.js").read_text(encoding="utf-8")
APP = (ROOT / "public" / "app.js").read_text(encoding="utf-8")
PUBLISH = (ROOT / "scripts" / "publish_public_listings.py").read_text(encoding="utf-8")

PREVIEW_COLUMNS = ["ledger", "state", "county", "sale_date", "availability", "amount", "amount_kind",
                   "acreage", "land_use", "total_count"]
COUNTY_COLUMNS = ["state", "county", "listings"]
SNAPSHOT_COLUMNS = ["id", "state", "county", "source", "sale_date", "availability", "amount", "amount_kind",
                    "acreage", "land_use", "last_seen_at", "listed_after_due", "showable"]
FORBIDDEN = ["address", "parcel", "case_no", "certificate_no", "owner", "owner_name", "latitude", "longitude",
             "photo_url", "photo_source", "url", "url_auction", "url_appraiser", "url_taxcoll", "url_title", "url_zillow",
             "url_streetview", "list_url", "document_url", "purchase_url", "legal_desc", "otc_provenance",
             "field_provenance", "assessed", "market", "land_value", "taxable_value", "improvement_value",
             "last_sale_price", "city", "geom", "boundary", "preview_id"]


def code() -> str:
    """The SQL without comments, lower-cased, whitespace collapsed."""
    return re.sub(r"\s+", " ", " ".join(ln.split("--", 1)[0] for ln in SQL.splitlines())).lower().strip()


def function_body(name: str) -> str:
    c = code()
    start = c.index(f"create or replace function public.{name}(")
    return c[start:c.index("$$;", start)]


def returns_columns(name: str) -> list[str]:
    m = re.search(r"returns table\((.*?)\)\s*language", function_body(name))
    assert m, name
    return [x.strip().split(" ")[0] for x in m.group(1).split(",")]


def snapshot_select() -> str:
    c = code()
    m = re.search(r"create materialized view if not exists public\.public_preview_rows as select (.*?) from public\.properties p", c)
    assert m, "snapshot select list not found"
    return m.group(1)


def top_level_items(sel: str) -> list[str]:
    """Split a select list on the commas outside parentheses and quotes."""
    out, depth, quoted, cur = [], 0, False, ""
    for ch in sel:
        if ch == "'":
            quoted = not quoted
        elif not quoted and ch == "(":
            depth += 1
        elif not quoted and ch == ")":
            depth -= 1
        elif not quoted and ch == "," and depth == 0:
            out.append(cur)
            cur = ""
            continue
        cur += ch
    return out + [cur]


def test_definer_functions_with_pinned_search_path():
    for name in ("get_public_preview", "get_public_preview_counties", "refresh_public_preview"):
        body = function_body(name)
        assert "security definer" in body and "security invoker" not in body, name
        assert "set search_path = public, pg_temp" in body, name
    assert "create or replace function public.get_public_preview(p_state text, p_county text)" in code()
    assert "create or replace function public.get_public_preview_counties()" in code()


def test_no_pagination_parameter_and_a_fixed_cap_of_12():
    sig = re.search(r"function public\.get_public_preview\((.*?)\)", code()).group(1)
    assert sig == "p_state text, p_county text"
    for word in ("limit", "offset", "page"):
        assert word not in sig
    body = function_body("get_public_preview")
    assert re.findall(r"\blimit (\d+)", body) == ["12"]
    assert "offset" not in body


def test_returns_only_the_safe_columns():
    assert returns_columns("get_public_preview") == PREVIEW_COLUMNS
    assert returns_columns("get_public_preview_counties") == COUNTY_COLUMNS
    aliases = [re.split(r"\bas\b", x.strip())[-1].strip().split(".")[-1] for x in top_level_items(snapshot_select())]
    assert aliases == SNAPSHOT_COLUMNS


def test_no_forbidden_column_anywhere_in_what_leaves():
    sel = snapshot_select()
    inputs = set(re.findall(r"\bp\.([a-z_]+)", sel))
    allowed = {"id", "state", "county", "source", "source_id", "sale_date", "inventory_type", "inventory_status",
               "acreage", "prop_type", "land_use", "last_seen_at", "homestead", "purchase_amount",
               "purchase_amount_kind", "min_bid", "bid"}
    assert inputs <= allowed, inputs - allowed
    for name in ("get_public_preview", "get_public_preview_counties"):
        out = returns_columns(name)
        for word in FORBIDDEN:
            assert word not in out, (name, word)
    # the preview's select list reads the snapshot's safe columns only; properties is joined for re-checks
    body = function_body("get_public_preview")
    outer = body[body.index(") select case l.source"):body.index("from live l")]
    assert not re.search(r"\bp\.", outer), "nothing in the returned list comes straight from properties"
    assert not re.search(r"\bl\.id\b", outer), "the row id never leaves"
    for word in FORBIDDEN:
        assert not re.search(rf"\b{re.escape(word)}\b", outer), word


def test_customer_publication_rules_carried_from_039_and_040():
    c = code()
    for rule in ("p.status = 'active'", "p.delisted_at is null",
                 "(p.publication_status is null or p.publication_status in ('approved', 'approved_grandfathered'))",
                 "not in ('mi_detroit_landbank_lots', 'mi_detroit_landbank_programs')",
                 "to_jsonb(p) ->> 'publication_state' = 'customer_published'",
                 "att.attname = 'publication_state'"):
        assert rule in c, rule
    for name in ("get_public_preview", "get_public_preview_counties"):
        body = function_body(name)
        assert "m.last_seen_at >= now() - interval '7 days'" in body, name
        assert "(m.source <> 'auction' or m.sale_date >= current_date or m.listed_after_due)" in body, name
    # the shown rows are re-checked against properties at read time
    body = function_body("get_public_preview")
    assert "join public.properties p on p.id = l.id" in body
    assert "where l.showable and p.status = 'active' and p.delisted_at is null" in body
    assert "having bool_or(m.showable)" in function_body("get_public_preview_counties")


def test_what_is_shown_follows_the_public_file_rules():
    sel = snapshot_select()
    assert "not coalesce(p.homestead, false)" in sel
    assert "p.source in ('auction', 'laft')" in sel
    assert "(a.amount is null or a.amount >= 100)" in sel
    m = re.search(r"SAMPLE_EXCLUDED = frozenset\(\{([^}]*)\}\)", PUBLISH)
    excluded = sorted(x.strip().strip('"') for x in m.group(1).split(","))
    listed = sorted(re.search(r"coalesce\(p\.source_id, ''\) not in \(('tx_[^)]*)\)", sel).group(1).replace("'", "").split(", "))
    assert listed == excluded
    assert "when p.purchase_amount_kind = 'not_published' then 0" in code()


def test_grants():
    c = code()
    assert "revoke all on public.public_preview_rows from public, anon, authenticated;" in c
    assert "revoke all on function public.get_public_preview_counties() from public;" in c
    assert "revoke all on function public.get_public_preview(text, text) from public;" in c
    assert "revoke all on function public.refresh_public_preview() from public, anon, authenticated;" in c
    assert "grant execute on function public.get_public_preview_counties() to anon, authenticated, service_role;" in c
    assert "grant execute on function public.get_public_preview(text, text) to anon, authenticated, service_role;" in c
    assert "grant execute on function public.refresh_public_preview() to service_role;" in c
    assert not re.search(r"grant [^;]*public_preview_rows", c), "the snapshot itself is never granted"
    assert not re.search(r"grant [^;]*refresh_public_preview[^;]* to [^;]*\b(anon|authenticated)\b", c)


def test_no_policy_or_data_statement():
    c = code()
    for word in ("create policy", "drop policy", "alter policy", "alter table", "drop function", "drop materialized",
                 "insert into", "update public.", "delete from", "truncate"):
        assert word not in c, word


def test_stub_mirrors_the_columns_and_the_app_feature_detects():
    m = re.search(r"PUBLIC_PREVIEW_COLUMNS = \[([^\]]*)\]", STUB)
    assert m, "stub PUBLIC_PREVIEW_COLUMNS not found"
    assert [x.strip().strip('"') for x in m.group(1).split(",") if x.strip()] == PREVIEW_COLUMNS
    assert 'sb.rpc("get_public_preview_counties")' in APP
    assert 'sb.rpc("get_public_preview", { p_state' in APP


def test_the_publish_run_refreshes_the_snapshot():
    assert "/rest/v1/rpc/refresh_public_preview" in PUBLISH
    assert "def refresh_preview(" in PUBLISH


# ==================== LIVE ====================

FIXTURE = """
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated;
create table public.properties (
  id uuid primary key default gen_random_uuid(), state text, county text, source text, source_id text,
  status text default 'active', delisted_at timestamptz, publication_status text, last_seen_at timestamptz default now(),
  sale_date date, inventory_type text, inventory_status text, acreage numeric, prop_type text, land_use text,
  homestead boolean, purchase_amount numeric, purchase_amount_kind text, min_bid numeric, bid numeric,
  parcel text default 'P-SECRET', case_no text default 'C-SECRET', owner_name text default 'OWNER-SECRET',
  address text default '1 SECRET ST', latitude numeric default 27.1, longitude numeric default -82.1);
alter table public.properties enable row level security;
-- Alpha FL: 15 shown laft rows + 3 counted-not-shown + rows that never count
insert into public.properties (state, county, source, source_id, inventory_status, acreage, prop_type, purchase_amount, purchase_amount_kind, bid)
  select 'FL', 'Alpha', 'laft', 'fl_x', 'available_otc', 1.234, 'Vacant', 1000 + g, 'FIXED_PURCHASE_PRICE', 0 from generate_series(1, 15) g;
insert into public.properties (state, county, source, source_id, homestead, bid) values ('FL', 'Alpha', 'laft', 'fl_x', true, 5000);
insert into public.properties (state, county, source, source_id, bid) values ('FL', 'Alpha', 'certificate', 'fl_lienhub', 300);
insert into public.properties (state, county, source, source_id, bid) values ('FL', 'Alpha', 'laft', 'fl_x', 50);
insert into public.properties (state, county, source, source_id, publication_status, bid) values ('FL', 'Alpha', 'laft', 'fl_x', 'BLOCKED', 9000);
insert into public.properties (state, county, source, source_id, last_seen_at, bid) values ('FL', 'Alpha', 'laft', 'fl_x', now() - interval '30 days', 9000);
insert into public.properties (state, county, source, source_id, status, bid) values ('FL', 'Alpha', 'laft', 'fl_x', 'closed', 9000);
insert into public.properties (state, county, source, source_id, sale_date, bid) values ('FL', 'Alpha', 'auction', 'fl_ra', current_date - 3, 9000);
insert into public.properties (state, county, source, source_id, bid) values ('MI', 'Wayne', 'laft', 'mi_detroit_landbank_lots', 9000);
-- Beta FL: one upcoming auction; Gamma TX: only an excluded vendor row (counted nowhere shown)
insert into public.properties (state, county, source, source_id, sale_date, bid, min_bid) values ('FL', 'Beta', 'auction', 'fl_ra', current_date + 9, 2500, 0);
insert into public.properties (state, county, source, source_id, bid) values ('TX', 'Gamma', 'laft', 'tx_lgbs', 9000);
"""


@pytest.fixture(scope="module")
def db():
    prefix = scratch_pg.prefix()
    if prefix is None:
        pytest.skip("no local PostgreSQL reachable - live layer skipped (static layer still ran)")
    name = f"tdw_mig075_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (FIXTURE, SQL, SQL):                      # applied twice: the file is re-runnable
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True, encoding="utf-8")
            assert r.returncode == 0, r.stderr

        def run(sql: str, role: str | None = None) -> str:
            pre = "" if role is None else f"set role {role};\n"
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=pre + sql, capture_output=True, text=True, encoding="utf-8")
            return (r.stdout or "") + (r.stderr or "")
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def test_l01_anon_reads_the_county_list_with_counts(db):
    out = db("select state, county, listings from public.get_public_preview_counties();", "anon").strip().splitlines()
    # Alpha counts 15 shown + homestead + certificate + under-$100 = 18; Gamma has nothing to show; Wayne is Detroit
    assert out == ["FL|Alpha|18", "FL|Beta|1"]


def test_l02_anon_reads_at_most_12_safe_cards_and_the_total(db):
    out = db("select ledger, state, county, sale_date, availability, amount, amount_kind, acreage, land_use, total_count "
             "from public.get_public_preview('fl', ' Alpha ');", "anon").strip().splitlines()
    assert len(out) == 12
    for row in out:
        cells = row.split("|")
        assert cells[:5] == ["available", "FL", "Alpha", "", "available_otc"], row
        assert 1001 <= float(cells[5]) <= 1015 and cells[6:] == ["FIXED_PURCHASE_PRICE", "1.23", "Vacant", "18"], row
    assert "SECRET" not in "\n".join(out)
    beta = db("select ledger, amount, amount_kind, total_count from public.get_public_preview('FL', 'Beta');", "anon").strip()
    assert beta == "auction|2500.00|OPENING_BID|1"


def test_l03_anon_never_reads_the_snapshot_the_table_or_the_refresh(db):
    assert "permission denied" in db("select count(*) from public.public_preview_rows;", "anon")
    table = db("select count(*) from public.properties;", "anon")      # RLS, no anon policy: nothing either way
    assert "permission denied" in table or table.strip() == "0"
    assert "permission denied" in db("select public.refresh_public_preview();", "anon")
    assert "permission denied" in db("select public.refresh_public_preview();", "authenticated")


def test_l04_a_closed_row_drops_out_before_any_refresh_and_refresh_works(db):
    db("update public.properties set status = 'closed' where county = 'Beta';")
    assert db("select count(*) from public.get_public_preview('FL', 'Beta');", "anon").strip() == "0"
    assert db("select public.refresh_public_preview();", "service_role").strip() == ""
    assert db("select count(*) from public.get_public_preview_counties();", "anon").strip() == "1"
