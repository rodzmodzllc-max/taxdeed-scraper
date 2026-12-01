"""Bedrooms / bathrooms from Florida county property-appraiser layers (owner,
2026-11-30: "It should be for all that show a house"; migration 047). Live
samples matched 13 of 15 (2026-11-30, PR notes); here: the configs and the
factory rules - published counts only, half baths as 0.5, a whole building's
count never written."""
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))

from harvesters.enrichment import parcels as P  # noqa: E402
from harvesters.enrichment import sources as S  # noqa: E402
from harvesters.governance import permissions as PERM  # noqa: E402

CFG = {c.source_id: c for c in S._ALL if c.source_id in S.FL_BEDBATH_SOURCE_IDS}


def plan(sid, attrs, row=None):
    cfg = CFG[sid]
    m = P.MatchResult(row_id="r", status="MATCHED", key="k", feature={"attributes": attrs, "geometry": None})
    return P.plan_update(cfg, row or {"county": cfg.counties[0]}, m, recorded_at="t")[0]


def test_six_counties_write_only_bedrooms_and_bathrooms():
    assert {c.counties[0] for c in CFG.values()} == {"Hillsborough", "Lee", "Miami-Dade", "Volusia", "Orange", "Broward"}
    for sid, c in CFG.items():
        assert c.written_columns() == {"bedrooms", "bathrooms"}, sid
        assert c.fill_blank_only and not c.centroid and P.enrichment_allowed(c)[0], sid
        assert PERM.authorize(sid, "enrich", state="FL").allowed and not PERM.authorize(sid, "redistribute", state="FL").allowed


def test_counts_as_published_and_half_baths_as_half():
    assert plan("fl_hillsborough_pa_parcels", {"tBEDS": 3, "tBATHS": 2}) == {"bedrooms": 3, "bathrooms": 2}
    assert plan("fl_miami_dade_pa_parcels", {"BEDROOM_COUNT": 3, "BATHROOM_COUNT": 2, "HALF_BATHROOM_COUNT": 1}) == {"bedrooms": 3, "bathrooms": 2.5}
    assert plan("fl_orange_pa_parcels", {"BEDS": 3, "BATH": 2.5}) == {"bedrooms": 3, "bathrooms": 2.5}


@pytest.mark.parametrize("beds,baths", [(449, 120), (0, 0), (None, None)])
def test_a_whole_building_or_nothing_is_never_written(beds, baths):
    assert plan("fl_miami_dade_pa_parcels", {"BEDROOM_COUNT": beds, "BATHROOM_COUNT": baths, "HALF_BATHROOM_COUNT": 0}) == {}


def test_orange_matches_on_the_fdor_alternate_key():
    c = CFG["fl_orange_pa_parcels"]
    assert c.row_id_column == "fdor_alt_key"
    idx = P.index_features(c, [{"attributes": {"PARCEL": "312410901500180", "BEDS": 3, "BATH": 2.5}}], "Orange")
    rows = [{"id": "a", "county": "Orange", "parcel": "102431901500180", "fdor_alt_key": "312410901500180"}]
    assert [m.status for m in P.match_rows(c, rows, idx)] == ["MATCHED"]


def test_the_runner_reads_the_new_columns():
    sys.path.insert(0, str(REPO / "scripts"))
    import enrich_statewide_parcels as ESP  # noqa: PLC0415
    assert {"fdor_alt_key", "bedrooms", "bathrooms"} <= set(ESP.READ_COLUMNS)
