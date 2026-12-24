"""Parcel boundary refresh for the approved parcel-geometry sources.

    python3 scripts/parcel_boundary_refresh.py                     # readiness only: no request, no database
    python3 scripts/parcel_boundary_refresh.py --source ut_ugrc_lir_saltlake --dry-run
    python3 scripts/parcel_boundary_refresh.py --source ut_ugrc_lir_saltlake --apply --confirm-apply
    python3 scripts/parcel_boundary_refresh.py --source az_maricopa_assessor_parcels --dry-run
    python3 scripts/parcel_boundary_refresh.py --source layers --dry-run   # every enrichment parcel layer, one after another
    python3 scripts/parcel_boundary_refresh.py --source fl_dor_pto_parcel_gis --county Leon \
        --files /path/to/leon_pin.zip --dry-run          # a DOR county PIN shapefile a person downloaded

Sources and gates: harvesters/boundary/sources.py (the approval register and
permissions.authorize() decide). Florida DOR files and their join rules:
harvesters/boundary/fl_dor.py. Plan rules: harvesters/boundary/plan.py. Storage: migrations
034_parcel_boundaries.sql and (for a files source) 035_parcel_boundary_county_refresh.sql;
without them --dry-run and --apply stop before reading the source.

What a run may change:
* only rows of the one source named, for properties whose identifier matches
  exactly one feature;
* a read that is not COMPLETE (any failed or truncated page) writes no
  boundary and only counts a failed attempt - the last successful refresh
  stays as it was;
* nothing is ever deleted.

Called by the manual Broward workflow (scripts/load_florida_broward_boundaries.py,
.github/workflows/parcel-boundaries-broward.yml) and, for the parcel layers the
attribute enrichment reads (harvesters/boundary/sources.py LAYER_SOURCES), by
.github/workflows/parcel-boundaries-layers.yml (weekly dry run, apply only on a
confirmed manual dispatch). A layer source uses the enrichment layer's own
identifier query and exact join (harvesters/enrichment/parcels.py
query_where_clauses / index_features); its whole read is one unit - any failed
or truncated batch makes it INCOMPLETE and nothing is written. Output is
counts only: no parcel identifier, no geometry and no address is printed.
"""
from __future__ import annotations

import argparse
import functools
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from harvesters.boundary import fl_dor  # noqa: E402
from harvesters.boundary import plan as boundary_plan  # noqa: E402
from harvesters.boundary.sources import LAYER_SOURCES, SOURCES, readiness  # noqa: E402
from harvesters.enrichment import parcels as enrichment_parcels  # noqa: E402
from harvesters.enrichment.parcels import normalize_id  # noqa: E402
from harvesters.governance.source_approvals import RefreshState, apply_refresh  # noqa: E402

BATCH = 100
USER_AGENT = "taxdeed-scraper/1.0 (parcel boundaries)"


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def report_readiness(out=print) -> int:
    for sid in sorted(SOURCES):
        r = readiness(SOURCES[sid])
        state = "READY" if r["runnable"] else "NOT READY"
        out(f"{state:9} {sid}: display {'allowed' if r['display_allowed'] else 'denied (' + r['display_reason'] + ')'}"
            + ("" if r["runnable"] else f"; refresh refused: {', '.join(r['reasons'])}"))
    out("requests: 0; writes: 0")
    return 0


# --- the source read ----------------------------------------------------------

def arcgis_read(src, keys: list[str], *, opener=urllib.request.urlopen) -> tuple[str, list[dict]]:
    """Features whose identifier is one of `keys`, as GeoJSON in WGS84.
    COMPLETE only when every batch answered without error and without the
    server truncating the result; otherwise INCOMPLETE with what was read
    (which the plan then ignores)."""
    features: list[dict] = []
    for i in range(0, len(keys), BATCH):
        chunk = keys[i:i + BATCH]
        quoted = ",".join("'" + k.replace("'", "''") + "'" for k in chunk)
        qs = urllib.parse.urlencode({
            "where": f"{src.feature_key_field} IN ({quoted})",
            "outFields": f"{src.feature_key_field},{src.feature_id_field}",
            "returnGeometry": "true", "outSR": "4326", "f": "geojson",
        })
        req = urllib.request.Request(f"{src.layer_url}/query?{qs}", headers={"User-Agent": USER_AGENT})
        try:
            with opener(req, timeout=60) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except Exception:  # noqa: BLE001 - any failure makes the read incomplete
            return "INCOMPLETE", features
        if not isinstance(body, dict) or "error" in body or body.get("type") != "FeatureCollection":
            return "INCOMPLETE", features
        if body.get("exceededTransferLimit") or (body.get("properties") or {}).get("exceededTransferLimit"):
            return "INCOMPLETE", features
        features.extend(body.get("features") or [])
    return "COMPLETE", features


# --- an enrichment parcel layer, read for its polygons ------------------------

SOCRATA_LIMIT = 5000
LAYER_RETRIES = 2


def legacy_tls_opener():
    """urlopen for a host that still asks for TLS legacy renegotiation
    (OpenSSL 3 refuses it by default). Only that option changes: the
    certificate and host name are verified as usual."""
    ctx = ssl.create_default_context()
    ctx.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
    return functools.partial(urllib.request.urlopen, context=ctx)


def _get_json(url: str, *, opener, data: bytes | None = None):
    headers = {"User-Agent": USER_AGENT}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    with opener(req, timeout=120) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _with_retry(fn, *, retries: int, sleep):
    """fn() until it returns something other than None, at most 1 + retries
    times. A retried batch that finally answers is a complete batch; one that
    never does leaves the whole read INCOMPLETE."""
    for attempt in range(retries + 1):
        try:
            got = fn()
        except Exception:  # noqa: BLE001 - a transport error is a failed attempt
            got = None
        if got is not None:
            return got
        if attempt < retries:
            sleep(2.0 * (attempt + 1))
    return None


def _transport_cause(exc: Exception) -> str:
    """A short, value-free name for why a request failed (HTTP status, timeout,
    TLS, connection), so a failed read says why in the job log."""
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP_{exc.code}"
    reason = getattr(exc, "reason", exc)
    if isinstance(reason, TimeoutError) or isinstance(exc, TimeoutError) or "timed out" in str(reason).lower():
        return "TIMEOUT"
    if isinstance(reason, ssl.SSLError):
        return "TLS"
    if isinstance(exc, (urllib.error.URLError, OSError)):
        return "CONNECTION"
    return type(exc).__name__.upper()


def layer_metadata(src, *, opener=urllib.request.urlopen, sleep=time.sleep,
                   retries: int = LAYER_RETRIES, causes: dict | None = None) -> tuple[str, str]:
    """(object-id field, '') for an ArcGIS layer that publishes polygons and
    answers GeoJSON, else ('', reason). Read live on every run, so a layer
    that changed its geometry type is refused, never guessed. A transport
    error or an error answer is retried like a query batch (2026-12-10: four
    manual runs each lost one to four layers to a single failed metadata
    request while the same hosts answered the next run); the last failure's
    cause is counted in `causes` as LAYER_METADATA_<cause>."""
    last: list[str] = []

    def ask():
        try:
            meta = _get_json(f"{src.layer_url}?f=json", opener=opener)
        except Exception as exc:  # noqa: BLE001 - a transport error is a failed attempt
            last[:] = [_transport_cause(exc)]
            return None
        if not isinstance(meta, dict) or "error" in meta:
            last[:] = ["ERROR_ANSWER"]
            return None
        return meta
    meta = _with_retry(ask, retries=retries, sleep=sleep)
    if meta is None:
        if causes is not None and last:
            causes[f"LAYER_METADATA_{last[0]}"] = 1
        return "", "LAYER_METADATA_UNREADABLE"
    if meta.get("geometryType") != "esriGeometryPolygon":
        return "", "LAYER_NOT_POLYGON"
    if "geojson" not in str(meta.get("supportedQueryFormats") or "").lower():
        return "", "LAYER_NO_GEOJSON"
    oid = meta.get("objectIdField") or next(
        (f.get("name") for f in meta.get("fields") or [] if f.get("type") == "esriFieldTypeOID"), "")
    return (oid, "") if oid else ("", "LAYER_NO_OBJECT_ID")


def layer_records(src, rows: list[dict]) -> tuple[list[dict], dict]:
    """The rows this layer may join (its own row scope and counties), each as
    {id, state, county, _bkey, _parcel}: _bkey is the layer's own normalized
    identifier (prefixed with the layer's county value for a statewide layer),
    _parcel the record's identifier as stored."""
    cfg = src.enrichment
    out, counts = [], {"out_of_row_scope": 0}
    for r in rows:
        county = r.get("county") or ""
        in_scope = county in src.counties if src.counties else cfg.covers(county)
        if not (in_scope and cfg.takes_row(r)):
            counts["out_of_row_scope"] += 1
            continue
        # The ROW's rule (row_id_rule when the row writes the identifier in
        # another form than the layer - an ADOR transcript parcel), exactly as
        # the enrichment's match_rows() applies it.
        key = normalize_id(r.get(cfg.row_id_column), cfg.row_rule_for(county if cfg.county_id else None))
        ck = cfg.county_value(county).strip().upper() if cfg.county_field else ""
        out.append({"id": r.get("id"), "state": r.get("state"), "county": county,
                    "_bkey": f"{ck}#{key}" if key else "", "_parcel": r.get(cfg.row_id_column)})
    return out, counts


def layer_read(src, records: list[dict], *, opener=urllib.request.urlopen, sleep=time.sleep,
               retries: int = LAYER_RETRIES) -> tuple[str, list[dict], dict]:
    """(status, features, counts) for `records` (from layer_records). Each
    returned feature carries `_bkey` - the key it is indexed under by the
    enrichment's own index_features() - and `_fid`, the layer's feature id.
    COMPLETE only when every batch answered without error or truncation."""
    cfg = src.enrichment
    counts: dict = {}
    oid = ""
    if getattr(cfg, "legacy_tls_renegotiation", False) and opener is urllib.request.urlopen:
        opener = legacy_tls_opener()
    if cfg.transport == "arcgis":
        oid, why = layer_metadata(src, opener=opener, sleep=sleep, retries=retries, causes=counts)
        if why:
            counts[why] = 1
            return "INCOMPLETE", [], counts
    by_county: dict[str, list[dict]] = {}
    for r in records:
        if r["_bkey"]:
            by_county.setdefault(r["county"], []).append(r)
    features: list[dict] = []
    for county, crow in sorted(by_county.items()):
        raw: list[dict] = []
        if cfg.transport == "county_file":
            # One published zip per county (TxGIO StratMap): only the
            # requested identifiers are kept; the polygon comes with them when
            # the file's .prj is geographic WGS 84 (county_file.py).
            got = county_file_read(cfg, county, {r["_bkey"].split("#", 1)[1] for r in crow},
                                   opener=opener, sleep=sleep, retries=retries)
            if got is None:
                counts["COUNTY_FILE_FAILED"] = counts.get("COUNTY_FILE_FAILED", 0) + 1
                return "INCOMPLETE", [], counts
            raw = got
        for where in ([] if cfg.transport == "county_file"
                      else enrichment_parcels.query_where_clauses(cfg, county, [r["_parcel"] for r in crow])):
            if cfg.transport == "socrata":
                gf = cfg.geometry_field
                qs = urllib.parse.urlencode({"$where": where, "$select": ",".join([":id", *cfg.id_fields(), gf]),
                                             "$order": ":id", "$limit": SOCRATA_LIMIT})

                def ask(qs=qs):
                    body = _get_json(f"{cfg.layer_url}?{qs}", opener=opener)
                    return body if isinstance(body, list) else None
                body = _with_retry(ask, retries=retries, sleep=sleep)
                if body is None or len(body) >= SOCRATA_LIMIT:
                    return "INCOMPLETE", [], counts
                raw += [{"attributes": {k: v for k, v in rec.items() if k != gf}, "geometry": rec.get(gf),
                         "_fid": rec.get(":id")} for rec in body if isinstance(rec, dict)]
                continue
            fields = sorted({*cfg.id_fields(), oid, *([cfg.county_field] if cfg.county_field else [])})
            form = urllib.parse.urlencode({"where": where, "outFields": ",".join(fields), "returnGeometry": "true",
                                           "outSR": "4326", "f": "geojson"}).encode("ascii")

            def ask(form=form):
                body = _get_json(f"{cfg.layer_url}/query", opener=opener, data=form)
                if not isinstance(body, dict) or "error" in body or body.get("type") != "FeatureCollection":
                    return None
                return body
            body = _with_retry(ask, retries=retries, sleep=sleep)
            if body is None:
                return "INCOMPLETE", [], counts
            if body.get("exceededTransferLimit") or (body.get("properties") or {}).get("exceededTransferLimit"):
                return "INCOMPLETE", [], counts
            raw += [{"attributes": dict(f.get("properties") or {}), "geometry": f.get("geometry"),
                     "_fid": (f.get("properties") or {}).get(oid)} for f in body.get("features") or []]
        # The enrichment's own index: identifier attribute(s), identifier rule
        # and county value exactly as the attribute join uses them.
        idx = enrichment_parcels.index_features(cfg, raw, county if cfg.county_id else None)
        wanted = {r["_bkey"] for r in crow}
        separators = boundary_plan.multi_parcel_separators(cfg.source_id)
        for (ck, key), fts in idx.items():
            bkey = f"{ck}#{key}"
            if bkey not in wanted:
                continue
            if any(separators.search(str(ft["attributes"].get(ft["_matched_field"]) or ""))
                   for ft in fts):
                counts["MULTI_PARCEL_FEATURE"] = counts.get("MULTI_PARCEL_FEATURE", 0) + len(fts)
                continue
            for ft in fts:
                features.append({"properties": {"_bkey": bkey, "_fid": ft.get("_fid")}, "geometry": ft.get("geometry")})
    return "COMPLETE", features, counts


COUNTY_FILE_TIMEOUT = 600


def county_file_read(cfg, county: str, keys: set, *, opener=urllib.request.urlopen, sleep=time.sleep,
                     retries: int = LAYER_RETRIES) -> list[dict] | None:
    """The features of one county file for `keys`, each with `_fid` (the
    county and the record's position in its file) and a GeoJSON geometry, or
    None when the download or the read failed (a failed read is never an
    empty one)."""
    import tempfile  # noqa: PLC0415
    from harvesters.boundary import geometry as boundary_geometry  # noqa: PLC0415
    from harvesters.enrichment import county_file as CF  # noqa: PLC0415

    url = cfg.file_url(county)

    def ask():
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "county.zip")
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with opener(req, timeout=COUNTY_FILE_TIMEOUT) as resp, open(path, "wb") as fh:
                while True:
                    chunk = resp.read(1 << 20)
                    if not chunk:
                        break
                    fh.write(chunk)
            return CF.read_county_zip(path, cfg, county, keys)
    fts = _with_retry(ask, retries=retries, sleep=sleep)
    if fts is None:
        return None
    out = []
    for ft in fts:
        rings = (ft.get("geometry") or {}).get("rings")
        out.append({"attributes": ft.get("attributes") or {},
                    "geometry": boundary_geometry.multipolygon_from_rings(rings) if rings else None,
                    "_fid": f"{county}:{ft.get('_row')}"})
    return out


def run_layer(src, *, apply: bool, db, read=layer_read, out=print) -> int:
    rows = db.properties(src)
    records, scope = layer_records(src, rows)
    keyed = [r for r in records if r["_bkey"]]
    if not keyed:
        out(f"{src.source_id}: no active property with an identifier in scope; requests: 0; writes: 0")
        return 0
    started = now_iso()
    status, features, read_counts = read(src, records)
    stored = db.stored([x["id"] for x in records]) if status == "COMPLETE" else {}
    plan = boundary_plan.plan_refresh(records, features, stored, src, read_status=status, observed_at=started)
    counts = {k: v for k, v in sorted({**scope, **read_counts, **plan["counts"]}.items()) if v}
    out(f"{src.source_id}: read {status}; records {len(rows)} (joinable {len(keyed)}); features {len(features)}; "
        f"plan {json.dumps(counts)}")
    if not apply:
        out(f"dry run: would write {len(plan['rows'])}; would record refresh status {status}")
        return 0
    payload = [{k: v for k, v in row.items() if k != "change"} for row in plan["rows"]]
    result = db.upsert(src.source_id, payload) if payload else {}
    db.record_refresh(src.source_id, status, started)
    out(f"written: {json.dumps(result)}; refresh recorded as {status}"
        + ("" if status == "COMPLETE" else " (last successful refresh unchanged)"))
    return 0 if status == "COMPLETE" else 5


# --- the database ---------------------------------------------------------------

class Db:
    def __init__(self, url: str, key: str, *, opener=urllib.request.urlopen):
        self.url, self.opener = url.rstrip("/"), opener
        self.h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}

    def _req(self, method: str, path: str, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.url}{path}", data=data, method=method, headers=self.h)
        with self.opener(req, timeout=120) as resp:
            raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else None

    def migration_applied(self, per_county: bool = False) -> bool:
        """034 (boundary storage) is present; with per_county, 035 as well (the
        per-county refresh units a files source records into)."""
        probes = ["/rest/v1/parcel_boundary_sources?select=source_id&limit=1"]
        if per_county:
            probes.append("/rest/v1/parcel_boundary_refresh_units?select=source_id&limit=1")
        try:
            for path in probes:
                self._req("GET", path)
            return True
        except Exception:  # noqa: BLE001 - absent table / function = not applied
            return False

    def source_row_present(self, source_id: str) -> bool:
        """The source's parcel_boundary_sources row exists (a layer source's
        row comes from 057_parcel_boundary_layer_sources.sql,
        058_parcel_boundary_sources_all_states.sql or, for the outline-only
        layers, 059_parcel_boundary_outline_sources.sql)."""
        try:
            got = self._req("GET", "/rest/v1/parcel_boundary_sources?select=source_id"
                                   f"&source_id=eq.{urllib.parse.quote(source_id)}")
        except Exception:  # noqa: BLE001
            return False
        return bool(got)

    def properties(self, src, county: str | None = None, source: str | None = None) -> list[dict]:
        import rest_pages  # noqa: PLC0415 - scripts/ helper
        if src.location == "files":
            # Florida: the join key is derived from field_provenance; the use
            # code decides the condominium / right-of-way exclusions.
            select = "id,state,county,parcel,dor_use_code,field_provenance,latitude,longitude"
        elif src.enrichment is not None:
            # The layer's own row scope (source ids) and identifier column.
            select = f"id,state,county,source_id,harvester_source,{src.enrichment.row_id_column}"
        else:
            select = f"id,state,county,{src.record_key}"
        params = {"select": select, "state": f"eq.{src.state}", "status": "eq.active"}
        if source:
            # One ledger (e.g. laft = Available) or a comma-separated set of them.
            ledgers = [x.strip() for x in str(source).split(",") if x.strip()]
            params["source"] = f"eq.{ledgers[0]}" if len(ledgers) == 1 else "in.(" + ",".join(ledgers) + ")"
        if county:
            params["county"] = f'eq.{county}'
        elif src.counties:
            params["county"] = "in.(" + ",".join(f'"{c}"' for c in src.counties) + ")"
        return rest_pages.read_all(self.url, "properties", self.h, params)

    def stored(self, ids: list) -> dict:
        out = {}
        for i in range(0, len(ids), BATCH):
            q = ",".join(str(x) for x in ids[i:i + BATCH])
            for r in self._req("GET", f"/rest/v1/parcel_boundaries?select=property_id,source_id,content_sha256"
                                      f"&property_id=in.({q})") or []:
                out[r["property_id"]] = r
        return out

    def upsert(self, source_id: str, rows: list[dict]) -> dict:
        totals: dict = {}
        for i in range(0, len(rows), BATCH):
            res = self._req("POST", "/rest/v1/rpc/upsert_parcel_boundaries",
                            {"p_source_id": source_id, "p_rows": rows[i:i + BATCH]}) or {}
            for k, v in res.items():
                totals[k] = totals.get(k, 0) + int(v)
        return totals

    def record_refresh(self, source_id: str, status: str, at: str, unit: str | None = None,
                       dataset: str | None = None, dataset_date: str | None = None) -> None:
        body = {"p_source_id": source_id, "p_status": status, "p_at": at}
        if unit:
            body.update({"p_unit": unit, "p_dataset": dataset, "p_dataset_date": dataset_date})
        self._req("POST", "/rest/v1/rpc/record_parcel_boundary_refresh", body)


def run_files(src, *, apply: bool, db, out, county: str = "", path: str = "", variant: str = "PIN",
              allow_par_geometry: bool = False, source: str | None = None, listing_join: bool = False) -> int:
    """One Florida DOR county shapefile. Nothing is written unless the file
    read COMPLETE; validated-id records also need the county's identifier
    format to match, listing-joined records (listing_join) need their own
    point inside the polygon. A failed, refused or unvalidated read only
    records the attempt. `source` limits the records to one ledger."""
    if not (county and path):
        out("a files source needs --county and --files: nothing read, nothing written")
        return 2
    started = now_iso()
    rows = db.properties(src, county, source=source) if source else db.properties(src, county)
    records, excluded = fl_dor.prepare_records(rows, county, listing_join=listing_join)
    validated = [r for r in records if r["join_method"] == fl_dor.METHOD_VALIDATED]
    listing = [r for r in records if r["join_method"] == fl_dor.METHOD_LISTING]
    read = fl_dor.read_county(path, county, variant=variant, allow_par_geometry=allow_par_geometry,
                              keys={r["nal_parcel_id"] for r in validated},
                              listing_keys={r["listing_key"] for r in listing} if listing_join else None)
    status, note = read.status, read.reason
    if status == "COMPLETE" and validated:
        ok, why = fl_dor.format_check(validated, read.features, read.identifier_shapes)
        if not ok and not listing:
            status, note = "JOIN_NOT_VALIDATED", why
        elif not ok:
            # The validated ids do not look like this file's PARCELNO: they are
            # not joined; listing-joined records still need their own point.
            records, note = listing, why
            excluded["JOIN_FORMAT_MISMATCH"] = len(validated)
    if status == "COMPLETE":
        records, resolved = fl_dor.resolve_listing_keys(records, read.features)
        # Ambiguity before distance: a key on several file records is never joined.
        records, duplicated = fl_dor.reject_duplicate_keys(records, read.duplicate_keys)
        read.features, located = fl_dor.location_check(records, read.features)
        records, confirmed = fl_dor.confirm_listing_points(records, read.features)
        read.counts = {**read.counts, **resolved, **duplicated, **located, **confirmed}
    plan = boundary_plan.plan_refresh(records, read.features if status == "COMPLETE" else [], db.stored(
        [x["id"] for x in records]) if status == "COMPLETE" else {}, src, read_status=status, observed_at=started,
        dataset=read.dataset or None, dataset_date=read.dataset_date)
    counts = {k: v for k, v in sorted({**read.counts, **plan["counts"]}.items()) if v}
    out(f"{src.source_id} [{county}]: read {status}{' (' + note + ')' if note else ''}; records {len(rows)} "
        f"(joinable {len(validated) + len(listing)}, not joinable {json.dumps(dict(sorted(excluded.items())))}); "
        f"features {len(read.features)}; plan {json.dumps(counts)}")
    if not apply:
        out(f"dry run: would write {len(plan['rows'])}; would record {county} as {status}")
        return 0
    payload = [{k: v for k, v in row.items() if k != "change"} for row in plan["rows"]]
    result = db.upsert(src.source_id, payload) if payload else {}
    db.record_refresh(src.source_id, status, started, unit=county, dataset=read.dataset or None,
                      dataset_date=read.dataset_date)
    out(f"written: {json.dumps(result)}; {county} recorded as {status}"
        + ("" if status == "COMPLETE" else " (its last successful refresh unchanged)"))
    return 0 if status == "COMPLETE" else 5


def run(source_id: str, *, apply: bool, db: Db, read=arcgis_read, out=print, today=None, files: dict | None = None,
        layer_reader=None) -> int:
    src = SOURCES.get(source_id)
    if src is None:
        out(f"unknown boundary source {source_id}")
        return 2
    r = readiness(src, today=today)
    if not r["runnable"]:
        out(f"REFUSED {source_id}: {', '.join(r['reasons'])}; requests: 0; writes: 0")
        return 3
    if not db.migration_applied(per_county=src.location == "files"):
        out("migrations 034_parcel_boundaries.sql" + (" and 035_parcel_boundary_county_refresh.sql"
                                                     if src.location == "files" else "")
            + " are not both applied: nothing read, nothing written" if src.location == "files"
            else "migration 034_parcel_boundaries.sql is not applied: nothing read, nothing written")
        return 4
    if src.location == "files":
        return run_files(src, apply=apply, db=db, out=out, **(files or {}))
    if src.enrichment is not None:
        if not db.source_row_present(src.source_id):
            out(f"{source_id}: no parcel_boundary_sources row (057 / 058 / 059 parcel boundary source "
                "migration not applied): "
                "nothing read, nothing written")
            return 4
        return run_layer(src, apply=apply, db=db, out=out, **({"read": layer_reader} if layer_reader else {}))
    records = db.properties(src)
    norm = lambda v: normalize_id(v, src.id_rule)  # noqa: E731
    keys = sorted({k for k in (norm(x.get(src.record_key)) for x in records) if k})
    if not keys:
        out(f"{source_id}: no active property with an identifier in scope; requests: 0; writes: 0")
        return 0
    started = now_iso()
    status, features = read(src, keys)
    stored = db.stored([x["id"] for x in records])
    plan = boundary_plan.plan_refresh(records, features, stored, src, read_status=status, observed_at=started)
    counts = {k: v for k, v in sorted(plan["counts"].items()) if v}
    out(f"{source_id}: read {status}; records {len(records)}; features {len(features)}; plan {json.dumps(counts)}")
    state = apply_refresh(RefreshState(expected_cadence="", last_successful_refresh="UNKNOWN"),
                          status=status, at=started)
    if not apply:
        out(f"dry run: would write {len(plan['rows'])}; would record refresh status {state.last_attempt_status}")
        return 0
    payload = [{k: v for k, v in row.items() if k != "change"} for row in plan["rows"]]
    result = db.upsert(source_id, payload) if payload else {}
    db.record_refresh(source_id, status, started)
    out(f"written: {json.dumps(result)}; refresh recorded as {status}"
        + ("" if status == "COMPLETE" else " (last successful refresh unchanged)"))
    return 0 if status == "COMPLETE" else 5


def run_layers(*, apply: bool, db, out=print, **kw) -> int:
    """Every layer source in turn. One source's refusal or failed read never
    stops the others; the exit code is the worst one seen."""
    worst = 0
    for src in LAYER_SOURCES:
        try:
            rc = run(src.source_id, apply=apply, db=db, out=out, **kw)
        except Exception as exc:  # noqa: BLE001 - counted, never printed with data
            out(f"{src.source_id}: stopped ({type(exc).__name__}); nothing more written for it")
            rc = 6
        worst = max(worst, rc)
    out(f"layers: {len(LAYER_SOURCES)} sources run; worst exit {worst}")
    return worst


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", choices=sorted(SOURCES) + ["layers"],
                    help="one source, or 'layers' for every enrichment parcel layer in turn")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="read the source and the database, write nothing")
    mode.add_argument("--apply", action="store_true", help="write boundaries (needs --confirm-apply)")
    ap.add_argument("--confirm-apply", action="store_true")
    ap.add_argument("--county", default="", help="files sources: the county the file belongs to")
    ap.add_argument("--files", default="", help="files sources: a county shapefile (.zip or .shp with siblings)")
    ap.add_argument("--variant", default="PIN", choices=fl_dor.VARIANTS)
    ap.add_argument("--records-source", default="", choices=["", "laft", "auction", "certificate"],
                    help="files sources: only records of this ledger (laft = Available)")
    ap.add_argument("--listing-join", action="store_true",
                    help="files sources: also join on the listing parcel number, separators ignored, "
                         "only when the record's own point lies inside the polygon")
    ap.add_argument("--allow-par-geometry", action="store_true",
                    help="read a PAR file's geometry (its attributes are never decoded)")
    a = ap.parse_args(argv)
    if not (a.dry_run or a.apply):
        return report_readiness()
    if not a.source:
        ap.error("--dry-run / --apply need --source")
    if a.apply and not a.confirm_apply:
        ap.error("--apply writes to the database: pass --confirm-apply as well")
    url, key = os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not (url and key):
        print("SUPABASE_URL / SUPABASE_SERVICE_KEY are not set: nothing read, nothing written")
        return 2
    if a.source == "layers":
        return run_layers(apply=a.apply, db=Db(url, key))
    return run(a.source, apply=a.apply, db=Db(url, key),
               files={"county": a.county, "path": a.files, "variant": a.variant,
                      "allow_par_geometry": a.allow_par_geometry, "source": a.records_source or None,
                      "listing_join": a.listing_join})


if __name__ == "__main__":
    raise SystemExit(main())
