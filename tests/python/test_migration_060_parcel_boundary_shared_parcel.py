"""Migration 060 (one outline for every listing on a parcel) - contract tests.
Written, NOT applied.

STATIC: nothing deleted or rewritten; the only relaxation is the
one-property-per-feature unique constraint, replaced by a trigger that still
refuses a feature under a different (state, county, match_key); the writer
stays service-role only and stores match_key; the customer read is untouched;
a reversal note exists.

LIVE (local PostgreSQL with PostGIS, skipped otherwise): 034 + 035, a stored
pre-060 boundary, then 060 twice: the stored row survives; several properties
on one parcel share one feature; a different identifier or county is refused
as feature_already_attached; a row without match_key keeps the old rule; a
pre-060 row counts as the same parcel only by state, county and parcel
(separators and case ignored).
"""
from __future__ import annotations

import re
import sys
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
M034 = ROOT / "scripts/migrations/034_parcel_boundaries.sql"
M035 = ROOT / "scripts/migrations/035_parcel_boundary_county_refresh.sql"
M060 = ROOT / "scripts/migrations/060_parcel_boundary_shared_parcel.sql"
SQL = M060.read_text(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_migration_016_source_health import _psql_prefix, _run  # noqa: E402
from test_migration_034_parcel_boundaries import P_HELD, P_OTHER, P_PUB, row, sq, upsert  # noqa: E402
from test_publication_state_gate import (FIXTURE, IS_ADMIN_SQL, M025, M026, SEED, USERS,  # noqa: E402
                                         as_user)
from test_publication_state_gate import SQL as SQL031  # noqa: E402

UT = "ut_ugrc_lir_saltlake"


def code() -> str:
    return "\n".join(l for l in SQL.splitlines() if not l.strip().startswith("--"))


def top_level() -> str:
    return re.sub(r"\$\$.*?\$\$", "$$ $$", code(), flags=re.S)


# --- static --------------------------------------------------------------------

def test_s01_nothing_is_deleted_or_rewritten():
    body = top_level().lower()
    for bad in ("drop table", "drop column", "delete from", "truncate", "update public.", "alter table public.properties",
                "drop function", "drop index"):
        assert bad not in body, bad
    assert "not applied" in SQL.lower()


def test_s02_only_the_one_feature_constraint_is_relaxed_and_a_trigger_keeps_the_rule():
    body = top_level().lower()
    assert body.count("drop constraint") == 1
    assert "alter table public.parcel_boundaries drop constraint if exists parcel_boundaries_one_feature;" in body
    assert "alter table public.parcel_boundaries add column if not exists match_key text;" in body
    assert "create index if not exists parcel_boundaries_feature_idx" in body
    assert "before insert or update of source_id, source_dataset, source_feature_id, state, county, parcel, match_key" in body
    trig = SQL[SQL.index("create or replace function public.parcel_boundaries_one_parcel_per_feature"):]
    trig = trig[:trig.index("$$;")]
    assert "pg_advisory_xact_lock" in trig and "errcode = 'unique_violation'" in trig
    assert "new.match_key is not null" in trig
    assert "b.state is not distinct from new.state" in trig and "b.county is not distinct from new.county" in trig
    assert "b.match_key = new.match_key" in trig and "b.match_key is null" in trig
    assert trig.count("upper(regexp_replace(") == 2
    # The trigger is installed before the constraint is dropped.
    assert SQL.index("create trigger parcel_boundaries_one_parcel_per_feature") < SQL.index("drop constraint if exists")


def test_s03_writer_stays_service_role_only_stores_match_key_and_deletes_nothing():
    fn = "upsert_parcel_boundaries(text, jsonb)"
    assert f"revoke all on function public.{fn} from public, anon, authenticated;" in SQL
    assert f"grant execute on function public.{fn} to service_role;" in SQL
    w = SQL[SQL.index("create or replace function public.upsert_parcel_boundaries"):]
    w = w[:w.index("$$;")]
    assert "match_key = excluded.match_key" in w and "r->>'match_key'" in w
    assert "'feature_already_attached', n_feature_taken" in w and "'deleted', 0" in w
    assert not re.search(r"\bdelete\s+from\b", w, re.I)
    assert "grant execute on function public.parcel_boundaries_one_parcel_per_feature" not in SQL


def test_s04_the_customer_read_is_not_touched_and_a_reversal_note_exists():
    assert "get_property_boundary(" not in code() and "get_properties" not in SQL
    assert "-- DOWN (manual" in SQL and "add constraint parcel_boundaries_one_feature" in SQL
    assert re.search(r"060_parcel_boundary_shared_parcel", SQL)


def test_s05_060_is_the_next_free_number():
    nums = sorted(int(p.name[:3]) for p in (ROOT / "scripts/migrations").glob("[0-9][0-9][0-9]_*.sql"))
    assert nums.count(60) == 1 and 59 in nums


# --- live ------------------------------------------------------------------------

def srow(pid, fid, parcel, key=None, state="UT", county="Salt Lake", sha="a"):
    r = row(pid, fid, sq(-111.9, 40.7), sha).replace('"parcel":"P-%s"' % fid, '"parcel":"%s"' % parcel)
    r = r.replace('"state":"UT","county":"Salt Lake"', '"state":"%s","county":"%s"' % (state, county))
    return r[:-1] + (',"match_key":"%s"}' % key if key is not None else "}")


@pytest.fixture(scope="module")
def scratch():
    prefix = _psql_prefix()
    if prefix is None:
        pytest.skip("no local PostgreSQL reachable - live migration layer skipped (static layer still ran)")
    probe = _run(prefix, "-Atc", "select count(*) from pg_available_extensions where name = $$postgis$$", db="postgres")
    if probe.returncode != 0 or probe.stdout.strip() != "1":
        pytest.skip("PostGIS is not installed on the local PostgreSQL - live layer skipped")
    db = f"tdw_mig060_{uuid.uuid4().hex[:8]}"
    assert _run(prefix, "-Atc", f"create database {db}", db="postgres").returncode == 0
    staged = []

    def apply(text: str, name: str):
        copy = Path("/tmp") / f"{db}_{len(staged)}_{name}"
        copy.write_text(text, encoding="utf-8")
        copy.chmod(0o644)
        staged.append(copy)
        r = _run(prefix, "-v", "ON_ERROR_STOP=1", "-q", "-1", "-f", str(copy), db=db)
        assert r.returncode == 0, f"{name} failed to apply:\n{r.stderr}"

    def run(sql):
        r = _run(prefix, "-v", "ON_ERROR_STOP=0", "-Atq", db=db, stdin=sql)
        return (r.stdout or "") + (r.stderr or "")

    try:
        for path in (FIXTURE, M025, M026):
            apply(path.read_text(encoding="utf-8"), path.name)
        apply(IS_ADMIN_SQL, "is_admin.sql")
        apply(SQL031, "031.sql")
        apply(SEED, "seed.sql")
        apply(M034.read_text(encoding="utf-8"), M034.name)
        apply(M035.read_text(encoding="utf-8"), M035.name)
        # A boundary written before 060: no match_key.
        assert '"inserted": 1' in upsert(run, UT, [srow(P_PUB, "1", "P-1")])
        apply(SQL, M060.name)
        apply(SQL, "060_again.sql")         # idempotent
        yield run
    finally:
        _run(prefix, "-Atc", f"drop database if exists {db}", db="postgres")
        for c in staged:
            c.unlink(missing_ok=True)


def test_l01_the_stored_boundary_survives_untouched(scratch):
    assert scratch("select count(*), count(match_key), min(parcel) from public.parcel_boundaries;").strip() == "1|0|P-1"


def test_l02_a_different_identifier_or_county_never_shares_the_feature(scratch):
    out = upsert(scratch, UT, [srow(P_HELD, "1", "P-2", key="P2")])                       # different parcel
    assert '"feature_already_attached": 1' in out and '"inserted": 0' in out
    out = upsert(scratch, UT, [srow(P_HELD, "1", "P-1", key="P1", county="Utah")])        # different county
    assert '"feature_already_attached": 1' in out
    out = upsert(scratch, UT, [srow(P_HELD, "1", "P-1")])                                 # no match_key: old rule
    assert '"feature_already_attached": 1' in out
    assert scratch("select count(*) from public.parcel_boundaries;").strip() == "1"


def test_l03_listings_on_one_parcel_share_its_feature(scratch):
    # The pre-060 row has no key: same state, county and stored parcel = same parcel.
    out = upsert(scratch, UT, [srow(P_HELD, "1", "P-1", key="P1")])
    assert '"inserted": 1' in out
    out = upsert(scratch, UT, [srow(P_OTHER, "1", "P 1", key="P1")])                      # same key, own spelling
    assert '"inserted": 1' in out
    assert scratch("select count(*), count(distinct source_feature_id) from public.parcel_boundaries;").strip() == "3|1"
    # Now keyed rows hold the feature: another key is still refused, nothing deleted.
    gone = upsert(scratch, UT, [srow(P_OTHER, "1", "P-9", key="P9", sha="b")])
    assert '"feature_already_attached": 1' in gone
    assert scratch("select count(*) from public.parcel_boundaries;").strip() == "3"


def test_l04_each_property_reads_its_own_outline(scratch):
    q = "select property_id, source_feature_id, boundary->>'type' from public.get_property_boundary('%s');"
    out = scratch(as_user(USERS["customer"], q % P_PUB)).strip()
    assert out == f"{P_PUB}|1|MultiPolygon"
    assert scratch(as_user(USERS["admin"], "select count(*) from public.parcel_boundaries;")).strip() == "3"


def test_l05_clients_still_cannot_write(scratch):
    for who in ("customer", "admin"):
        assert "permission denied" in scratch(as_user(USERS[who], f"select public.upsert_parcel_boundaries('{UT}', '[]'::jsonb);"))
        assert "permission denied" in scratch(as_user(USERS[who], f"delete from public.parcel_boundaries where property_id = '{P_PUB}';"))
