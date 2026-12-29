"""Migration 076 (2026-12-29): a real past sale on the sign-in page.

STATIC: get_public_recent_results() is SECURITY DEFINER with a pinned search_path, executable by anon, returns only
state / county / sale date / opening bid / sold amount / acreage, reads the sold amount only from the county's own
"Auction Sold" wording, never a bidder, parcel, case, owner, address, coordinate, photo or link; the stub mirrors the
columns and the app feature-detects the function and never uses forbidden words.
LIVE (needs a local PostgreSQL; skipped otherwise): applied twice to a scratch database; anon reads at most 10 rows,
at most 2 per county, newest first, and never a row that is unsold, too old, in the future, not above its opening bid,
blocked, a homestead or Detroit.
"""
from __future__ import annotations

import re
import subprocess
import uuid
from pathlib import Path

import pytest

import scratch_pg

ROOT = Path(__file__).resolve().parents[2]
SQL = (ROOT / "scripts" / "migrations" / "076_public_recent_results.sql").read_text(encoding="utf-8")
STUB = (ROOT / "tests" / "vendor" / "supabase-stub.js").read_text(encoding="utf-8")
APP = (ROOT / "public" / "app.js").read_text(encoding="utf-8")
ES = (ROOT / "public" / "lang-es.js").read_text(encoding="utf-8")
COLUMNS = ["state", "county", "sale_date", "opening_bid", "sold_amount", "acreage"]
FORBIDDEN = ["parcel", "case_no", "certificate_no", "owner", "owner_name", "address", "latitude", "longitude",
             "photo_url", "url_auction", "list_url", "document_url", "purchase_url", "winning_bidder_ref", "bid_count",
             "event_url", "source_event_ref", "legal_desc"]


def code() -> str:
    return re.sub(r"\s+", " ", " ".join(ln.split("--", 1)[0] for ln in SQL.splitlines())).lower().strip()


def test_definer_pinned_and_granted_to_anon():
    c = code()
    assert "create or replace function public.get_public_recent_results() returns table(" in c
    assert "security definer set search_path = public, pg_temp" in c
    assert "revoke all on function public.get_public_recent_results() from public;" in c
    assert "grant execute on function public.get_public_recent_results() to anon, authenticated, service_role;" in c
    for word in ("create policy", "drop policy", "alter table", "insert into", "update public.", "delete from", "truncate"):
        assert word not in c, word


def test_returns_only_safe_columns_and_reads_no_identity():
    c = code()
    cols = [x.strip().split(" ")[0] for x in re.search(r"returns table\((.*?)\) language", c).group(1).split(",")]
    assert cols == COLUMNS
    for word in FORBIDDEN:
        assert not re.search(rf"\b{word}\b", c), word


def test_sold_amount_is_the_county_published_one_only():
    c = code()
    for rule in ("e.outcome = 'sold'", "e.outcome_raw = 'auction sold'", "e.opening_bid > 0", "e.winning_bid > e.opening_bid",
                 "between current_date - 90 and current_date", "not coalesce(p.homestead, false)",
                 "(p.publication_status is null or p.publication_status in ('approved', 'approved_grandfathered'))",
                 "c.rn <= 2", "limit 10"):
        assert rule in c, rule


def test_stub_mirrors_and_the_app_feature_detects_with_plain_words():
    m = re.search(r"PUBLIC_RESULT_COLUMNS = \[([^\]]*)\]", STUB)
    assert m and [x.strip().strip('"') for x in m.group(1).split(",") if x.strip()] == COLUMNS
    assert 'sb.rpc("get_public_recent_results")' in APP
    block = APP[APP.index("function installRecentResult("):APP.index("installRecentResult();")]
    for word in ("profit", "flip", "you'll make", "guarantee", "%"):
        assert word not in block.lower(), word
    assert "Real county sale. Past results, not a promise." in block
    assert '"Real county sale. Past results, not a promise."' in ES


# ==================== LIVE ====================

FIXTURE = """
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
create table public.properties (id uuid primary key default gen_random_uuid(), state text, county text, source_id text,
  publication_status text, homestead boolean, acreage numeric, parcel text default 'P-SECRET', address text default '1 SECRET ST');
create table public.auction_events (id uuid primary key default gen_random_uuid(), property_id uuid, state text, county text,
  scheduled_sale_date date, outcome_effective_date date, opening_bid numeric, winning_bid numeric, outcome text, outcome_raw text,
  winning_bidder_ref text default 'BIDDER-SECRET', case_no text default 'C-SECRET');
alter table public.properties enable row level security;
alter table public.auction_events enable row level security;
-- Alpha: 3 good sales (2 shown), Beta: 1 good, plus rows that never show
with p as (insert into public.properties (state, county, source_id, acreage) select 'FL', 'Alpha', 'fl_ra', 1.234 from generate_series(1, 3) returning id)
insert into public.auction_events (property_id, state, county, scheduled_sale_date, opening_bid, winning_bid, outcome, outcome_raw)
  select id, 'FL', 'Alpha', current_date - (row_number() over ())::int, 1000, 5000, 'sold', 'Auction Sold' from p;
with p as (insert into public.properties (state, county, source_id) values ('FL', 'Beta', 'fl_ra') returning id)
insert into public.auction_events (property_id, state, county, scheduled_sale_date, opening_bid, winning_bid, outcome, outcome_raw)
  select id, 'FL', 'Beta', current_date - 20, 4098, 29600, 'sold', 'Auction Sold' from p;
-- Gamma / Wayne: never shown (homestead, blocked, Detroit, too old, future, sold under the opening bid, redeemed)
insert into public.properties (id, state, county, source_id, homestead, publication_status) values
  ('00000000-0000-0000-0000-000000000001', 'FL', 'Gamma', 'fl_ra', true, null),
  ('00000000-0000-0000-0000-000000000002', 'FL', 'Gamma', 'fl_ra', false, 'BLOCKED'),
  ('00000000-0000-0000-0000-000000000003', 'MI', 'Wayne', 'mi_detroit_landbank_lots', false, null),
  ('00000000-0000-0000-0000-000000000004', 'FL', 'Gamma', 'fl_ra', false, null),
  ('00000000-0000-0000-0000-000000000005', 'FL', 'Gamma', 'fl_ra', false, null),
  ('00000000-0000-0000-0000-000000000006', 'FL', 'Gamma', 'fl_ra', false, null),
  ('00000000-0000-0000-0000-000000000007', 'FL', 'Gamma', 'fl_ra', false, null);
insert into public.auction_events (property_id, state, county, scheduled_sale_date, opening_bid, winning_bid, outcome, outcome_raw) values
  ('00000000-0000-0000-0000-000000000001', 'FL', 'Gamma', current_date - 3, 1000, 5000, 'sold', 'Auction Sold'),
  ('00000000-0000-0000-0000-000000000002', 'FL', 'Gamma', current_date - 3, 1000, 5000, 'sold', 'Auction Sold'),
  ('00000000-0000-0000-0000-000000000003', 'MI', 'Wayne', current_date - 3, 1000, 5000, 'sold', 'Auction Sold'),
  ('00000000-0000-0000-0000-000000000004', 'FL', 'Gamma', current_date - 120, 1000, 5000, 'sold', 'Auction Sold'),
  ('00000000-0000-0000-0000-000000000005', 'FL', 'Gamma', current_date + 3, 1000, 5000, 'sold', 'Auction Sold'),
  ('00000000-0000-0000-0000-000000000006', 'FL', 'Gamma', current_date - 3, 5000, 4000, 'sold', 'Auction Sold'),
  ('00000000-0000-0000-0000-000000000007', 'FL', 'Gamma', current_date - 3, 1000, 5000, 'redeemed', 'Redeemed');
"""


@pytest.fixture(scope="module")
def db():
    prefix = scratch_pg.prefix()
    if prefix is None:
        pytest.skip("no local PostgreSQL reachable - live layer skipped (static layer still ran)")
    name = f"tdw_mig076_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    try:
        for sql in (FIXTURE, SQL, SQL):
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True, encoding="utf-8")
            assert r.returncode == 0, r.stderr

        def run(sql: str, role: str | None = None) -> str:
            pre = "" if role is None else f"set role {role};\n"
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=pre + sql, capture_output=True, text=True, encoding="utf-8")
            return (r.stdout or "") + (r.stderr or "")
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def test_l01_anon_reads_the_recent_county_published_sales(db):
    out = db("select state, county, current_date - sale_date, opening_bid, sold_amount, acreage from public.get_public_recent_results();", "anon").strip().splitlines()
    assert out == ["FL|Alpha|1|1000|5000|1.23", "FL|Alpha|2|1000|5000|1.23", "FL|Beta|20|4098|29600|"]
    assert "SECRET" not in "\n".join(out)


def test_l02_anon_cannot_read_the_tables(db):
    for t in ("auction_events", "properties"):
        out = db(f"select count(*) from public.{t};", "anon")
        assert "permission denied" in out or out.strip() == "0", t
