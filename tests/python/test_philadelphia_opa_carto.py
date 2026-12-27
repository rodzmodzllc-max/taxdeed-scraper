"""Philadelphia OPA properties through the Carto SQL API (2026-12-27;
docs/enrichment-gaps-2026-12-27.md item 7). FIXTURE answers only."""
from __future__ import annotations

import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(1, str(REPO / "scripts"))

from harvesters.enrichment import parcels as P, sources as S  # noqa: E402
import enrich_statewide_parcels as ESP  # noqa: E402


def cfg():
    return next(c for c in S.all_sources() if c.source_id == "pa_philadelphia_opa_properties")


def test_config_is_a_cleared_attribute_only_layer_that_never_reads_an_owner():
    c = cfg()
    assert (c.transport, c.carto_table, c.id_field, c.counties) == ("carto", "opa_properties_public", "parcel_number", ("Philadelphia",))
    assert P.enrichment_allowed(c)[0]
    assert not any("owner" in f or "mailing" in f for f in c.out_fields())


def test_query_is_one_select_with_quoted_ids():
    url = P.query_urls(cfg(), "Philadelphia", ["000000002", "000000001"])[0]
    q = parse_qs(urlparse(url).query)["q"][0]
    assert q.startswith("SELECT ") and " FROM opa_properties_public WHERE parcel_number IN ('000000001','000000002')" in q


def test_bad_carto_configs_are_refused():
    with pytest.raises(ValueError):
        P.ParcelSourceConfig(source_id="x", state="PA", agency="a", dataset="d", landing_url="https://e.gov",
                             layer_url="https://phl.carto.com/api/v2/sql", transport="carto", carto_table="t; drop",
                             id_field="parcel_number", id_rule="exact", field_map={}, licence="l", publication_status="APPROVED")


def test_run_maps_values_and_skips_an_estimated_year_built():
    rows = [{"id": "1", "state": "PA", "county": "Philadelphia", "parcel": "000000001", "field_provenance": {}},
            {"id": "2", "state": "PA", "county": "Philadelphia", "parcel": "000000002", "field_provenance": {}}]
    answer = {"rows": [
        {"parcel_number": "000000001", "market_value": 12000, "total_area": 1500, "category_code_description": "VACANT LAND",
         "building_code_description": "VACANT LAND RESIDE < ACRE", "year_built": "1920", "year_built_estimate": "Y"},
        {"parcel_number": "000000002", "market_value": 90000, "total_area": 900, "category_code_description": "SINGLE FAMILY",
         "building_code_description": "ROW 2 STY MASONRY", "year_built": "1925", "year_built_estimate": None,
         "total_livable_area": 1100, "number_of_bedrooms": 3, "number_of_bathrooms": 1}]}
    writes = {}
    ESP.run("PA", rows, lambda url: answer, write=lambda i, f: writes.__setitem__(i, f), recorded_at="2026-12-27T00:00:00+00:00", cfg=cfg())
    assert writes["1"]["market"] == 12000 and writes["1"]["lot_sqft"] == 1500 and "year_built" not in writes["1"]
    assert writes["2"]["year_built"] == 1925 and writes["2"]["bedrooms"] == 3


def test_an_error_answer_is_a_failed_read():
    rows = [{"id": "1", "state": "PA", "county": "Philadelphia", "parcel": "000000001", "field_provenance": {}}]
    rep = ESP.run("PA", rows, lambda url: {"error": ["x"]}, write=lambda i, f: None, recorded_at="2026-12-27T00:00:00+00:00",
                  cfg=cfg(), retries=0)
    assert rep["failed_queries"] == 1 and rep["rows_written"] == 0
