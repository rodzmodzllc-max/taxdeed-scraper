"""Migration 047 (2026-11-30, owner: "It should be for all that show a house"):
bedrooms / bathrooms columns, and the two list queries recreated from their
live definitions with the two columns APPENDED - nothing else changes.

Static layer: the file's shape. Live layer (local PostgreSQL, TDW_SCRATCH_PG):
a properties table with production's columns (read 2026-11-30), a stand-in
for the live functions, then 047 applied verbatim; the functions return every
previous column in the same order plus bedrooms / bathrooms, and keep their
grants.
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
SQL = (ROOT / "scripts" / "migrations" / "047_bedrooms_bathrooms.sql").read_text(encoding="utf-8")
C = re.sub(r"\s+", " ", " ".join(ln.split("--", 1)[0] for ln in SQL.splitlines())).lower()

# public.properties as production has it (information_schema, 2026-11-30).
PROD_COLUMNS = ("id uuid, source text, county text, case_no text, parcel text, owner_name text, address text, bid numeric(12,2), "
    "assessed numeric(12,2), market numeric(12,2), status text, lien_level text, lien_note text, prop_type text, sale_date date, "
    "homestead boolean, url_streetview text, url_appraiser text, url_zillow text, url_taxcoll text, url_auction text, url_title text, "
    "updated_at timestamp with time zone, gone_since timestamp with time zone, interest_rate numeric(5,2), certificate_no text, "
    "tax_year text, issued_date date, expiration_date date, latitude double precision, longitude double precision, year_built integer, "
    "living_area integer, lot_sqft integer, land_value numeric, legal_desc text, last_sale_price numeric, last_sale_year integer, "
    "value_year integer, num_buildings integer, fdor_enriched_at timestamp with time zone, state text, tx_category text, "
    "redemption_period_months integer, redemption_expiration_date date, max_statutory_return_usd numeric(12,2), min_bid numeric(12,2), "
    "ledger_type text, harvester_source text, dor_use_code text, photo_url text, taxable_value numeric, improvement_value numeric, "
    "land_use text, acreage numeric, field_provenance jsonb, last_sale_month smallint, last_sale_qual_code text, last_sale_vi_code text, "
    "last_sale_or_book text, last_sale_or_page text, last_sale_clerk_no text, prior_sale_price numeric, prior_sale_year integer, "
    "prior_sale_month smallint, prior_sale_qual_code text, effective_year_built integer, num_res_units integer, fdor_alt_key text, "
    "flood_zone text, flood_checked_at timestamp with time zone, flood_zone_subtype text, flood_sfha boolean, flood_bfe numeric, "
    "flood_firm_id text, photo_source text, photo_captured_year integer, photo_checked_at timestamp with time zone, "
    "url_auction_kind text, tx_sale_status text, inventory_type text, source_authority text, source_id text, list_url text, "
    "document_url text, purchase_url text, purchase_url_kind text, purchase_amount numeric, purchase_amount_kind text, "
    "first_seen_at timestamp with time zone, last_seen_at timestamp with time zone, delisted_at timestamp with time zone, "
    "source_published_at timestamp with time zone, list_as_of date, source_document_sha256 text, source_etag text, "
    "source_last_modified text, otc_provenance jsonb, escheatment_date date, available_date date, inventory_status text, "
    "inventory_status_raw text, inventory_status_basis text, inventory_status_observed_at timestamp with time zone, "
    "publication_status text, purchase_path_type text, purchase_path_scope text, purchase_path_evidence text, "
    "purchase_path_observed_on date, result_amount numeric, result_date date, result_party text")


def test_columns_are_added_with_sane_ranges():
    assert "alter table public.properties add column if not exists bedrooms smallint" in C
    assert "alter table public.properties add column if not exists bathrooms numeric(4,1)" in C
    assert "check (bedrooms is null or bedrooms between 0 and 20)" in C
    assert "check (bathrooms is null or bathrooms between 0 and 20)" in C


def test_both_list_queries_append_the_two_columns_and_keep_their_grants():
    for fn in ("get_properties", "get_properties_list"):
        assert f"revoke all on function public.{fn}(text, text, text, integer, integer) from public, anon" in C
        assert f"grant execute on function public.{fn}(text, text, text, integer, integer) to authenticated, service_role" in C
    assert C.count("result_party text, bedrooms smallint, bathrooms numeric)") == 1
    assert C.count("result_party text, provenance_scope text, bedrooms smallint, bathrooms numeric)") == 1
    assert "security definer" not in C and C.count(" stable ") >= 2
    assert C.count("order by county, case_no, id") == 2          # 025's narrow sort, both functions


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
    name = f"tdw_mig047_{uuid.uuid4().hex[:8]}"
    subprocess.run([*prefix, "-d", "postgres", "-Atc", f"create database {name}"], check=True, capture_output=True)
    fixture = ("do $$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;"
               " if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;"
               " if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if; end $$;\n"
               f"create table public.properties ({PROD_COLUMNS});\n"
               "insert into public.properties (id, state, county, case_no, ledger_type, status, prop_type, field_provenance, otc_provenance) values\n"
               " ('00000000-0000-0000-0000-000000000001','FL','Lee','A-2','auctions','active','Single Family','{\"bid\":{\"source\":\"x\"}}','{\"layer_url\":\"u\",\"keep\":1}'),\n"
               " ('00000000-0000-0000-0000-000000000002','FL','Lee','A-1','auctions','active','Condo',null,null);\n")
    try:
        for sql in (fixture, SQL):
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=1", "-q"], input=sql, capture_output=True, text=True)
            assert r.returncode == 0, r.stderr

        def run(sql):
            r = subprocess.run([*prefix, "-d", name, "-v", "ON_ERROR_STOP=0", "-Atq"], input=sql, capture_output=True, text=True)
            return (r.stdout or "") + (r.stderr or "")
        yield run
    finally:
        subprocess.run([*prefix, "-d", "postgres", "-Atc", f"drop database if exists {name} with (force)"], capture_output=True)


def test_l01_functions_return_the_new_columns_last_and_page_in_order(db):
    db("update public.properties set bedrooms = 3, bathrooms = 2.5 where case_no = 'A-2';")
    out = db("select case_no, bedrooms, bathrooms from public.get_properties('FL');").split()
    assert out == ["A-1||", "A-2|3|2.5"]
    out = db("select case_no, bedrooms, bathrooms, provenance_scope, otc_provenance ? 'layer_url' from public.get_properties_list('FL');").split()
    assert out == ["A-1|||list|", "A-2|3|2.5|list|f"]


def test_l02_last_columns_and_grants(db):
    cols = db("select string_agg(a, ',') from (select unnest(proargnames) a, generate_subscripts(proargnames,1) i "
              "from pg_proc where proname='get_properties_list' order by i desc limit 3) x;").strip()
    assert cols == "bathrooms,bedrooms,provenance_scope"
    grants = db("select string_agg(grantee, ',' order by grantee) from information_schema.routine_privileges "
                "where routine_name='get_properties' and grantee in ('anon','authenticated','service_role');").strip()
    assert grants == "authenticated,service_role"


def test_l03_a_building_count_is_refused(db):
    assert "properties_bedrooms_range" in db("update public.properties set bedrooms = 449 where case_no = 'A-1';")


def test_new_columns_are_granted_to_authenticated():
    # authenticated holds column-level SELECT on properties only; an ungranted new
    # column makes every list read fail with HTTP 403 (2026-12-01 outage).
    import pathlib
    sql = next(pathlib.Path(__file__).resolve().parents[2].glob("scripts/migrations/047_*.sql")).read_text(encoding="utf-8")
    assert "grant select (bedrooms, bathrooms) on public.properties to authenticated;" in sql
