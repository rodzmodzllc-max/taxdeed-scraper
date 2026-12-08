#!/usr/bin/env python3
"""Florida tax-roll facts and lot size for what customers see NOW, in batches.

Why this exists (2026-12-08, owner: "there has to be a way of getting size
through the gis map"). enrich_property_details.py asks the Florida DOR layer
one spelling at a time over the whole backlog (certificates and closed rows
included) and stops at 13 minutes. The layer takes up to 30 s per question
however many numbers it names, so ~290 live Available / upcoming rows were
never reached although their numbers match. This script asks about the live
rows only, up to BATCH_SIZE numbers per request, and runs before that job.

Same rules as that job, by calling its functions: the recorded source
permission, its candidate spellings in its order, exact equality on one field
within one county, two features = ambiguous = nothing written, fill-blank and
provenance precedence, counts-only output. A batch that fails leaves its rows
unread for the next run; it is never a miss.

  python3 scripts/enrich_fl_live_batch.py            # read, match, write
  python3 scripts/enrich_fl_live_batch.py --dry-run  # read and match only
  ... --rows rows.json --dry-run                     # rows from a local file
"""
import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import enrich_property_details as epd  # noqa: E402
from field_provenance import filter_by_provenance  # noqa: E402
from laft_status import plausible_identifier  # noqa: E402

BATCH_SIZE = 40
ATTEMPTS = 4
REQUEST_TIMEOUT = 45
TIME_BUDGET_SECONDS = float(os.environ.get("ENRICH_LIVE_TIME_BUDGET_SECONDS", "780") or 0)
PAGE = 1000
SELECT = ("id,source,county,parcel,address,prop_type,market,assessed,owner_name,latitude,longitude,"
          "lot_sqft,acreage,dor_use_code,fdor_enriched_at,url_appraiser,field_provenance")


def needs_lookup(row):
    """Never matched, or matched with no size and a use whose parcel is the
    lot (a condominium unit stays without one, so it is not asked again)."""
    if not row.get("fdor_enriched_at"):
        return True
    if epd._num(row.get("lot_sqft")) is not None or epd._num(row.get("acreage")) is not None:
        return False
    return epd._dor_use_int(row.get("dor_use_code")) in epd.MAPPED_AREA_USES


def fetch_live_rows(today):
    rows = []
    for ledger in ({"source": "eq.laft"}, {"source": "eq.auction", "sale_date": f"gte.{today}"}):
        offset = 0
        while True:
            params = {"select": SELECT, "state": "eq.FL", "delisted_at": "is.null",
                      "status": "in.(active,available)", "order": "id.asc",
                      "limit": str(PAGE), "offset": str(offset), **ledger}
            resp = requests.get(f"{epd.SUPABASE_URL}/rest/v1/properties", headers=epd.HEADERS, params=params, timeout=30)
            resp.raise_for_status()
            page = resp.json()
            rows.extend(page)
            if len(page) < PAGE:
                break
            offset += PAGE
    return [r for r in rows if needs_lookup(r)]


def questions(row):
    """Ordered (field, value) pairs that may identify the row in the layer."""
    county, parcel = row.get("county"), (row.get("parcel") or "").strip()
    out = []
    if parcel:
        if not plausible_identifier(parcel, kind="parcel"):
            return []
        alt = epd.alt_key_candidate(county, parcel)
        if not alt:
            out = [("PARCEL_ID", c) for c in dict.fromkeys(
                epd.normalize_candidates(parcel) + epd.county_format_candidates(county, parcel))]
        # A number that fits its county's ALT_KEY rule is an account number,
        # never a PARCEL_ID there (ALT_KEY_RULES); one question, not four.
    else:
        # A blank parcel with the key in the listing's own appraiser link.
        alt = epd.appraiser_key(county, row.get("url_appraiser"))
    if alt:
        out.append(("ALT_KEY", alt))
    return out


def ask(co_no, field, values, deadline=None):
    """{value: [features]} for every value, or None when the layer did not
    answer. Only an error is re-asked; the question never changes."""
    listed = ",".join(f"'{epd._sql_str(v)}'" for v in values)
    data = {"where": f"CO_NO={co_no} AND {field} IN ({listed})", "outFields": epd.FDOR_OUT_FIELDS,
            "returnGeometry": "false", "returnCentroid": "true", "outSR": "4326", "f": "json"}
    for attempt in range(ATTEMPTS):
        if deadline is not None and time.monotonic() >= deadline:
            return None
        if attempt:
            time.sleep(2 * attempt)
        try:
            resp = requests.post(epd.FDOR_ENDPOINT, data=data, timeout=REQUEST_TIMEOUT)
            resp.raise_for_status()
            body = resp.json()
        except (requests.RequestException, ValueError):
            continue
        features = body.get("features") if isinstance(body, dict) else None
        # A truncated answer cannot tell one feature from two.
        if not isinstance(features, list) or body.get("exceededTransferLimit"):
            continue
        out = {v: [] for v in values}
        for feature in features:
            key = str((feature.get("attributes") or {}).get(field) or "")
            if field == "ALT_KEY":
                key = re.sub(r"\D", "", key)
            if key in out:
                out[key].append(feature)
        return out
    return None


def resolve(row, answers):
    """("match", feature, field, value) | ("ambiguous"|"miss"|"unread", ...).
    The first spelling with a feature decides; a spelling that was not
    answered before that leaves the row unread."""
    for field, value in questions(row):
        features = answers.get((field, value))
        if features is None:
            return "unread", None, None, None
        if len(features) > 1:
            return "ambiguous", None, None, None
        if features:
            return "match", features[0], field, value
    return "miss", None, None, None


def lookup_county(county, rows, deadline=None):
    """row id -> resolve() result."""
    co_no = epd.COUNTY_CODES.get(epd.COUNTY_ALIASES.get(county, county))
    if co_no is None:
        return {}
    answers = {}
    for field in ("PARCEL_ID", "ALT_KEY"):
        values = list(dict.fromkeys(v for r in rows for f, v in questions(r) if f == field))
        for i in range(0, len(values), BATCH_SIZE):
            chunk = values[i:i + BATCH_SIZE]
            answer = ask(co_no, field, chunk, deadline)
            for v, features in (answer or {}).items():
                answers[(field, v)] = features
            time.sleep(epd.REQUEST_DELAY_SECONDS)
    return {r["id"]: resolve(r, answers) for r in rows if questions(r)}


def update_for(row, feature, field, value, stamp):
    attrs = feature.get("attributes") or {}
    fields = filter_by_provenance(row, epd.build_update_fields(row, attrs, feature.get("centroid")), "fdor_nal")
    if fields:
        alt = value if field == "ALT_KEY" else None
        fields = epd.with_provenance(row, fields, attrs, "fdor_nal", stamp=stamp, matched_alt_key=alt,
                                     matched_parcel_id=epd._text(attrs.get("PARCEL_ID")) if alt else value)
    fields["fdor_enriched_at"] = stamp
    return fields


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--rows", help="read rows from a local JSON file (needs --dry-run)")
    args = ap.parse_args(argv)
    if args.rows and not args.dry_run:
        ap.error("--rows needs --dry-run")
    if not (epd._permitted("fl_fdor_cadastral", "parcel_attributes") and epd._permitted("fl_fdor_cadastral", "parcel_centroid")):
        print("FDOR enrichment not permitted - nothing requested, nothing written.")
        return {}
    if args.rows:
        with open(args.rows, encoding="utf-8") as fh:
            rows = [r for r in json.load(fh) if needs_lookup(r)]
    else:
        rows = fetch_live_rows(datetime.now(ZoneInfo("America/New_York")).date().isoformat())
    by_county = {}
    for r in rows:
        by_county.setdefault(r["county"], []).append(r)
    print(f"{len(rows)} live Florida row(s) in {len(by_county)} counties without tax-roll facts or without a size.")
    deadline = time.monotonic() + TIME_BUDGET_SECONDS if TIME_BUDGET_SECONDS > 0 else None
    total = {}
    for county, group in sorted(by_county.items(), key=lambda kv: (-len(kv[1]), kv[0])):
        if deadline is not None and time.monotonic() >= deadline:
            print("Time budget reached - the remaining counties wait for the next run.")
            break
        counts = {}

        def add(key):
            counts[key] = counts.get(key, 0) + 1
            total[key] = total.get(key, 0) + 1

        results = lookup_county(county, group, deadline)
        for row in group:
            if row["id"] not in results:
                add("no_usable_number")
                continue
            outcome, feature, field, value = results[row["id"]]
            add(outcome)
            if outcome != "match":
                continue
            fields = update_for(row, feature, field, value, datetime.now(timezone.utc).isoformat())
            if "lot_sqft" in fields:
                add("size_mapped" if (fields["field_provenance"]["lot_sqft"]).get("derived") else "size_from_roll")
            if args.dry_run:
                house = re.match(r"\s*([1-9]\d*)\s", str(row.get("address") or ""))
                theirs = re.match(r"\s*([1-9]\d*)\s", str((feature.get("attributes") or {}).get("PHY_ADDR1") or ""))
                if house and theirs:
                    add("same_house_number" if house.group(1) == theirs.group(1) else "other_house_number")
                continue
            try:
                epd.patch_property(row["id"], fields)
                add("written")
            except requests.RequestException as e:
                add("write_error")
                print(f"  [{county}] ERROR saving row {row['id']}: {type(e).__name__}", file=sys.stderr)
        print(f"  {county}: " + ", ".join(f"{k} {v}" for k, v in sorted(counts.items())), flush=True)
    print("Done: " + (", ".join(f"{k} {v}" for k, v in sorted(total.items())) or "nothing to do"))
    return total


if __name__ == "__main__":
    main()
