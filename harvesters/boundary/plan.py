"""The boundary refresh plan.

Built on the approved-source rules in harvesters/governance/source_approvals.py
(match_geometries, plan_geometry_refresh): exact-identifier association only,
one geometry per property, a read that is not COMPLETE changes nothing, and
nothing is ever deleted because it is missing from a read. On top of them,
the caveats parcel files are known for (the Florida DOR Readme names them as
topics; the rules below apply to every source):

* stacked polygons / several features for one identifier -> AMBIGUOUS;
* one feature whose identifier field lists several parcels -> refused
  (MULTI_PARCEL_FEATURE), never attached to any of them;
* one feature claimed by several records that carry the SAME identifier in
  the same state and county (several listings or certificates on one parcel)
  -> attached to EVERY one of them (counted as shared_parcel); a feature
  claimed by records with DIFFERENT identifiers (or counties) -> AMBIGUOUS for
  all, never shared;
* a condominium unit or any record with no polygon of its own -> UNMATCHED;
* a feature with no usable geometry -> INVALID_GEOMETRY for its record;
* one geometry shared by features with DIFFERENT identifiers (a multi-parcel
  polygon) -> refused for every one of them (MULTI_PARCEL_GEOMETRY);
* a property that already holds another source's boundary keeps it.

Pure functions, no I/O.
"""
from __future__ import annotations

import re
from collections import Counter

from harvesters.enrichment.parcels import normalize_id
from harvesters.governance.source_approvals import GeometryMatch, match_geometries, plan_geometry_refresh

from . import geometry
from .sources import BoundarySource, attribution

MULTI_PARCEL_SEPARATORS = re.compile(r"[,;|&/]|\s+AND\s+", re.I)
# A source whose parcel number itself contains a comma (2026-12-24: Venango
# County PA writes its parcel number NN,NNN.-NNN..-NNN, the comma part of the
# one number). For these sources only, a comma is not a separator; every other
# separator still refuses the feature, and every other source keeps the full
# rule.
COMMA_IN_PARCEL_NUMBER_SOURCES = frozenset({"pa_venango_pasda_parcels"})
_SEPARATORS_WITHOUT_COMMA = re.compile(r"[;|&/]|\s+AND\s+", re.I)


def multi_parcel_separators(source_id: str) -> re.Pattern:
    """The separators that mark a feature naming several parcels, for this source."""
    return _SEPARATORS_WITHOUT_COMMA if source_id in COMMA_IN_PARCEL_NUMBER_SOURCES else MULTI_PARCEL_SEPARATORS


def _key(src: BoundarySource):
    if src.id_rule == "exact":
        return lambda v: "" if v is None else str(v).rstrip(" \x00")
    return lambda v: normalize_id(v, src.id_rule) or ""


def _owner(rec: dict, key: str, src: BoundarySource) -> tuple[str, str, str]:
    """(state, county, identifier) of a record as its boundary row is written."""
    return (rec.get("state") or src.state, rec.get("county") or "", key)


def prepare_features(raw_features: list[dict], src: BoundarySource) -> tuple[list[dict], dict]:
    """Usable features ({'attributes', 'geometry', 'sha256', 'feature_id'})
    and counts of the ones refused."""
    good: list[dict] = []
    refused: Counter = Counter()
    invalid_keys: set[str] = set()
    norm = _key(src)
    separators = multi_parcel_separators(src.source_id)
    for f in raw_features:
        attrs = dict(f.get("properties") or f.get("attributes") or {})
        raw_key = attrs.get(src.feature_key_field)
        if raw_key is not None and separators.search(str(raw_key)):
            refused["MULTI_PARCEL_FEATURE"] += 1
            continue
        fid = attrs.get(src.feature_id_field) if src.feature_id_field else None
        if fid is None:
            fid = f.get("id")
        if fid is None or str(fid).strip() == "":
            refused["NO_FEATURE_ID"] += 1
            continue
        prep = geometry.prepare(f.get("geometry"))
        if not prep["ok"]:
            refused["INVALID_GEOMETRY"] += 1
            if norm(raw_key):
                invalid_keys.add(norm(raw_key))
            continue
        good.append({"attributes": attrs, "geometry": prep["geometry"], "sha256": prep["sha256"],
                     "feature_id": str(fid), "vertices_in": prep["vertices_in"], "vertices_out": prep["vertices_out"]})
    # A multi-parcel polygon: the same geometry under different identifiers.
    # It is not the boundary of any one of them, so none gets it.
    keys_by_sha: dict = {}
    for f in good:
        keys_by_sha.setdefault(f["sha256"], set()).add(norm(f["attributes"].get(src.feature_key_field)))
    shared = {sha for sha, keys in keys_by_sha.items() if len(keys) > 1}
    multi_keys: set = set()
    if shared:
        kept = []
        for f in good:
            if f["sha256"] in shared:
                refused["MULTI_PARCEL_GEOMETRY"] += 1
                multi_keys.add(norm(f["attributes"].get(src.feature_key_field)))
            else:
                kept.append(f)
        good = kept
    refused["_invalid_keys"] = invalid_keys  # type: ignore[assignment]
    refused["_multi_keys"] = multi_keys  # type: ignore[assignment]
    return good, refused


def plan_refresh(records: list[dict], raw_features: list[dict], stored: dict, src: BoundarySource, *,
                 read_status: str, observed_at: str, dataset: str | None = None,
                 dataset_date: str | None = None) -> dict:
    """What a refresh of `src` would write for `records`.

    records: property rows ({id, state, county, <record_key>}).
    stored:  property_id -> {source_id, content_sha256} for those properties
             (any source).
    Returns {'rows': [...to upsert...], 'counts': {...}, 'read_status'}.
    A read that is not COMPLETE returns no rows at all."""
    counts: Counter = Counter()
    if (read_status or "").upper() != "COMPLETE":
        counts["skipped_read_not_complete"] = 1
        return {"rows": [], "counts": dict(counts), "read_status": read_status}

    features, refused = prepare_features(raw_features, src)
    invalid_keys = refused.pop("_invalid_keys")
    multi_keys = refused.pop("_multi_keys")
    counts.update(refused)
    norm = _key(src)

    # Another source's boundary is never replaced by this one.
    other = {pid for pid, row in stored.items() if row.get("source_id") != src.source_id}
    eligible = [r for r in records if r.get("id") not in other]
    counts["kept_other_source"] = len(records) - len(eligible)

    matches = match_geometries(eligible, features, record_key=src.record_key, feature_key=src.feature_key_field,
                               normalize=norm)
    # Who claims each feature: (state, county, identifier) exactly as the row
    # will be written. Several records on ONE parcel (same identifier, same
    # county and state) all get its outline; a feature claimed under two
    # different identifiers or counties is attached to none of them.
    by_pid = {r.get("id"): r for r in eligible}
    owners: dict = {}
    for m in matches:
        if m.outcome == "MATCHED":
            owners.setdefault(m.feature["feature_id"], set()).add(_owner(by_pid.get(m.property_id) or {}, m.key, src))
    claims = Counter(m.feature["feature_id"] for m in matches if m.outcome == "MATCHED")
    fixed: list[GeometryMatch] = []
    for m in matches:
        if m.outcome == "MATCHED" and len(owners[m.feature["feature_id"]]) > 1:
            fixed.append(GeometryMatch(m.property_id, m.key, "AMBIGUOUS"))
        elif m.outcome == "MATCHED" and claims[m.feature["feature_id"]] > 1:
            counts["shared_parcel"] += 1
            fixed.append(m)
        elif m.outcome == "UNMATCHED" and m.key in multi_keys:
            fixed.append(GeometryMatch(m.property_id, m.key, "MULTI_PARCEL_GEOMETRY"))
        elif m.outcome == "UNMATCHED" and m.key in invalid_keys:
            fixed.append(GeometryMatch(m.property_id, m.key, "INVALID_GEOMETRY"))
        else:
            fixed.append(m)
    for m in fixed:
        counts[m.outcome.lower()] += 1

    # plan_geometry_refresh compares geometries; give it the content hashes.
    hashed = [GeometryMatch(m.property_id, m.key, m.outcome, {"geometry": m.feature["sha256"], "_f": m.feature})
              if m.outcome == "MATCHED" else GeometryMatch(
                  m.property_id, m.key,
                  "UNMATCHED" if m.outcome in ("INVALID_GEOMETRY", "MULTI_PARCEL_GEOMETRY") else m.outcome)
              for m in fixed]
    own = {pid: {"geometry": row.get("content_sha256")} for pid, row in stored.items() if pid not in other}
    plan = plan_geometry_refresh(own, hashed, source_id=src.source_id, read_status="COMPLETE", observed_at=observed_at)
    feature_of = {m.property_id: m.feature["_f"] for m in hashed if m.outcome == "MATCHED"}
    key_of = {m.property_id: m.key for m in hashed if m.outcome == "MATCHED"}
    credit = attribution(src.source_id).get("credit", "")
    rows = []
    for kind in ("insert", "replace"):
        for item in plan[kind]:
            pid = item["property_id"]
            f, rec = feature_of[pid], by_pid[pid]
            rows.append({
                "property_id": pid, "state": rec.get("state") or src.state, "county": rec.get("county") or "",
                # A layer source joins on a derived key (_bkey); the record's
                # own identifier as it holds it travels as _parcel.
                "parcel": str(rec.get("_parcel", rec.get(src.record_key)) or ""), "source_id": src.source_id,
                "source_dataset": dataset or src.dataset, "source_feature_id": f["feature_id"],
                # The normalized identifier the feature was joined on: the
                # database lets one feature serve several properties only
                # under one (state, county, match_key) (migration 060).
                "match_key": key_of[pid],
                "source_dataset_date": dataset_date,
                "geometry": f["geometry"], "content_sha256": f["sha256"],
                "match_method": rec.get("join_method") or "EXACT_PARCEL_ID",
                "simplify_tolerance_deg": geometry.SIMPLIFY_TOLERANCE_DEG, "source_observed_at": observed_at,
                "attribution": credit, "change": kind,
            })
    counts["insert"] = len(plan["insert"])
    counts["replace"] = len(plan["replace"])
    counts["unchanged"] = len(plan["unchanged"])
    counts["kept_not_in_read"] = len(plan["kept_not_in_read"])
    counts["deleted"] = 0
    claimed = {norm(r.get(src.record_key)) for r in eligible}
    counts["unclaimed_features"] = sum(1 for f in features if norm(f["attributes"].get(src.feature_key_field)) not in claimed)
    return {"rows": rows, "counts": dict(counts), "read_status": read_status}
