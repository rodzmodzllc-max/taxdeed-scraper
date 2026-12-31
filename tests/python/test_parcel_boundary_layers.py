"""Parcel outlines in every state (product owner, 2026-12-09: "Yes outlines on
all properties").

The official government parcel layers the attribute enrichment reads become
boundary sources (harvesters/boundary/sources.py LAYER_SOURCES), joined with
the enrichment's own exact rule, gated by interim permission records for
dataset parcel_boundary_geometry, seeded by migration 057, refreshed by
.github/workflows/parcel-boundaries-layers.yml. Offline: no network, no
database.
"""
from __future__ import annotations

import csv
import json
import re
import sys
import urllib.error
import urllib.parse
from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(REPO / "scripts"))

from harvesters.boundary import sources as S  # noqa: E402
from harvesters.enrichment import sources as ES  # noqa: E402
from harvesters.governance import permissions as P  # noqa: E402
from harvesters.governance import source_approvals as A  # noqa: E402

import parcel_boundary_refresh as R  # noqa: E402

TODAY = date(2026, 12, 10)
EXPIRES = "2027-04-12"
DS = S.LAYER_DATASET
LAYERS = {s.source_id: s for s in S.LAYER_SOURCES}
# TxGIO StratMap (2026-12-24, owner: "We need outlines on texas now"): a
# published CC0 licence, not the owner's interim acceptance - its records,
# register row and migration (073) are checked in test_parcel_outlines_texas.py.
STRATMAP = "tx_txgio_stratmap_parcels"
# The Pennsylvania PASDA layers (2026-12-24) rest on the publisher's own terms
# too; checked in test_parcel_outlines_pa_pasda.py.
PUBLISHED_TERMS_LAYERS = {STRATMAP, *ES.OUTLINE_SOURCE_IDS_2026_12_24_PA, "pa_monroe_pasda_parcels"}  # Monroe: PASDA, 2026-12-30
INTERIM_LAYERS = {k: v for k, v in LAYERS.items() if k not in PUBLISHED_TERMS_LAYERS}
M057 = (REPO / "scripts/migrations/057_parcel_boundary_layer_sources.sql").read_text(encoding="utf-8")
M058 = (REPO / "scripts/migrations/058_parcel_boundary_sources_all_states.sql").read_text(encoding="utf-8")
# The layers PR 365 added (057) and the ones "Outlines in all states" added (058).
# Waukesha (2026-12-30) is seeded by 085, not 058.
OUTLINE_085 = set(ES.OUTLINE_SOURCE_IDS_2026_12_30_WI)
ALL_STATES_IDS = {sid for sid in S.LAYER_SOURCE_IDS
                  if sid.startswith(("al_", "tn_", "mn_", "wi_")) or sid == "sc_york_county_parcels"} - OUTLINE_085
M059 = (REPO / "scripts/migrations/059_parcel_boundary_outline_sources.sql").read_text(encoding="utf-8")
# Outline-only layers (owner, 2026-12-09: "Outlines in all states"): no attribute column, no '*' record.
OUTLINE_059 = set(ES.OUTLINE_SOURCE_IDS_2026_12_09)
M061 = (REPO / "scripts/migrations/061_parcel_boundary_outline_sources_tx.sql").read_text(encoding="utf-8")
OUTLINE_061 = set(ES.OUTLINE_SOURCE_IDS_2026_12_09_TX)    # ten more Texas layers, seeded by 061
OUTLINE_ONLY = OUTLINE_059 | OUTLINE_061
# Outlines on every state (owner 2026-12-30): seeded by 082, not by 057.
OUTLINE_082 = set(ES.OUTLINE_SOURCE_IDS_2026_12_30)
WORKFLOW = (REPO / ".github/workflows/parcel-boundaries-layers.yml").read_text(encoding="utf-8")
PERM_ROWS = list(csv.DictReader((REPO / "data/source_permissions.csv").open(newline="", encoding="utf-8")))


# --- which layers ------------------------------------------------------------

def test_every_listed_layer_is_a_boundary_source_and_florida_keeps_the_dor_files():
    assert set(LAYERS) == set(S.LAYER_SOURCE_IDS)
    assert all(s.state != "FL" for s in LAYERS.values())
    states = {s.state for s in LAYERS.values()}
    assert {"AZ", "CO", "LA", "MI", "MO", "OK", "PA", "SC", "TX", "AL", "TN", "MN", "WI"} <= states


def test_only_approved_verified_polygon_layers_qualify():
    by_id = {c.source_id: c for c in ES.all_sources()}
    for sid, src in LAYERS.items():
        cfg = by_id[sid]
        assert src.enrichment is cfg and S.layer_qualifies(cfg) == ""
        assert cfg.columns_verified
        assert cfg.publication_status == "APPROVED" or sid in S.OWNER_DISPLAY_APPROVED, sid
    # Point layers, tables, UNREVIEWED layers and per-county files never are.
    for sid in ("sc_horry_address_points", "co_douglas_property_locations", "co_douglas_property_improvements",
                "tx_jim_wells_cad_parcels", "la_ebr_tax_roll"):
        assert sid not in S.SOURCES, sid
    assert S.layer_qualifies(by_id["tx_jim_wells_cad_parcels"]) == "PUBLICATION_NOT_APPROVED"
    # The one per-county file source with a polygon read path (2026-12-24).
    assert S.layer_qualifies(by_id["tx_txgio_stratmap_parcels"]) == ""
    assert S.COUNTY_FILE_OUTLINE_SOURCES == frozenset({STRATMAP})


def test_wisconsin_v12_outlines_are_owner_approved_but_its_attributes_stay_unreviewed():
    # "Outlines in all states" (2026-12-09): the V12 layer is a boundary source
    # for the counties with listings; the attribute enrichment still refuses it.
    from harvesters.enrichment import parcels as EP
    cfg = next(c for c in ES.all_sources() if c.source_id == "wi_sco_v12_parcels")
    assert cfg.publication_status == "UNREVIEWED" and "Outlines in all states" in S.OWNER_DISPLAY_APPROVED[cfg.source_id]
    assert LAYERS["wi_sco_v12_parcels"].counties == ("Dane", "Sauk")
    assert not EP.enrichment_allowed(cfg)[0]
    assert set(S.OWNER_DISPLAY_APPROVED) == {"wi_sco_v12_parcels"}


def test_the_join_is_the_enrichment_layers_own():
    for src in LAYERS.values():
        assert src.feature_key_field == src.record_key == "_bkey" and src.id_rule == "exact"
        assert src.permission_dataset == DS and src.layer_url == src.enrichment.layer_url
    assert LAYERS["la_ebr_tax_parcels"].counties == ("East Baton Rouge",)
    assert LAYERS["az_maricopa_assessor_parcels"].counties == ("Maricopa",)
    assert LAYERS["co_oit_public_parcels"].counties == ()      # statewide, filtered per county in the query


# --- permission ----------------------------------------------------------------

def test_each_layer_has_exactly_fetch_store_display_records_for_its_geometry():
    for sid, src in INTERIM_LAYERS.items():
        rows = [r for r in PERM_ROWS if r["source_id"] == sid and r["dataset"] == DS]
        assert sorted(r["operation"] for r in rows) == ["display", "fetch", "store"], sid
        for r in rows:
            assert r["jurisdiction"] == src.state
            assert r["status"] == "OWNER_PERMISSION_REQUIRED" and r["evidence_type"] == "INTERNAL_RISK_ACCEPTANCE"
            assert r["effective_on"] == "2026-12-09" and r["expires_on"] == EXPIRES
            assert "excluded_from_paid_tier" in r["conditions"].split("|")
            assert "Yes outlines on all properties" in r["reviewer"] + r["reason"]


def test_each_layer_is_runnable_and_displayable_until_the_interim_expires():
    for src in INTERIM_LAYERS.values():
        r = S.readiness(src, today=TODAY)
        assert r["runnable"] and r["display_allowed"], (src.source_id, r)
        assert r["display_reason"] == "ALLOWED_INTERIM"
        late = S.readiness(src, today=date(2027, 4, 13))
        assert not late["runnable"] and not late["display_allowed"] and late["display_reason"] == "EXPIRED"


def test_the_geometry_records_never_change_the_attribute_decisions():
    # A parcel layer's '*' fetch record (the attribute enrichment's) still
    # decides when no dataset is named; the geometry records only when it is.
    for sid, src in INTERIM_LAYERS.items():
        attr = P.authorize(sid, "fetch", state=src.state, today=TODAY)
        geo = P.authorize(sid, "fetch", state=src.state, dataset=DS, today=TODAY)
        assert geo.allowed and attr.record_line != geo.record_line
        star = [r for r in PERM_ROWS if r["source_id"] == sid and r["dataset"] == "*" and r["operation"] == "fetch"]
        if sid == "wi_sco_v12_parcels":
            assert not attr.allowed          # its '*' records stay unreviewed: no attribute fetch
        elif star:
            assert attr.allowed
        else:                                # an outline-only layer (2026-12-09) has no attribute record
            assert attr.reason_code == "NO_RECORD", sid
        assert P.authorize(sid, "display", state=src.state, today=TODAY).reason_code == "NO_RECORD"
        for op in ("redistribute", "fetch_via_proxy", "enrich"):
            d = P.authorize(sid, op, state=src.state, dataset=DS, today=TODAY)
            assert not (d.allowed and d.record_line in {
                i + 2 for i, r in enumerate(PERM_ROWS) if r["source_id"] == sid and r["dataset"] == DS}), (sid, op)
    assert P.authorize("co_oit_public_parcels", "redistribute", state="CO", today=TODAY).reason_code == "RESTRICTED"


def _rec(**kw):
    base = dict(source_id="src", provider="p", dataset="*", publisher="p", jurisdiction="FL", operation="fetch",
                status="APPROVED", evidence_type="PUBLISHED_LICENSE", evidence_ref="x", evidence_date="2026-01-01",
                reviewer="r", effective_on="2026-01-01", expires_on="2027-12-31", conditions="", attribution="a",
                last_verified_on="2026-01-01", reason="r")
    base.update(kw)
    return base


def _perms(*rows):
    return P.Permissions(P.parse([dict(r) for r in rows]))


def test_a_named_dataset_record_beats_star_but_never_a_star_block():
    named = _rec(dataset="parcel_boundary_geometry", status="OWNER_PERMISSION_REQUIRED",
                 evidence_type="INTERNAL_RISK_ACCEPTANCE")
    p = _perms(_rec(), named)
    assert p.authorize("src", "fetch", state="FL", dataset=DS, today=TODAY).basis == "INTERIM"
    assert p.authorize("src", "fetch", state="FL", today=TODAY).basis == "DOCUMENTED"
    for status in ("BLOCKED", "RESTRICTED"):
        blocked = _perms(_rec(status=status, evidence_type="PUBLISHED_TERMS" if status == "RESTRICTED" else "NO_EVIDENCE"),
                         named)
        assert not blocked.authorize("src", "fetch", state="FL", dataset=DS, today=TODAY).allowed
    # Two named records for one scope are still a conflict.
    assert _perms(named, named).authorize("src", "fetch", state="FL", dataset=DS,
                                          today=TODAY).reason_code == "CONFLICT"


# --- the approval register and migration 057 -------------------------------------

def test_register_rows_say_what_they_are():
    reg = A.load()
    for sid, src in INTERIM_LAYERS.items():
        a = reg[sid]
        assert a.basis == "OWNER_INTERIM_ACCEPTANCE" and a.status == "APPROVED_WITH_CONDITIONS"
        assert a.decided_on == "2026-12-09" and a.evidence_supplied_on == "2026-12-09"
        assert '"Yes outlines on all properties"' in a.evidence_ref
        if sid in ALL_STATES_IDS or sid in OUTLINE_ONLY:
            assert '"Outlines in all states"' in a.evidence_ref
        assert a.evidence_sender == "" and a.evidence_received_on == ""       # nothing invented
        assert "not the source's permission" in a.evidence_limitation and EXPIRES in a.evidence_limitation
        assert a.permitted_activities == ("fetch", "store", "display")
        assert "paid" in a.excluded_scope and "owner names" in a.excluded_scope
        assert a.attribution_complete and a.last_successful_refresh == "NEVER"
        assert a.covered_datasets[0].startswith(f"{sid} <- ") and "MAPPED" in a.covered_datasets[0]
    assert not A.validate(list(reg.values()))


@pytest.mark.parametrize("name", ["057", "058", "059", "061"])
def test_migrations_057_058_059_and_061_seed_every_layer_from_the_register_and_are_additive(name):
    reg = A.load()
    sql = {"057": M057, "058": M058, "059": M059, "061": M061}[name]
    ids = {"057": set(INTERIM_LAYERS) - ALL_STATES_IDS - OUTLINE_ONLY - OUTLINE_082 - OUTLINE_085, "058": ALL_STATES_IDS, "059": OUTLINE_059,
           "061": OUTLINE_061}[name]
    assert ids
    for sid in ids:
        a = reg[sid]
        assert f"('{sid}', '{LAYERS[sid].state}'" in sql
        for v in (a.credit, a.change_notice, a.disclaimer, a.metadata_url, a.expected_refresh_cadence):
            assert "'" + v.replace("'", "''") + "'" in sql, (sid, v[:40])
    for sid in set(LAYERS) - ids:
        assert f"('{sid}'," not in sql, sid                  # each layer is seeded by exactly one file
    code = "\n".join(l for l in sql.splitlines() if not l.strip().startswith("--")).lower()
    assert "on conflict (source_id) do nothing;" in code
    for bad in ("delete ", "drop ", "truncate", "update ", "alter "):
        assert bad not in code, bad
    assert "not applied" in sql.lower()


def test_outline_only_layers_map_no_column_and_hold_only_geometry_records():
    by_id = {c.source_id: c for c in ES.all_sources()}
    assert OUTLINE_ONLY <= set(LAYERS)
    assert {LAYERS[s].state for s in OUTLINE_ONLY} == {"PA", "MO", "MI", "TX"}
    for sid in OUTLINE_ONLY:
        cfg = by_id[sid]
        assert cfg.written_columns() == frozenset() and not cfg.centroid and cfg.field_map == {}
        assert len(cfg.counties) == 1 and cfg.layer_url.startswith("https://")
        assert not [r for r in PERM_ROWS if r["source_id"] == sid and r["dataset"] != DS], sid


# --- the read --------------------------------------------------------------------

class _Resp:
    def __init__(self, body):
        self.body = json.dumps(body).encode()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return self.body


def sq(x, y, h=0.0003):
    return {"type": "Polygon", "coordinates": [[[x, y], [x + h, y], [x + h, y + h], [x, y + h], [x, y]]]}


META = {"geometryType": "esriGeometryPolygon", "objectIdField": "OBJECTID", "supportedQueryFormats": "JSON, geoJSON"}


def layer_opener(features_for, meta=META, seen=None):
    """A fake ArcGIS layer: metadata, then /query answered by features_for(where)."""
    def opener(req, timeout):
        url = req.full_url
        if url.endswith("?f=json"):
            return _Resp(meta)
        form = dict(urllib.parse.parse_qsl(req.data.decode()))
        if seen is not None:
            seen.append(form)
        got = features_for(form["where"])
        return _Resp(got if isinstance(got, (dict, str)) else {"type": "FeatureCollection", "features": got})
    return opener


AZ = LAYERS["az_maricopa_assessor_parcels"]


def az_rows(*parcels):
    return [{"id": f"p{i}", "state": "AZ", "county": "Maricopa", "parcel": v, "source_id": "az_maricopa_state_cp_list"}
            for i, v in enumerate(parcels)]


def feat(apn, oid, x=-112.0):
    return {"type": "Feature", "properties": {"APN": apn, "OBJECTID": oid}, "geometry": sq(x, 33.4)}


def read(src, rows, opener):
    recs, _ = R.layer_records(src, rows)
    return recs, R.layer_read(src, recs, opener=opener, sleep=lambda s: None)


def test_a_layer_read_joins_exactly_one_feature_per_key_with_the_layers_own_rule():
    seen = []
    recs, (status, feats, _) = read(AZ, az_rows("101-01-001", "101-01-002", "101-01-003"), layer_opener(
        lambda where: [feat("10101001", 1), feat("10101002", 2, x=-111.95), feat("10101002", 3, x=-111.9)], seen=seen))
    assert status == "COMPLETE"
    from harvesters.boundary import plan as PL
    plan = PL.plan_refresh(recs, feats, {}, AZ, read_status=status, observed_at="2026-12-10T00:00:00Z")
    assert [r["property_id"] for r in plan["rows"]] == ["p0"]
    assert plan["counts"]["ambiguous"] == 1 and plan["counts"]["unmatched"] == 1
    row = plan["rows"][0]
    assert row["parcel"] == "101-01-001" and row["source_feature_id"] == "1"
    assert row["match_method"] == "EXACT_PARCEL_ID" and row["source_id"] == AZ.source_id
    # Only the identifier, the feature id and geometry are asked for.
    assert seen[0]["outFields"] == "APN,OBJECTID" and seen[0]["f"] == "geojson"
    assert seen[0]["returnGeometry"] == "true" and seen[0]["outSR"] == "4326"


def test_several_certificates_on_one_maricopa_parcel_all_get_its_outline():
    # One state-held certificate per tax year: the same APN on several rows.
    rows = az_rows("101-01-001", "101-01-001", "10101001", "101-01-002", "101-01-002", "101-01-003")
    recs, (status, feats, _) = read(AZ, rows, layer_opener(
        lambda where: [feat("10101001", 1), feat("10101002", 2, x=-111.95), feat("10101002", 3, x=-111.9),
                       feat("10101003", 4, x=-111.8)]))
    assert status == "COMPLETE"
    from harvesters.boundary import plan as PL
    plan = PL.plan_refresh(recs, feats, {}, AZ, read_status=status, observed_at="2026-12-10T00:00:00Z")
    by = {r["property_id"]: r for r in plan["rows"]}
    assert sorted(by) == ["p0", "p1", "p2", "p5"]              # p3/p4: their APN has two features
    assert {by[p]["source_feature_id"] for p in ("p0", "p1", "p2")} == {"1"} and by["p5"]["source_feature_id"] == "4"
    assert len({by[p]["match_key"] for p in ("p0", "p1", "p2")}) == 1 != len({by["p0"]["match_key"], by["p5"]["match_key"]})
    assert [by[p]["parcel"] for p in ("p0", "p1", "p2")] == ["101-01-001", "101-01-001", "10101001"]
    c = plan["counts"]
    assert c["shared_parcel"] == 3 and c["ambiguous"] == 2 and c["insert"] == 4 and c["deleted"] == 0


def test_a_statewide_layer_is_asked_county_by_county_and_never_matched_across_counties():
    co = LAYERS["co_oit_public_parcels"]
    rows = [{"id": "m", "state": "CO", "county": "Morgan", "parcel": "R001", "source_id": "x"},
            {"id": "s", "state": "CO", "county": "Saguache", "parcel": "R001", "source_id": "x"}]
    seen = []

    def answer(where):
        county = re.search(r"UPPER\(countyName\) = '([A-Z ]+)'", where).group(1)
        # Only Morgan publishes R001.
        return [{"type": "Feature", "properties": {"account": "R001", "parcel_id": "1", "countyName": "MORGAN",
                                                   "OBJECTID": 7}, "geometry": sq(-103.8, 40.2)}] \
            if county == "MORGAN" else []
    recs, (status, feats, _) = read(co, rows, layer_opener(answer, seen=seen))
    assert status == "COMPLETE" and len(seen) == 2
    from harvesters.boundary import plan as PL
    plan = PL.plan_refresh(recs, feats, {}, co, read_status=status, observed_at="2026-12-10T00:00:00Z")
    assert [r["property_id"] for r in plan["rows"]] == ["m"] and plan["counts"]["unmatched"] == 1


@pytest.mark.parametrize("answer", [
    {"error": {"code": 500}},
    {"type": "FeatureCollection", "features": [], "exceededTransferLimit": True},
    {"type": "FeatureCollection", "features": [], "properties": {"exceededTransferLimit": True}},
    "not a feature collection",
])
def test_any_failed_or_truncated_batch_makes_the_whole_read_incomplete(answer):
    calls = []

    def features_for(where):
        calls.append(where)
        return [feat("10101001", 1)] if len(calls) == 1 else answer
    src = replace(AZ, enrichment=replace(AZ.enrichment, batch_size=1))
    _, (status, feats, _) = read(src, az_rows("101-01-001", "101-01-002"), layer_opener(features_for))
    assert status == "INCOMPLETE" and feats == []


def test_a_transport_error_is_retried_and_only_a_lasting_one_fails_the_read():
    attempts = []

    def opener(req, timeout):
        if req.full_url.endswith("?f=json"):
            return _Resp(META)
        attempts.append(1)
        if len(attempts) < 3:
            raise OSError("reset")
        return _Resp({"type": "FeatureCollection", "features": [feat("10101001", 1)]})
    _, (status, feats, _) = read(AZ, az_rows("101-01-001"), opener)
    assert status == "COMPLETE" and len(feats) == 1 and len(attempts) == 3

    def down(req, timeout):
        if req.full_url.endswith("?f=json"):
            return _Resp(META)
        raise OSError("down")
    _, (status, feats, _) = read(AZ, az_rows("101-01-001"), down)
    assert status == "INCOMPLETE" and feats == []


@pytest.mark.parametrize("meta,reason", [
    ({**META, "geometryType": "esriGeometryPoint"}, "LAYER_NOT_POLYGON"),
    ({**META, "supportedQueryFormats": "JSON"}, "LAYER_NO_GEOJSON"),
    ({"geometryType": "esriGeometryPolygon", "supportedQueryFormats": "geoJSON", "fields": []}, "LAYER_NO_OBJECT_ID"),
    ({"error": {"code": 400}}, "LAYER_METADATA_UNREADABLE"),
])
def test_a_layer_that_is_not_a_polygon_layer_is_never_read(meta, reason):
    asked = []
    _, (status, feats, counts) = read(AZ, az_rows("101-01-001"), layer_opener(lambda w: asked.append(w) or [], meta=meta))
    extra = {"LAYER_METADATA_ERROR_ANSWER": 1} if reason == "LAYER_METADATA_UNREADABLE" else {}
    assert status == "INCOMPLETE" and feats == [] and counts == {reason: 1, **extra} and asked == []


def test_a_feature_naming_several_parcels_is_never_attached():
    _, (status, feats, counts) = read(AZ, az_rows("101-01-001"), layer_opener(
        lambda where: [{"type": "Feature", "properties": {"APN": "10101001", "OBJECTID": 1},
                        "geometry": sq(-112, 33.4)}]))
    assert status == "COMPLETE" and len(feats) == 1
    tx = LAYERS["tx_tarrant_parcels"]
    rows = [{"id": "t", "state": "TX", "county": "Tarrant", "case_no": "123", "source_id": tx.enrichment.row_source_ids[0]
             if tx.enrichment.row_source_ids else "x"}]
    recs, _ = R.layer_records(tx, rows)
    status, feats, counts = R.layer_read(tx, recs, opener=layer_opener(lambda where: [
        {"type": "Feature", "properties": {"ACCOUNT": "123", "OBJECTID": 1}, "geometry": sq(-97, 32.7)},
        {"type": "Feature", "properties": {"ACCOUNT": "123 / 124", "OBJECTID": 2}, "geometry": sq(-97.1, 32.7)},
    ]), sleep=lambda s: None)
    assert feats == [] or all(f["properties"]["_fid"] != 2 for f in feats)


def test_rows_outside_the_layers_row_scope_or_counties_are_never_joined():
    wayne = LAYERS["mi_wayne_county_parcels"]
    cfg = wayne.enrichment
    rows = [{"id": "in", "state": "MI", "county": "Wayne", "parcel": "1", "source_id": (cfg.row_source_ids or ("x",))[0]},
            {"id": "other", "state": "MI", "county": "Wayne", "parcel": "2", "source_id": "somebody_else"},
            {"id": "far", "state": "MI", "county": "Kent", "parcel": "3", "source_id": (cfg.row_source_ids or ("x",))[0]}]
    recs, counts = R.layer_records(wayne, rows)
    kept = {r["id"] for r in recs}
    assert "far" not in kept and "in" in kept
    if cfg.row_source_ids:
        assert "other" not in kept and counts["out_of_row_scope"] == 2


def test_a_socrata_read_that_reaches_its_limit_is_incomplete():
    la = LAYERS["la_ebr_tax_parcels"]
    rows = [{"id": "l", "state": "LA", "county": "East Baton Rouge", "parcel": "005-9521-7", "source_id": "x"}]
    recs, _ = R.layer_records(la, rows)

    def full(req, timeout):
        return _Resp([{":id": f"row-{i}", "assessment_num": "005-9521-7", "the_geom": sq(-91.1, 30.4)}
                      for i in range(R.SOCRATA_LIMIT)])
    assert R.layer_read(la, recs, opener=full, sleep=lambda s: None)[0] == "INCOMPLETE"

    seen = []

    def one(req, timeout):
        seen.append(req.full_url)
        return _Resp([{":id": "row-1", "assessment_num": "005-9521-7", "the_geom": sq(-91.1, 30.4)}])
    status, feats, _ = R.layer_read(la, recs, opener=one, sleep=lambda s: None)
    assert status == "COMPLETE" and len(feats) == 1 and feats[0]["properties"]["_fid"] == "row-1"
    q = urllib.parse.parse_qs(urllib.parse.urlsplit(seen[0]).query)
    assert q["$select"] == [":id,assessment_num,the_geom"]


# --- the run ---------------------------------------------------------------------

class FakeDb:
    def __init__(self, rows, row_present=True, applied=True):
        self.rows, self.row_present, self.applied = rows, row_present, applied
        self.upserts, self.refreshes, self.reads = [], [], 0

    def migration_applied(self, per_county=False):
        return self.applied

    def source_row_present(self, sid):
        return self.row_present

    def properties(self, src, county=None):
        self.reads += 1
        return list(self.rows)

    def stored(self, ids):
        return {}

    def upsert(self, sid, rows):
        self.upserts.append((sid, rows))
        return {"inserted": len(rows)}

    def record_refresh(self, sid, status, at):
        self.refreshes.append((sid, status))


def fake_read(status):
    def read_(src, recs):
        feats = [{"properties": {"_bkey": r["_bkey"], "_fid": i}, "geometry": sq(-112 + i * 0.01, 33.4)}
                 for i, r in enumerate(recs)]
        return status, feats, {}
    return read_


def test_apply_writes_matched_rows_and_prints_counts_only():
    db, lines = FakeDb(az_rows("101-01-001", "101-01-002")), []
    rc = R.run(AZ.source_id, apply=True, db=db, out=lines.append, today=TODAY, layer_reader=fake_read("COMPLETE"))
    assert rc == 0 and len(db.upserts[0][1]) == 2 and db.refreshes == [(AZ.source_id, "COMPLETE")]
    printed = "\n".join(lines)
    for v in ("101-01-001", "10101001", "101-01-002", "10101002"):
        assert v not in printed


def test_an_incomplete_layer_read_writes_nothing_and_a_dry_run_never_writes():
    db = FakeDb(az_rows("101-01-001"))
    assert R.run(AZ.source_id, apply=True, db=db, out=lambda m: None, today=TODAY,
                 layer_reader=fake_read("INCOMPLETE")) == 5
    assert db.upserts == [] and db.refreshes == [(AZ.source_id, "INCOMPLETE")]
    db = FakeDb(az_rows("101-01-001"))
    assert R.run(AZ.source_id, apply=False, db=db, out=lambda m: None, today=TODAY,
                 layer_reader=fake_read("COMPLETE")) == 0
    assert db.upserts == [] and db.refreshes == []


def test_without_the_057_source_row_nothing_is_read_or_written():
    db, lines = FakeDb(az_rows("101-01-001"), row_present=False), []
    assert R.run(AZ.source_id, apply=True, db=db, out=lines.append, today=TODAY,
                 layer_reader=lambda *a: pytest.fail("read")) == 4
    assert db.reads == 0 and db.upserts == [] and "057" in lines[-1]


def test_running_every_layer_never_lets_one_failure_stop_the_others():
    db, lines = FakeDb([]), []
    # Once the last records take effect (Monroe's outline, 2026-12-30), every source runs.
    assert R.run_layers(apply=False, db=db, out=lines.append, today=date(2026, 12, 30)) == 0
    assert sum("no active property" in l for l in lines) == len(LAYERS)


# --- the workflow ----------------------------------------------------------------

def test_workflow_is_manual_dry_run_by_default_with_a_weekly_schedule():
    assert 'cron: "5 10 * * 1"' in WORKFLOW
    assert "workflow_dispatch:" in WORKFLOW and "default: dry_run" in WORKFLOW
    assert '"$CONFIRM" != "APPLY"' in WORKFLOW and "--apply --confirm-apply" in WORKFLOW
    assert "--dry-run" in WORKFLOW and "SUPABASE_SERVICE_KEY: ${{ secrets.SUPABASE_SERVICE_KEY }}" in WORKFLOW
    assert "permissions:\n  contents: read" in WORKFLOW
    # Nothing is uploaded: CI shows counts only.
    assert "upload-artifact" not in WORKFLOW


# --- outlines in all states (2026-12-09) ------------------------------------------
# Every identifier below is SYNTHETIC, shaped like the source's own form.

def test_the_new_states_layers_are_scoped_to_their_counties_with_listings():
    assert LAYERS["tn_shelby_assessor_parcels"].counties == ("Shelby",)
    assert LAYERS["sc_york_county_parcels"].counties == ("York",)
    # 2026-12-24: St. Louis, Crow Wing and Itasca (opt-in counties of the same compilation, exact PIN shape).
    assert LAYERS["mn_mngeo_open_parcels"].counties == ("Ramsey", "Wright", "St. Louis", "Crow Wing", "Itasca")
    assert LAYERS["mn_hubbard_county_parcels"].counties == ("Hubbard",)
    assert {s.counties for s in LAYERS.values() if s.state == "AL"} >= {("Jefferson",), ("Shelby",), ("Russell",)}
    assert LAYERS["tn_shelby_assessor_parcels"].enrichment.legacy_tls_renegotiation
    assert not any(s.enrichment.legacy_tls_renegotiation for sid, s in LAYERS.items() if sid != "tn_shelby_assessor_parcels")


@pytest.mark.parametrize("value,key", [
    ("01234500000120", "0123450000012"),     # 14 characters, trailing 0 = no suffix
    ("0123450000012A", "0123450000012A"),    # a suffix letter stays
    ("0123450000012", "0123450000012"),      # the layer's own 13 characters
    (" d0123a0b000120 ", "D0123A0B00012"),
])
def test_shelby_tn_rule_writes_the_layers_tparcel(value, key):
    from harvesters.enrichment import parcels as EP
    assert EP.normalize_id(value, "tn_shelby_parcel") == key


def test_a_shelby_tn_read_asks_for_tparcel_and_joins_the_land_bank_row():
    src = LAYERS["tn_shelby_assessor_parcels"]
    rows = [{"id": "a", "state": "TN", "county": "Shelby", "parcel": "01234500000120", "source_id": "tn_shelby_landbank"},
            {"id": "b", "state": "TN", "county": "Shelby", "parcel": "01234500000130", "source_id": "another_source"}]
    seen = []
    recs, (status, feats, _) = read(src, rows, layer_opener(
        lambda where: [{"type": "Feature", "properties": {"TPARCEL": "0123450000012", "OBJECTID": 7},
                        "geometry": sq(-90.0, 35.1)}], seen=seen))
    assert [r["_bkey"] for r in recs] == ["#0123450000012"]          # the other source's row is out of scope
    assert seen[0]["where"] == "TPARCEL IN ('0123450000012')"
    assert status == "COMPLETE" and [f["properties"]["_bkey"] for f in feats] == ["#0123450000012"]


def test_the_shelby_tn_host_gets_the_legacy_renegotiation_opener_and_nothing_else_changes(monkeypatch):
    import ssl
    real = R.legacy_tls_opener
    calls = []
    monkeypatch.setattr(R, "legacy_tls_opener", lambda: (calls.append(1), lambda req, timeout: _Resp({"error": {}}))[1])
    src = LAYERS["tn_shelby_assessor_parcels"]
    status, _, counts = R.layer_read(src, [], sleep=lambda s: None)
    assert calls == [1] and status == "INCOMPLETE" and counts == {"LAYER_METADATA_UNREADABLE": 1,
                                                                    "LAYER_METADATA_ERROR_ANSWER": 1}
    # The real opener keeps certificate verification on.
    ctx = real().keywords["context"]
    assert ctx.verify_mode == ssl.CERT_REQUIRED and ctx.check_hostname


def test_an_alabama_read_uses_the_rows_rule_and_the_layers_width():
    src = LAYERS["al_russell_county_parcels"]
    rows = [{"id": "a", "state": "AL", "county": "Russell", "parcel": "99" + "1204567890123456" + "0",
             "source_id": "al_ador_transcripts"}]
    seen = []
    recs, (status, feats, _) = read(src, rows, layer_opener(
        lambda where: [{"type": "Feature", "properties": {"PARCELID": "12 04 56 07 890 123.456", "OBJECTID": 3},
                        "geometry": sq(-85.1, 32.3)}], seen=seen))
    assert recs[0]["_bkey"] == "#12045607890123456"
    assert seen[0]["where"] == "PARCELID IN ('12 04 56 07 890 123.456')"
    assert status == "COMPLETE" and len(feats) == 1


@pytest.mark.parametrize("county,parcel,asked", [
    ("Dane", "0123-456-7890-1", "UPPER(CONAME) = 'DANE' AND (PARCELID IN ('012345678901'))"),
    ("Sauk", "012-3456-78901", "UPPER(CONAME) = 'SAUK' AND (PARCELID IN ('012-3456-78901'))"),
])
def test_wisconsin_v12_asks_each_county_in_its_own_spelling(county, parcel, asked):
    src = LAYERS["wi_sco_v12_parcels"]
    stored = asked.split("('")[1].rstrip("'))")
    seen = []
    recs, (status, feats, _) = read(src, [{"id": "a", "state": "WI", "county": county, "parcel": parcel}], layer_opener(
        lambda where: [{"type": "Feature", "properties": {"PARCELID": stored, "CONAME": county.upper(), "OBJECTID": 1},
                        "geometry": sq(-89.4, 43.1)}], seen=seen))
    assert seen[0]["where"] == asked
    assert status == "COMPLETE" and len(feats) == 1 and recs[0]["_bkey"] == f"{county.upper()}#012345678901"


def test_a_statewide_minnesota_read_never_matches_across_counties():
    src = LAYERS["mn_mngeo_open_parcels"]
    rows = [{"id": "a", "state": "MN", "county": "Ramsey", "parcel": "012345678901"},
            {"id": "b", "state": "MN", "county": "Hennepin", "parcel": "012345678902"}]
    recs, (status, feats, _) = read(src, rows, layer_opener(
        lambda where: [{"type": "Feature", "properties": {"county_pin": "012345678901", "co_name": "Wright", "objectid": 1},
                        "geometry": sq(-93.1, 44.9)}]))
    assert [r["_bkey"] for r in recs] == ["RAMSEY#012345678901"]     # Hennepin is not in the layer's scope
    assert status == "COMPLETE" and feats == []                     # a Wright feature never meets a Ramsey row


def test_a_metadata_request_that_fails_once_is_retried_and_the_read_completes():
    """2026-12-09/10: four manual runs each lost layers (Fayette, Allegheny,
    Hubbard, Shelby TN) to one failed metadata request; the hosts answered on
    other runs. The metadata read is retried like a query batch."""
    tries = []
    inner = layer_opener(lambda where: [feat("10101001", 1)])

    def flaky(req, timeout):
        if req.full_url.endswith("?f=json") and not tries:
            tries.append(1)
            raise urllib.error.URLError(TimeoutError("timed out"))
        return inner(req, timeout)
    _, (status, feats, counts) = read(AZ, az_rows("101-01-001"), flaky)
    assert tries == [1] and status == "COMPLETE" and len(feats) == 1 and counts == {}


@pytest.mark.parametrize("exc,cause", [
    (urllib.error.HTTPError("u", 403, "Forbidden", {}, None), "LAYER_METADATA_HTTP_403"),
    (urllib.error.URLError(TimeoutError("timed out")), "LAYER_METADATA_TIMEOUT"),
    (urllib.error.URLError(ConnectionResetError("reset")), "LAYER_METADATA_CONNECTION"),
])
def test_a_metadata_request_that_never_answers_names_its_cause(exc, cause):
    calls = []

    def down(req, timeout):
        calls.append(1)
        raise exc
    _, (status, feats, counts) = read(AZ, az_rows("101-01-001"), down)
    assert status == "INCOMPLETE" and feats == [] and len(calls) == 1 + R.LAYER_RETRIES
    assert counts == {"LAYER_METADATA_UNREADABLE": 1, cause: 1}


def test_migration_085_seeds_waukesha_from_the_statewide_layer_and_is_additive():
    sql = (REPO / "scripts/migrations/085_parcel_boundary_source_waukesha.sql").read_text(encoding="utf-8")
    reg = A.load()
    for sid in OUTLINE_085:
        a = reg[sid]
        assert f"('{sid}', 'WI'" in sql and LAYERS[sid].state == "WI"
        for v in (a.credit, a.change_notice, a.disclaimer, a.metadata_url, a.expected_refresh_cadence):
            assert "'" + v.replace("'", "''") + "'" in sql, (sid, v[:40])
    code = "\n".join(l for l in sql.splitlines() if not l.strip().startswith("--")).lower()
    assert "on conflict (source_id) do nothing;" in code
    for bad in ("delete ", "drop ", "truncate", "update ", "alter "):
        assert bad not in code, bad


def test_waukesha_parcels_are_respelled_the_way_the_v12_layer_writes_them():
    from harvesters.enrichment.parcels import ID_RULES
    rule = ID_RULES["wi_waukesha_taxkey"]
    assert rule("WAKC 1333.196") == "WAKC1333196"
    assert rule("NBC 1205.112") == "NBC 1205112"
    assert rule("BR C 1014.097") == "BR C1014097"
    assert rule("LANV 0072.081.001") == "LANV0072081001"
    assert rule("1333196") == "" and rule("") == "" and rule("TOOLONG 1333.196") == ""
    cfg = {c.source_id: c for c in ES.all_sources()}["wi_v12_waukesha_parcels"]
    assert cfg.layer_url == {c.source_id: c for c in ES.all_sources()}["wi_sco_v12_parcels"].layer_url
    assert cfg.written_columns() == frozenset() and cfg.counties == ("Waukesha",)
