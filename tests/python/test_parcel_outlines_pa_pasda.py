"""Pennsylvania parcel outlines from PASDA county layers (2026-12-24, owner:
outlines on all properties; standing rule: free official sources whose terms
allow reuse are added without asking), and the Minnesota MnGeo scope widened
to the opt-in counties with listings.

Offline: no network, no database, no parcel number of ours."""
from __future__ import annotations

import csv
import sys
import urllib.parse
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(REPO / "scripts"))

from harvesters.boundary import sources as S  # noqa: E402
from harvesters.enrichment import parcels as EP  # noqa: E402
from harvesters.enrichment import sources as ES  # noqa: E402
from harvesters.governance import permissions as P  # noqa: E402
from harvesters.governance import source_approvals as A  # noqa: E402

DAY = date(2026, 12, 24)
DS = S.LAYER_DATASET
PA_IDS = ES.OUTLINE_SOURCE_IDS_2026_12_24_PA
COUNTY = {"pa_philadelphia_pwd_parcels": "Philadelphia", "pa_blair_pasda_parcels": "Blair",
          "pa_dauphin_pasda_parcels": "Dauphin", "pa_erie_pasda_parcels": "Erie",
          "pa_mercer_pasda_parcels": "Mercer", "pa_venango_pasda_parcels": "Venango"}
M074 = (REPO / "scripts/migrations/074_parcel_boundary_sources_pa_pasda.sql").read_text(encoding="utf-8")
PERM_ROWS = list(csv.DictReader((REPO / "data/source_permissions.csv").open(newline="", encoding="utf-8")))
OTHER_MIGRATIONS = "\n".join(
    (REPO / "scripts/migrations" / n).read_text(encoding="utf-8")
    for n in ("057_parcel_boundary_layer_sources.sql", "058_parcel_boundary_sources_all_states.sql",
              "059_parcel_boundary_outline_sources.sql", "061_parcel_boundary_outline_sources_tx.sql",
              "073_parcel_boundary_source_tx_stratmap.sql"))


def test_each_pasda_layer_is_an_outline_source_for_its_one_county():
    assert set(PA_IDS) == set(COUNTY)
    for sid in PA_IDS:
        src = S.SOURCES[sid]
        assert src.state == "PA" and src.counties == (COUNTY[sid],) and src.location == "arcgis"
        assert src.layer_url.startswith("https://mapservices.pasda.psu.edu/server/rest/services/pasda/")
        cfg = src.enrichment
        # Outline only: no column, no centroid, no derived area; fill-blank so it can never overwrite.
        assert cfg.field_map == {} and cfg.written_columns() == frozenset() and not cfg.centroid
        assert not cfg.derived_lot_area and cfg.fill_blank_only and cfg.row_id_column == "parcel"
        assert S.layer_qualifies(cfg) == ""


def test_no_two_pa_layers_outline_the_same_county():
    seen: dict[str, str] = {}
    for src in S.LAYER_SOURCES:
        if src.state != "PA":
            continue
        for county in src.counties:
            assert county not in seen, (county, seen.get(county), src.source_id)
            seen[county] = src.source_id
    assert {"Allegheny", "Fayette", *COUNTY.values()} <= set(seen)


def test_the_philadelphia_layer_is_the_open_water_department_one_never_the_restricted_dor_layer():
    src = S.SOURCES["pa_philadelphia_pwd_parcels"]
    assert src.layer_url.endswith("/CityPhillyWater/MapServer/5") and src.enrichment.id_field == "BRT_ID"
    assert "CityPhilly/MapServer/14" not in src.layer_url


def test_erie_is_asked_for_its_fourteen_digits_and_matched_without_separators():
    cfg = S.SOURCES["pa_erie_pasda_parcels"].enrichment
    assert cfg.id_rule == "alnum" and cfg.id_query == "normalized" and cfg.query_spelling is None
    where = EP.query_where_clauses(cfg, "Erie", ["12-345-678.9-012.34"])
    assert where == ["TaxPin IN ('12345678901234')"]
    assert EP.normalize_id("12-345-678.9-012.34", "alnum") == EP.normalize_id("12345678901234", "alnum")


def test_the_exact_layers_ask_for_the_parcel_as_written():
    cfg = S.SOURCES["pa_venango_pasda_parcels"].enrichment
    where = EP.query_where_clauses(cfg, "Venango", ["12,345.-678..-901"])
    assert where == ["ParcelNumb IN ('12,345.-678..-901')"]
    url = EP.query_urls(cfg, "Venango", ["12,345.-678..-901"])[0]
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    assert q["returnGeometry"] == ["false"] and q["outFields"][0].split(",")[0] == "ParcelNumb"


def test_each_layer_holds_published_terms_records_for_its_geometry_only():
    for sid in PA_IDS:
        rows = [r for r in PERM_ROWS if r["source_id"] == sid]
        assert sorted(r["operation"] for r in rows) == ["display", "fetch", "store"], sid
        for r in rows:
            assert r["dataset"] == DS and r["jurisdiction"] == "PA"
            assert r["status"] == "APPROVED_WITH_CONDITIONS" and r["evidence_type"] == "PUBLISHED_LICENSE"
            assert "Access_Constraints: 'None'" in r["evidence_ref"]
            assert r["effective_on"] == "2026-12-24" and r["expires_on"] == "2027-12-24"
        r = S.readiness(S.SOURCES[sid], today=DAY)
        assert r["runnable"] and r["display_allowed"] and r["display_reason"] == "ALLOWED_DOCUMENTED", r
        # Nothing beyond geometry: no attribute record, no redistribution.
        assert P.authorize(sid, "fetch", state="PA", today=DAY).reason_code == "NO_RECORD"
        assert not P.authorize(sid, "redistribute", state="PA", dataset=DS, today=DAY).allowed


def test_register_rows_cite_the_pasda_metadata_and_carry_the_disclaimer():
    reg = A.load()
    for sid in PA_IDS:
        a = reg[sid]
        assert a.basis == "PUBLISHED_LICENSE" and a.status == "APPROVED_WITH_CONDITIONS"
        assert a.license_url.startswith("https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=")
        assert a.metadata_url == a.license_url
        assert a.landing_urls[0].startswith("https://www.pasda.psu.edu/uci/DataSummary.aspx?dataset=")
        assert a.disclaimer.startswith("Outline is approximate, not a survey")
        assert a.credit and a.change_notice and a.attribution_complete
        assert a.evidence_sender == "" and a.evidence_received_on == ""       # nothing invented
        assert a.permitted_activities == ("fetch", "store", "display")
        assert "owner names" in a.excluded_scope and a.last_successful_refresh == "NEVER"
        assert a.covered_datasets[0].startswith(f"{sid} <- ") and "MAPPED" in a.covered_datasets[0]
    assert not A.validate(list(reg.values()))


def test_migration_074_seeds_each_layer_from_the_register_and_is_additive():
    reg = A.load()
    for sid in PA_IDS:
        a = reg[sid]
        assert f"('{sid}', 'PA'" in M074
        for v in (a.credit, a.license_name, a.license_url, a.change_notice, a.disclaimer, a.metadata_url,
                  a.expected_refresh_cadence):
            assert "'" + v.replace("'", "''") + "'" in M074, (sid, v[:40])
        assert f"('{sid}'," not in OTHER_MIGRATIONS
    code = "\n".join(l for l in M074.splitlines() if not l.strip().startswith("--")).lower()
    assert "on conflict (source_id) do nothing;" in code
    for bad in ("delete ", "drop ", "truncate", "update ", "alter "):
        assert bad not in code, bad
    assert "not applied" in M074.lower()


def test_mngeo_now_reaches_the_opt_in_counties_with_listings_but_not_hennepin():
    src = S.SOURCES["mn_mngeo_open_parcels"]
    assert {"Ramsey", "Wright", "St. Louis", "Crow Wing", "Itasca"} == set(src.counties)
    assert "Hennepin" not in src.counties          # its PIN is written without our rows' dashes
    assert src.enrichment.id_rule == "exact" and src.enrichment.county_field == "co_name"
    where = EP.query_where_clauses(src.enrichment, "St. Louis", ["123-4567-89012"])
    assert where == ["UPPER(co_name) = 'ST. LOUIS' AND (county_pin IN ('123-4567-89012'))"]


# --- Venango writes a comma inside its one parcel number (2026-12-24) ----------------

import json  # noqa: E402

import parcel_boundary_refresh as R  # noqa: E402
from harvesters.boundary import plan as PL  # noqa: E402

_META = {"geometryType": "esriGeometryPolygon", "objectIdField": "OBJECTID", "supportedQueryFormats": "JSON, geoJSON"}


class _Resp:
    def __init__(self, body):
        self.body = json.dumps(body).encode()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return self.body


def _sq(x, y, h=0.0003):
    return {"type": "Polygon", "coordinates": [[[x, y], [x + h, y], [x + h, y + h], [x, y + h], [x, y]]]}


def _opener(features):
    def opener(req, timeout):
        if req.full_url.endswith("?f=json"):
            return _Resp(_META)
        return _Resp({"type": "FeatureCollection", "features": features})
    return opener


def _read_and_plan(sid, county, field, parcel, layer_value):
    src = S.SOURCES[sid]
    rows = [{"id": "p1", "state": "PA", "county": county, "parcel": parcel}]
    recs, _ = R.layer_records(src, rows)
    status, feats, counts = R.layer_read(src, recs, sleep=lambda s: None, opener=_opener(
        [{"type": "Feature", "properties": {field: layer_value, "OBJECTID": 7}, "geometry": _sq(-79.8, 41.4)}]))
    plan = PL.plan_refresh(recs, feats, {}, src, read_status=status, observed_at="2026-12-24T00:00:00Z")
    return status, counts, plan


def test_venango_treats_the_comma_as_part_of_its_one_parcel_number():
    number = "12,345.-678..-901"          # synthetic, in Venango's own shape
    status, counts, plan = _read_and_plan("pa_venango_pasda_parcels", "Venango", "ParcelNumb", number, number)
    assert status == "COMPLETE" and "MULTI_PARCEL_FEATURE" not in counts
    assert [r["property_id"] for r in plan["rows"]] == ["p1"]
    assert plan["rows"][0]["source_feature_id"] == "7"


def test_venango_still_refuses_every_other_separator():
    number = "12,345.-678..-901"
    for joined in (number + " / 12,345.-678..-902", number + "; 12,345.-678..-902", number + " AND 9"):
        assert PL.multi_parcel_separators("pa_venango_pasda_parcels").search(joined), joined


def test_every_other_source_keeps_the_comma_as_a_multi_parcel_separator():
    assert PL.COMMA_IN_PARCEL_NUMBER_SOURCES == frozenset({"pa_venango_pasda_parcels"})
    for sid in S.SOURCES:
        if sid != "pa_venango_pasda_parcels":
            assert PL.multi_parcel_separators(sid) is PL.MULTI_PARCEL_SEPARATORS, sid
    # The same comma-carrying number on Blair's layer (even matching the row exactly) is refused, never attached.
    number = "12,345.-678..-901"
    status, counts, plan = _read_and_plan("pa_blair_pasda_parcels", "Blair", "PAR_NUM", number, number)
    assert status == "COMPLETE" and counts.get("MULTI_PARCEL_FEATURE") == 1 and plan["rows"] == []
