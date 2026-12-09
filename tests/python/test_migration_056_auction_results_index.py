"""Migration 056: the index behind the app's auction-results read, and the same
read rule asked once per statement.

Static layer: the index covers the app's query. Live layer (needs a local
PostgreSQL, e.g. TDW_SCRATCH_PG): applied twice, the read uses the index and an
unapproved account still reads nothing."""
from __future__ import annotations

import re
import subprocess
import uuid
from pathlib import Path

import pytest

from test_migration_055_company_listings import _prefix

REPO = Path(__file__).resolve().parents[2]
SQL = (REPO / "scripts/migrations/056_auction_results_index.sql").read_text(encoding="utf-8")
APP = (REPO / "public/app.js").read_text(encoding="utf-8")
TABLES = ("auction_event_observations", "auction_events", "inventory_status_observations", "property_change_events")
OK, NO = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"


def _selected():
    return re.search(r'from\("auction_event_observations"\)\s*\.select\("([^"]+)"\)\.eq\("feed", "closed"\)\.order\("observed_at"\)', APP).group(1).split(",")


def test_the_index_holds_every_column_the_app_reads():
    include = re.search(r"include \(([^)]+)\)", SQL).group(1).replace(" ", "").split(",")
    assert set(_selected()) == {"observed_at", *include}


def test_no_policy_is_dropped():
    assert "drop policy" not in SQL.lower() and "create policy" not in SQL.lower()
    assert tuple(re.findall(r'alter policy "(\w+): approved read" on public\.\1\s+using \(\(select public\.is_approved\(\)\)\);', SQL)) == TABLES


def test_live():
    pre = _prefix()
    if not pre:
        pytest.skip("no local PostgreSQL")
    name = "t056_" + uuid.uuid4().hex[:8]

    def run(sql, database=name):
        r = subprocess.run([*pre, "-d", database, "-v", "ON_ERROR_STOP=1", "-qAt"], input=sql, capture_output=True,
                           text=True, encoding="utf-8", timeout=60)
        assert r.returncode == 0, r.stderr
        return r.stdout.strip()

    setup = """do $$ begin
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
end $$;
grant usage on schema public to authenticated;
create function public.is_approved() returns boolean language sql stable as $f$ select current_setting('test.uid', true) = '%s' $f$;
""" % OK
    for t in TABLES:
        setup += (f"create table public.{t} (id bigserial primary key, event_id int, observed_at timestamptz, raw_status text, outcome text, "
                  f"lifecycle text, evidence_url text, feed text);\nalter table public.{t} enable row level security;\n"
                  f"grant select on public.{t} to authenticated;\n"
                  f'create policy "{t}: approved read" on public.{t} for select to authenticated using (public.is_approved());\n'
                  f"insert into public.{t} (event_id, observed_at, feed) select g, now() - g * interval '1 minute', "
                  f"case when g % 70 = 0 then 'closed' else 'waiting' end from generate_series(1, 20000) g;\n")
    run(f"create database {name};", "postgres")
    try:
        run(setup); run(SQL); run(SQL)
        run("vacuum analyze public.auction_event_observations;")
        read = f"select {','.join(_selected())} from public.auction_event_observations where feed = 'closed' order by observed_at limit 1000"
        as_user = "set role authenticated; set test.uid = '%s';\n"
        assert "auction_event_observations_closed_idx" in run(as_user % OK + "explain " + read + ";")
        for t in TABLES:
            assert run(as_user % OK + f"select count(*) from public.{t};") == "20000"
            assert run(as_user % NO + f"select count(*) from public.{t};") == "0"
    finally:
        run(f"drop database {name};", "postgres")
