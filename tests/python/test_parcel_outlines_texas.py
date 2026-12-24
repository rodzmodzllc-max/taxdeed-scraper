"""Texas parcel outlines from TxGIO StratMap (2026-12-24, owner: "We need
outlines on texas now").

StratMap Land Parcels is published by TxGIO under CC0 1.0. It becomes an
outline source only for the Texas counties no appraisal-district layer
outlines (the CAD layers stay first), read one county file at a time and
matched by each county's measured identifier rule. Everything here is
offline: synthetic shapefiles, synthetic rows, the repository's own data."""
from __future__ import annotations

import dataclasses
import io
import sys
import zipfile
from datetime import date
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(REPO / "scripts"))

shapefile = pytest.importorskip("shapefile")
pytest.importorskip("pyproj")

import parcel_boundary_refresh as R  # noqa: E402
from harvesters.boundary import geometry as G  # noqa: E402
from harvesters.boundary import plan as BP  # noqa: E402
from harvesters.boundary import sources as S  # noqa: E402
from harvesters.enrichment import sources as ES  # noqa: E402
from harvesters.governance import permissions as P  # noqa: E402
from harvesters.governance import source_approvals as A  # noqa: E402

SID = "tx_txgio_stratmap_parcels"
DAY = date(2026, 12, 24)
CREDIT = "Texas Geographic Information Office (TxGIO) StratMap, from the county appraisal district"
M073 = (REPO / "scripts/migrations/073_parcel_boundary_source_tx_stratmap.sql").read_text(encoding="utf-8")
WGS84 = ('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],'
         'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]')
PROJECTED = 'PROJCS["NAD_1983_StatePlane_Texas_Central",GEOGCS["GCS_North_American_1983"]]'


# --- the source, its scope and its governance -------------------------------------

def test_stratmap_is_an_outline_source_only_where_no_appraisal_district_layer_reaches():
    src = S.SOURCES[SID]
    assert src.location == "county_file" and src.state == "TX"
    cad_counties = set()
    for s in S.LAYER_SOURCES:
        if s.state == "TX" and s.source_id != SID:
            cad_counties.update(s.counties)
    assert cad_counties and not (set(src.counties) & cad_counties)
    # Only counties with a measured identifier rule; the big gaps are in.
    assert set(src.counties) <= set(ES.TX_STRATMAP.county_id)
    assert {"Montgomery", "Jasper", "Leon", "Live Oak", "Val Verde"} <= set(src.counties)
    # The CAD layers keep their counties.
    for county in ("Harris", "Dallas", "Tarrant", "Bexar", "Trinity"):
        assert county not in src.counties


def test_licence_is_the_published_cc0_with_the_acknowledgment_and_survey_notes():
    a = A.load()[SID]
    assert a.basis == "PUBLISHED_LICENSE" and a.status == "APPROVED_WITH_CONDITIONS"
    assert a.license_name == "CC0 1.0" and a.license_url.startswith("https://")
    assert "CC0-1.0" in a.evidence_ref and "freely grants" in a.evidence_ref
    assert a.credit == CREDIT
    assert "Outline is approximate, not a survey" in a.disclaimer
    assert a.attribution_complete and a.last_successful_refresh == "NEVER"
    assert "owner names" in a.excluded_scope
    assert not A.validate(list(A.load().values()))


def test_geometry_records_are_documented_and_never_widen_the_attribute_records():
    for op in ("fetch", "store", "display"):
        d = P.authorize(SID, op, state="TX", dataset=S.LAYER_DATASET, today=DAY)
        assert d.allowed and d.basis == "DOCUMENTED", (op, d)
    for op in ("redistribute", "fetch_via_proxy"):
        assert not P.authorize(SID, op, state="TX", dataset=S.LAYER_DATASET, today=DAY).allowed
    # The attribute records ('*') are untouched: still the interim acceptance.
    assert P.authorize(SID, "fetch", state="TX", today=DAY).basis == "INTERIM"
    # Before the licence was read and recorded, nothing ran.
    assert not S.readiness(S.SOURCES[SID], today=date(2026, 12, 23))["runnable"]
    r = S.readiness(S.SOURCES[SID], today=DAY)
    assert r["runnable"] and r["display_allowed"] and r["display_reason"] == "ALLOWED_DOCUMENTED"


def test_migration_073_seeds_the_row_from_the_register_and_is_additive():
    a = A.load()[SID]
    assert f"('{SID}', 'TX'" in M073
    for v in (a.credit, a.change_notice, a.disclaimer, a.disclaimer_url, a.metadata_url, a.license_name,
              a.license_url, a.expected_refresh_cadence):
        assert "'" + v.replace("'", "''") + "'" in M073, v[:40]
    code = "\n".join(l for l in M073.splitlines() if not l.strip().startswith("--")).lower()
    assert "on conflict (source_id) do nothing;" in code
    for bad in ("delete ", "drop ", "truncate", "update ", "alter "):
        assert bad not in code, bad
    assert "not applied" in M073.lower()


# --- the rings -> MultiPolygon rule ------------------------------------------------

def test_rings_group_into_polygons_by_the_shapefile_winding_rule():
    outer = [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]                # clockwise: a polygon
    hole = [[0.2, 0.2], [0.4, 0.2], [0.4, 0.4], [0.2, 0.4], [0.2, 0.2]]  # counter-clockwise: its hole
    second = [[5, 5], [5, 6], [6, 6], [6, 5]]                      # clockwise, left open: closed, not invented
    mp = G.multipolygon_from_rings([outer, hole, second])
    assert mp["type"] == "MultiPolygon" and len(mp["coordinates"]) == 2
    assert len(mp["coordinates"][0]) == 2 and mp["coordinates"][1][0][0] == mp["coordinates"][1][0][-1]
    assert G.multipolygon_from_rings([]) is None and G.multipolygon_from_rings(None) is None


# --- the read and the plan, on a synthetic county ---------------------------------

def make_zip(records, prj=WGS84) -> bytes:
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON)
    for f in ("PROP_ID", "GEO_ID", "OWNER_NAME"):
        w.field(f, "C", size=40)
    for i, rec in enumerate(records):
        x, y = -95.5 + i * 0.01, 30.3
        w.poly([[[x, y], [x, y + 0.001], [x + 0.001, y + 0.001], [x + 0.001, y], [x, y]]])
        w.record(rec.get("PROP_ID", ""), rec.get("GEO_ID", ""), "SYNTHETIC OWNER")
    w.close()
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("c.shp", shp.getvalue())
        z.writestr("c.shx", shx.getvalue())
        z.writestr("c.dbf", dbf.getvalue())
        if prj:
            z.writestr("c.prj", prj)
    return out.getvalue()


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def synthetic_source():
    cfg = dataclasses.replace(ES.TX_STRATMAP, county_id={"Alpha": (("GEO_ID",), "numeric")},
                              county_fips={"Alpha": "48999"}, counties=("Alpha",))
    return S._from_layer(cfg, ("Alpha",))


def rows():
    return [
        {"id": "r1", "state": "TX", "county": "Alpha", "source_id": "tx_lgbs", "case_no": "00012345"},   # one record
        {"id": "r2", "state": "TX", "county": "Alpha", "source_id": "tx_pbfcm", "case_no": "777"},       # two records
        {"id": "r3", "state": "TX", "county": "Alpha", "source_id": "tx_mvba", "case_no": "4040"},       # none
        {"id": "r4", "state": "TX", "county": "Alpha", "source_id": "tx_somewhere_else", "case_no": "5"},  # out of row scope
    ]


FILE = [{"GEO_ID": "12345"}, {"GEO_ID": "777"}, {"GEO_ID": "0777"}, {"GEO_ID": "999"}, {"GEO_ID": "5"}]


def read(src, body, seen=None):
    def opener(req, timeout=None):
        if seen is not None:
            seen.append(req.full_url)
        if isinstance(body, Exception):
            raise body
        return _Resp(body)
    records, scope = R.layer_records(src, rows())
    status, feats, counts = R.layer_read(src, records, opener=opener, sleep=lambda s: None)
    return records, scope, status, feats, counts


def test_one_record_per_key_writes_and_an_ambiguous_key_writes_nothing():
    src, seen = synthetic_source(), []
    records, scope, status, feats, counts = read(src, make_zip(FILE), seen)
    assert scope == {"out_of_row_scope": 1}
    assert status == "COMPLETE" and len(seen) == 1 and seen[0].endswith("_48999_shp.zip")
    # Only the requested keys come back; the owner column is never carried.
    assert len(feats) == 3 and all(set(f["properties"]) == {"_bkey", "_fid"} for f in feats)
    assert all(f["properties"]["_fid"].startswith("Alpha:") for f in feats)
    plan = BP.plan_refresh(records, feats, {}, src, read_status=status, observed_at="2026-12-24T00:00:00Z")
    assert [r["property_id"] for r in plan["rows"]] == ["r1"]
    assert plan["rows"][0]["geometry"]["type"] == "MultiPolygon"
    assert plan["counts"]["ambiguous"] == 1 and plan["counts"]["unmatched"] == 1


def test_a_cad_outline_is_never_replaced():
    src = synthetic_source()
    records, _scope, status, feats, _c = read(src, make_zip(FILE))
    stored = {"r1": {"source_id": "tx_montgomery_cad_parcels", "content_sha256": "x"}}
    plan = BP.plan_refresh(records, feats, stored, src, read_status=status, observed_at="2026-12-24T00:00:00Z")
    assert plan["rows"] == [] and plan["counts"]["kept_other_source"] == 1


def test_a_failed_download_or_a_projected_file_writes_nothing():
    src = synthetic_source()
    records, _s, status, feats, counts = read(src, OSError("network down"))
    assert status == "INCOMPLETE" and feats == [] and counts == {"COUNTY_FILE_FAILED": 1}
    assert BP.plan_refresh(records, feats, {}, src, read_status=status, observed_at="t")["rows"] == []
    # Not WGS 84: the file gives no polygon, so nothing is drawn (never a box around a point).
    records, _s, status, feats, _c = read(src, make_zip(FILE, prj=PROJECTED))
    plan = BP.plan_refresh(records, feats, {}, src, read_status=status, observed_at="t")
    assert status == "COMPLETE" and plan["rows"] == []


def test_logs_are_counts_only():
    src = synthetic_source()

    class Db:
        def properties(self, s):
            return rows()

        def stored(self, ids):
            return {}

    lines = []
    R.run_layer(src, apply=False, db=Db(), out=lines.append,
                read=lambda s, recs: R.layer_read(s, recs, opener=lambda req, timeout=None: _Resp(make_zip(FILE)),
                                                  sleep=lambda x: None))
    text = "\n".join(lines)
    for secret in ("12345", "777", "4040", "SYNTHETIC OWNER", "-95.5", "30.3"):
        assert secret not in text, secret
    assert "would write 1" in text
