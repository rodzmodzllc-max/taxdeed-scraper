"""Lot sizes (owner, 2026-11-30: "lets find the sizes there has to be property
records and gis maps").

A parcel layer that matched a record but publishes no size for it now fills
lot_sqft with the area of the parcel's own polygon, labelled derived - only
when the layer published neither acreage nor a lot area, never for a unit in a
shared parcel, and on the county files (StratMap) as well as ArcGIS layers.
"""
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))

from harvesters.enrichment import parcels as P  # noqa: E402
from harvesters.enrichment import sources as S  # noqa: E402

# A 0.001 x 0.001 degree square near 33.7N (Horry County): 111 m x 92.5 m, about 2.5 acres.
SQUARE = {"rings": [[[-78.9, 33.7], [-78.9, 33.701], [-78.899, 33.701], [-78.899, 33.7], [-78.9, 33.7]]]}


def cfg_of(sid):
    return next(c for c in S._ALL if c.source_id == sid)


def match(attrs, geometry=SQUARE, key="1"):
    return P.MatchResult(row_id="r1", status="MATCHED", key=key, feature={"attributes": attrs, "geometry": geometry})


def test_the_matched_layers_now_carry_a_size():
    for sid in ("tx_txgio_stratmap_parcels", "tx_hcad_parcels", "sc_horry_assessor_parcels", "pa_fayette_pasda_parcels",
                "mi_wayne_county_parcels"):
        assert cfg_of(sid).derived_lot_area, sid
    # Wayne's Acerage is the outline area / 43,560 - never mapped as published acreage.
    assert "acreage" not in cfg_of("mi_wayne_county_parcels").field_map


def test_a_published_acreage_wins_and_no_area_is_derived():
    cfg = cfg_of("sc_horry_assessor_parcels")
    fields, prov = P.plan_update(cfg, {"county": "Horry"}, match({"PIN": 1, "Acreage": 2.5, "LegalDescr": "LT 4"}), recorded_at="t")
    assert fields.get("acreage") == 2.5 and "lot_sqft" not in fields


def test_a_zero_acreage_falls_back_to_the_polygon_area_labelled_derived():
    cfg = cfg_of("sc_horry_assessor_parcels")
    fields, prov = P.plan_update(cfg, {"county": "Horry"}, match({"PIN": 1, "Acreage": 0.0, "LegalDescr": "LLOYD COX; LT 41"}), recorded_at="t")
    assert "acreage" not in fields
    assert 105_000 < fields["lot_sqft"] < 116_000                    # ~2.5 acres
    assert prov["lot_sqft"]["derived"] == P.DERIVED_AREA_NOTE and "not the deed" in prov["lot_sqft"]["derived"]


@pytest.mark.parametrize("legal", ["GARDENS @ CYPRESS BAY W; UNIT 20-304 HPR", "SEA WATCH CONDO BLDG 2", "OCEAN HPR 3"])
def test_a_unit_in_a_shared_parcel_gets_no_area(legal):
    cfg = cfg_of("sc_horry_assessor_parcels")
    fields, _ = P.plan_update(cfg, {"county": "Horry"}, match({"PIN": 1, "Acreage": 0.0, "LegalDescr": legal}), recorded_at="t")
    assert "lot_sqft" not in fields


def test_stratmap_keeps_acres_and_otherwise_derives():
    cfg = cfg_of("tx_txgio_stratmap_parcels")
    acres, _ = P.plan_update(cfg, {"county": "Trinity"}, match({"PROP_ID": "1", "LEGAL_AREA": 3.2, "LGL_AREA_U": "ACRES"}), recorded_at="t")
    assert acres.get("acreage") == 3.2 and "lot_sqft" not in acres
    sqft, prov = P.plan_update(cfg, {"county": "Trinity"}, match({"PROP_ID": "1", "LEGAL_AREA": 7500, "LGL_AREA_U": "SQFT"}), recorded_at="t")
    assert "acreage" not in sqft and sqft["lot_sqft"] > 0 and prov["lot_sqft"]["derived"] == P.DERIVED_AREA_NOTE


def test_no_geometry_means_no_size():
    cfg = cfg_of("pa_fayette_pasda_parcels")
    fields, _ = P.plan_update(cfg, {"county": "Fayette"}, match({"TAXIDNUM": "1"}, geometry=None), recorded_at="t")
    assert "lot_sqft" not in fields


def test_county_files_may_derive_but_a_mapped_lot_area_still_may_not():
    base = cfg_of("tx_txgio_stratmap_parcels")
    assert base.transport == "county_file" and base.derived_lot_area
    from dataclasses import replace
    with pytest.raises(ValueError, match="published \\(mapped\\) or derived"):
        replace(base, field_map={**base.field_map, "lot_sqft": "GIS_AREA"})


def test_county_file_reads_polygons_for_a_derived_area():
    src = (REPO / "harvesters" / "enrichment" / "county_file.py").read_text(encoding="utf-8")
    assert "geo = bool((cfg.centroid or cfg.derived_lot_area) and shp_name and shx_name and prj_name" in src
