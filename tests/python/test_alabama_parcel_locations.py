"""Alabama locations (2026-12-09): the ADOR transcript parcel rule, the
row-side rule / query spelling plumbing, and the registered county layers.

Every identifier below is SYNTHETIC (shaped like an ADOR transcript parcel,
never a real listing's number)."""
from __future__ import annotations

import csv
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from harvesters.enrichment import parcels as P  # noqa: E402
from harvesters.enrichment import sources as S  # noqa: E402

AL = [c for c in S.all_sources() if c.state == "AL"]
CODE = "99"                         # not a real ADOR county code
# Synthetic 16-digit county parcel number. Its range (digits 3-4) starts with 0,
# so the one-digit-range form (Shelby County) exists for it too.
PPIN = "1204567890123456"


@pytest.mark.parametrize("tail", ["", "0", "00", "0000", "0100"])
def test_rule_keeps_the_sixteen_digits_after_the_county_code(tail):
    assert P.normalize_id(CODE + PPIN + tail, "al_ador_ppin") == PPIN


@pytest.mark.parametrize("value", [
    CODE + PPIN[:13],                # a 15-digit account: no sub-parcel digits
    CODE + PPIN[:15],                # 17 digits
    CODE + PPIN + "000",             # 21 digits: no known form
    CODE + "000000" + PPIN[6:] + "0000",   # township / range / section all zero: a placeholder
    "",
])
def test_rule_yields_no_key_for_other_shapes(value):
    assert P.normalize_id(value, "al_ador_ppin") is None


# How each layer stores the synthetic PPIN above (read live per layer, 2026-12-09).
STORED = {
    None: PPIN,                                       # the 16 digits as they are
    "ppin_dot3": "1204567890123.456",                 # Mobile (until 2026-12-30)
    "mobile_dot": "1204567890123.456",                # Mobile: sub-parcel without trailing zeros
    "ppin_dashed": "12-04-56-7-890-123.456",          # Madison
    "ppin_r1_spaced": "12 4 56 7 890 123.456",        # Shelby: one-digit range
    "ppin_q2_spaced": "12 04 56 07 890 123.456",      # Russell: two-digit quarter
}


def test_layers_registered_once_per_county():
    counties = [c.counties for c in AL]
    assert sorted(x for (x,) in counties) == sorted(
        ["Jefferson", "Montgomery", "Mobile", "Calhoun", "Etowah", "Talladega", "Houston", "Morgan", "Baldwin",
         # Outlines in all states (2026-12-09)
         "Shelby", "Russell", "Dallas", "Macon", "Barbour", "DeKalb", "Madison"])


@pytest.mark.parametrize("value,rule,key", [
    (CODE + PPIN + "0000", "al_ppin_r1", "124567890123456"),
    (CODE + "1214567890123456", "al_ppin_r1", None),          # a range of 10 or more: never guessed
    (CODE + PPIN, "al_ppin_q2", "12045607890123456"),
    (CODE + PPIN[:13], "al_ppin_q2", None),
])
def test_width_rules_rewrite_only_a_sixteen_digit_number(value, rule, key):
    assert P.normalize_id(value, rule) == key


@pytest.mark.parametrize("cfg", AL, ids=lambda c: c.source_id)
def test_each_layer_is_cleared_and_scoped_like_maricopa(cfg):
    assert cfg.centroid and cfg.columns_verified and cfg.publication_status == "APPROVED"
    # 2026-12-27 (gap list item 6): Jefferson and Montgomery also give the situs address and values;
    # never an owner or mailing column, and never Mobile (its licence: only to place listings).
    VALUES = {"al_jefferson_county_parcels": {"address": "ADDR_APR", "assessed": "AssdValue", "acreage": "ACRES_APR"},
              "al_montgomery_county_parcels": {"address": "PropertyAddr1", "land_value": "TotalLandValue",
                                               "improvement_value": "TotalImpValue", "market": "TotalValue"}}
    assert cfg.field_map == VALUES.get(cfg.source_id, {}) and cfg.row_source_ids == ("al_ador_transcripts",)
    assert not any(k in a.lower() for a in cfg.field_map.values() for k in ("owner", "mail", "name"))
    width = {"ppin_r1_spaced": "al_ppin_r1", "ppin_q2_spaced": "al_ppin_q2",
             "mobile_dot": "al_mobile_ppin"}  # 2026-12-30: Mobile's own spelling (live 10/10)
    assert cfg.row_id_rule == width.get(cfg.query_spelling, "al_ador_ppin")
    assert cfg.id_rule == "digits" and cfg.id_query == "normalized" and cfg.query_spelling in STORED
    ok, why = P.enrichment_allowed(cfg)
    assert ok, why


@pytest.mark.parametrize("cfg", AL, ids=lambda c: c.source_id)
def test_query_asks_for_the_layer_spelling_of_the_row_key(cfg):
    (url,) = P.query_urls(cfg, cfg.counties[0], [CODE + PPIN + "0000", CODE + PPIN[:13]])
    where = parse_qs(urlparse(url).query)["where"][0]
    if cfg.query_spelling == "mobile_dot":
        # Mobile writes a 15-digit transcript number as the whole parcel, sub .000 (live 10/10, 2026-12-30).
        assert where == f"{cfg.id_field} IN ('{PPIN[:13]}.000','{STORED[cfg.query_spelling]}')"
        return
    assert where == f"{cfg.id_field} IN ('{STORED[cfg.query_spelling]}')"


@pytest.mark.parametrize("cfg", AL, ids=lambda c: c.source_id)
def test_match_uses_the_row_rule_and_the_layer_rule(cfg):
    stored = STORED[cfg.query_spelling]
    feats = [{"attributes": {cfg.id_field: stored}, "geometry": {"rings": [[[-86.8, 33.5], [-86.7, 33.5], [-86.7, 33.6], [-86.8, 33.5]]]}}]
    idx = P.index_features(cfg, feats)
    rows = [{"id": "a", "county": cfg.counties[0], "parcel": CODE + PPIN + "0000"},
            {"id": "b", "county": cfg.counties[0], "parcel": CODE + PPIN[:13]},
            {"id": "c", "county": cfg.counties[0], "parcel": CODE + "9" + PPIN[1:]}]
    got = {m.row_id: m.status for m in P.match_rows(cfg, rows, idx)}
    # Mobile reads a 15-digit number as the whole parcel (sub .000), a different parcel here.
    b = "UNMATCHED" if cfg.row_id_rule == "al_mobile_ppin" else "NO_IDENTIFIER"
    assert got == {"a": "MATCHED", "b": b, "c": "UNMATCHED"}


def test_two_features_for_one_key_stay_ambiguous():
    cfg = next(c for c in AL if c.counties == ("Jefferson",))
    idx = P.index_features(cfg, [{"attributes": {"PID": PPIN}}, {"attributes": {"PID": " " + PPIN}}])
    (m,) = P.match_rows(cfg, [{"id": "a", "county": "Jefferson", "parcel": CODE + PPIN}], idx)
    assert m.status == "AMBIGUOUS"


def test_row_rule_needs_a_normalized_arcgis_query():
    with pytest.raises(ValueError):
        P.ParcelSourceConfig(source_id="x", state="AL", agency="a", dataset="d", landing_url="https://h/",
                             layer_url="https://h/MapServer/0", id_field="PID", id_rule="digits", field_map={},
                             licence="", publication_status="APPROVED", row_id_rule="al_ador_ppin")


def test_permission_rows_match_the_maricopa_model():
    with open(ROOT / "data" / "source_permissions.csv", encoding="utf-8", newline="") as f:
        # The attribute ('*') records; the outline records (dataset
        # parcel_boundary_geometry) are pinned by test_parcel_boundary_layers.py.
        rows = [r for r in csv.DictReader(f) if r["source_id"] in {c.source_id for c in AL} and r["dataset"] == "*"]
    assert len(rows) == 2 * len(AL)
    assert {(r["source_id"], r["operation"]) for r in rows} == {(c.source_id, op) for c in AL for op in ("enrich", "fetch")}
    for r in rows:
        assert (r["status"], r["evidence_type"]) == ("OWNER_PERMISSION_REQUIRED", "INTERNAL_RISK_ACCEPTANCE")
        assert (r["effective_on"], r["expires_on"], r["conditions"]) == ("2026-12-09", "2027-04-12", "excluded_from_paid_tier")
        assert r["jurisdiction"] == "AL"


def test_location_pass_plans_alabama_rows_on_their_county_layer():
    from harvesters.enrichment import geocode as G
    for cfg in AL:
        row = {"id": "a", "state": "AL", "county": cfg.counties[0], "parcel": CODE + PPIN,
               "source_id": "al_ador_transcripts", "latitude": None, "longitude": None}
        cls, src = G.plan_row(row)
        assert (cls, src.source_id) == ("MISSING", cfg.source_id)
        other = dict(row, source_id="some_other_source")
        assert G.plan_row(other)[0] != "MISSING"
