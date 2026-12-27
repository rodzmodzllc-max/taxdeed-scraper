"""Texas data quality (2026-12-27; docs/enrichment-gaps-2026-12-27.md item 8).

A parcel layer's market value far above the same feature's own land +
improvement values is a total over several accounts, not this parcel's
value: it is never written, and one the same source stored earlier is
cleared. Another source's value is never touched. FIXTURE data only."""
from __future__ import annotations

import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(1, str(REPO / "scripts"))

from harvesters.enrichment import parcels as P, sources as S  # noqa: E402
import enrich_statewide_parcels as ESP  # noqa: E402

NOW = "2026-12-27T00:00:00+00:00"


def cfg():
    return next(c for c in S.all_sources() if c.source_id == "tx_hcad_parcels")


def test_rule():
    assert P.market_not_the_parcels({"market": 2_087_858, "land_value": 5_134, "improvement_value": 28_241})
    assert P.market_not_the_parcels({"market": 90_000, "land_value": 5_134, "improvement_value": 28_241}) is None
    assert P.market_not_the_parcels({"market": 2_087_858}) is None            # nothing to compare against
    assert P.market_not_the_parcels({"market": 5, "land_value": 0, "improvement_value": 0}) is None


def _feature(c, market):
    f = {v: None for v in c.field_map.values()}
    inv = {k: v for k, v in c.field_map.items()}
    f[c.id_field] = "000000000001"
    if "market" in inv:
        f[inv["market"]] = market
    if "land_value" in inv:
        f[inv["land_value"]] = 5_134
    if "improvement_value" in inv:
        f[inv["improvement_value"]] = 28_241
    return {"attributes": f, "geometry": None}


def _row(**kw):
    r = {"id": "1", "state": "TX", "county": "Harris", "case_no": "000000000001", "source_id": "tx_lgbs",
         "harvester_source": "tx_lgbs", "market": None, "land_value": None, "improvement_value": None,
         "field_provenance": {}}
    r.update(kw)
    return r


def test_never_written_and_a_stored_one_from_the_same_source_is_cleared():
    c = cfg()
    if not {"market", "land_value", "improvement_value"} <= set(c.field_map):
        return
    feats = [_feature(c, 2_087_858)]
    fetch = lambda url: {"features": feats}  # noqa: E731
    writes = []
    ESP.run("TX", [_row()], fetch, write=lambda i, f: writes.append(f), recorded_at=NOW, cfg=c)
    assert writes and "market" not in writes[0] and writes[0]["land_value"] == 5_134

    stored = _row(market=2_087_858, land_value=5_134, improvement_value=28_241,
                  field_provenance={"market": {"source": "statewide_parcel", "source_id": c.source_id}})
    writes = []
    ESP.run("TX", [stored], fetch, write=lambda i, f: writes.append(f), recorded_at=NOW, cfg=c)
    assert writes and writes[0]["market"] is None and "market" not in writes[0]["field_provenance"]

    other = _row(market=2_087_858, field_provenance={"market": {"source": "county_list", "source_id": "tx_lgbs"}})
    writes = []
    ESP.run("TX", [other], fetch, write=lambda i, f: writes.append(f), recorded_at=NOW, cfg=c)
    assert not any("market" in w for w in writes)                             # another source's value stays
