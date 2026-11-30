#!/usr/bin/env python3
"""
Harvest "Lands Available for Taxes" (LAFT) listings from counties on the
Pioneer Technology Group "TaxSmartWeb" platform (also branded Catalis /
Landmark in some counties) - one deployment per county rather than a
shared multi-tenant subdomain, so every county's base URL is confirmed
individually and stored in ../data/laft_pioneer_counties.csv.

=============================================================================
2026-08-26 REWRITE - this harvester was silently returning 0 for counties
that demonstrably had properties. Read this before changing it back.
=============================================================================

History, because this platform has now burned three separate approaches and
the failure mode was identical and silent every time:

  Attempt 1 - plain `requests` POST of the search form. Returned 0 for
  Citrus on a day Citrus had 5 real properties. Abandoned.

  Attempt 2 - Playwright, real browser, click the "Lands Available" tab
  then click `buttonSubmitLandsAvailable`. This fixed a genuine bug (the
  tab panel is display:none until its tab is clicked, so the button was
  not clickable), and the run went green... but still returned 0 for
  counties with live data.

  Attempt 3 (this one) - root-caused 2026-08-26 by checking five counties
  BY HAND against the scraper's output. Hernando had 6 live properties and
  Palm Beach had 2; the harvester reported 0 for both. Clay, St. Johns and
  Walton were confirmed genuinely empty in the same pass, which is why the
  bug hid for so long - most counties really are empty most of the time,
  so "0" always looked plausible.

THE ACTUAL MECHANISM: the search form POST does NOT return the results.
It re-renders the page with an EMPTY jqGrid skeleton (`<table id="TaxDeed">`).
The rows arrive in a SECOND request the page fires afterwards:

    GET {base}/Home/GridSearchData?SearchType=Lands+Available&_search=false
        &rows=100&page=1&sidx=&sord=asc

Proven directly: a raw form POST to Hernando returned 57KB of HTML
containing the grid skeleton but NOT case 2024-119TD and no record count;
the six rows only existed in the DOM after the AJAX call completed. So any
approach that POSTs and then parses the response HTML returns zero for
every county - which is exactly what both previous attempts did. The
Playwright version additionally raced this AJAX call: it read the grid
immediately after clicking search, usually before the rows had landed.

THE FIX: skip the form entirely and call `GridSearchData` directly. Confirmed
live on all five counties checked that this endpoint needs **no prior POST,
no session, no cookie, and no tab click** - a cold GET on a freshly-loaded
page returns correct results. That makes this harvester a plain `requests`
call again, with NO Playwright dependency, and removes both the tab-click
bug and the AJAX race in one move.

This is an HTTP-level reproduction of a vendor search, which this project
has an explicit standing lesson against trusting. That lesson is satisfied
here rather than ignored: this endpoint was verified against counties KNOWN
to have live data (Hernando returning exactly its 6, Palm Beach exactly its
2, with case numbers and bid amounts matching what the rendered page shows),
not merely against counties that happened to return zero.

Two traps this deliberately avoids, both confirmed live:
  - The page renders a DECOY header-only table before the real grid, so a
    naive "first table on the page" selector yields a header row and no
    data. Not an issue here since we never parse the HTML, but it is why
    the HTML-parsing approach looked like it was "working".
  - Counties with zero results omit the grid element ENTIRELY rather than
    rendering an empty one with a "no records found" message. There is no
    such message on this platform. `records` in the JSON is the only
    trustworthy empty/non-empty signal, which is why it is cross-checked
    below instead of inferring emptiness from a missing element.

Output: harvest_laft_pioneer.json / .csv - kept separate from the other
harvesters' outputs. sync-laft-to-supabase.ps1 merges all of them.
"""
from __future__ import annotations

import csv
import json
import sys
import time
from pathlib import Path

import requests

import laft_status as _LS  # noqa: E402 - permission gate
from host_limits import HostLimiter
from laft_status import CategorizedError, StatusRecorder, describe_exception

HERE = Path(__file__).resolve().parent
SOURCES_CSV = HERE / "../data/laft_pioneer_counties.csv"
OUT_DIR = HERE / "../out"
OUT_JSON = OUT_DIR / "harvest_laft_pioneer.json"
OUT_CSV = OUT_DIR / "harvest_laft_pioneer.csv"

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

# Every confirmed deployment serves the grid endpoint at this path relative
# to its own base URL, despite the base URLs themselves having no shared
# convention at all (/TaxDeed, /TaxSmart/, /taxsmartweb, /TaxSmartWeb,
# /TaxSmartWebLive/, and several at the bare host root - see the CSV).
GRID_PATH = "Home/GridSearchData"

SEARCH_TYPE = "Lands Available"

# Confirmed live cell order in the JSON payload. Matched positionally
# because this endpoint returns bare arrays with no field names - unlike
# every other harvester in this project, there is no header text to match
# against. The order was verified identical across all five counties
# checked; a mismatch is therefore worth failing loudly on rather than
# silently misaligning, which is what CELL_COUNT below guards.
CELL_FIELDS = [
    "applicant",
    "case_no",
    "certificate_no",
    "parcel",
    "sale_date",
    "status",
    "bid",          # "Base Bid" - the opening bid, which is what we want
    "high_bid",
    "surplus",
    "owners",
]
CELL_COUNT = len(CELL_FIELDS)

# 25 is the platform default; no county checked has come close to 100, but
# the count is cross-checked against `records` below so a county that ever
# exceeds this is caught loudly rather than silently truncated.
ROWS_PER_PAGE = 100

# "Base Bid" is the platform's own column name for the figure mapped to
# `bid` - the opening bid the property failed to attract at auction.
BID_KIND = "OPENING_BID"

# Bounded retry (2026-09-29, master LAFT audit Phase A6; widened 2026-11-30).
# A connection-level failure (reset, refused, DNS, timeout) AND an HTTP 5xx
# answer are retried with a growing backoff before the county is recorded
# FAILED. 2026-11-30: Bay, Clay, Levy, Martin, Palm Beach and St. Johns had
# read TRANSPORT_HTTP_5XX for 1-4 runs in a row; a transient 5xx must not fail
# the county, while a deployment that stays down (St. Johns "Maintenance
# Mode", Palm Beach "taken offline temporarily by the IT Department", Clay /
# Bay / Martin IIS "Service Unavailable", Levy Cloudflare 522 - all read
# 2026-11-30) still ends FAILED with its category after the last retry. A
# 4xx is an answer, never retried. Every retry goes through LIMITER first, so
# an office's own minimum spacing (Citrus: 60 s) always wins over a shorter
# backoff and the retries count against its daily budget.
RETRY_BACKOFF_SECONDS = (5, 15, 45)
TRANSPORT_ATTEMPTS = 1 + len(RETRY_BACKOFF_SECONDS)
# A Retry-After the server sends is honoured when it is longer than the
# backoff, capped so one county can never stall the job.
RETRY_AFTER_CAP_SECONDS = 60


def _retry_delay(attempt: int, resp=None) -> float:
    """Seconds to wait after failed attempt `attempt` (1-based)."""
    delay = float(RETRY_BACKOFF_SECONDS[min(attempt, len(RETRY_BACKOFF_SECONDS)) - 1])
    raw = (getattr(resp, "headers", None) or {}).get("Retry-After") if resp is not None else None
    try:
        asked = float(str(raw).strip()) if raw not in (None, "") else 0.0
    except ValueError:
        asked = 0.0
    return max(delay, min(asked, float(RETRY_AFTER_CAP_SECONDS)))


# Request limits an office set in its own reply (data/office_replies.csv;
# 2026-10-29 Citrus County Clerk: at most 2,000 requests a day, at least 60
# seconds apart). Applied before every request, retries included; hosts with
# no recorded limit pass straight through.
LIMITER = HostLimiter()


def _grid_url(base_url: str) -> str:
    return f"{base_url.rstrip('/')}/{GRID_PATH}"


def _clean(value) -> str:
    return str(value).strip() if value is not None else ""


def _parse_rows(payload: dict, county: str, base_url: str) -> tuple[list[dict], int]:
    """Return (records, reported_total). `reported_total` is the platform's
    own `records` count, cross-checked by the caller - see module docstring
    for why that is the only trustworthy empty/non-empty signal here."""
    reported = int(payload.get("records") or 0)
    out: list[dict] = []
    for entry in payload.get("rows") or []:
        cells = entry.get("cell") if isinstance(entry, dict) else entry
        if not isinstance(cells, list):
            continue
        if len(cells) < CELL_COUNT:
            print(
                f"    WARNING: row has {len(cells)} cells, expected {CELL_COUNT} - "
                f"vendor may have changed the grid columns; skipping this row rather "
                f"than risk misaligning fields",
                flush=True,
            )
            continue
        record: dict = {"county": county, "source": "laft", "url_auction": base_url}
        for i, field in enumerate(CELL_FIELDS):
            value = _clean(cells[i])
            if value:
                record[field] = value
        if record.get("bid"):
            record["bid_kind"] = BID_KIND
        if record.get("case_no") or record.get("parcel"):
            out.append(record)
    return out, reported


def _get_grid(session: requests.Session, base_url: str) -> requests.Response:
    """GET the grid, retrying transport failures and 5xx answers with
    RETRY_BACKOFF_SECONDS. The last 5xx response is returned as-is so the
    caller's raise_for_status() records TRANSPORT_HTTP_5XX."""
    last_exc: Exception | None = None
    resp = None
    for attempt in range(1, TRANSPORT_ATTEMPTS + 1):
        LIMITER.before_request(_grid_url(base_url))
        try:
            resp = session.get(
                _grid_url(base_url),
                params={
                    "SearchType": SEARCH_TYPE,
                    "_search": "false",
                    "rows": str(ROWS_PER_PAGE),
                    "page": "1",
                    "sidx": "",
                    "sord": "asc",
                },
                headers={"User-Agent": UA, "X-Requested-With": "XMLHttpRequest"},
                timeout=30,
            )
        except (requests.exceptions.ConnectionError, requests.exceptions.Timeout) as exc:
            last_exc, resp = exc, None
            print(f"    transport failure on attempt {attempt}/{TRANSPORT_ATTEMPTS}: {type(exc).__name__}", flush=True)
        else:
            status = getattr(resp, "status_code", 200) or 200
            if status < 500:
                return resp
            last_exc = None
            print(f"    HTTP {status} on attempt {attempt}/{TRANSPORT_ATTEMPTS}", flush=True)
        if attempt < TRANSPORT_ATTEMPTS:
            time.sleep(_retry_delay(attempt, resp))
    if resp is not None:
        return resp
    assert last_exc is not None
    raise last_exc


def harvest_county(session: requests.Session, county: str, base_url: str) -> tuple[list[dict], dict]:
    """(rows, outcome) - outcome carries the platform's own `records`
    count, the only trustworthy empty signal on this platform (see the
    module docstring), so the caller can record EMPTY vs INCOMPLETE."""
    resp = _get_grid(session, base_url)
    resp.raise_for_status()
    try:
        payload = resp.json()
    except ValueError as exc:
        raise CategorizedError(
            "PARSE_FORMAT_CHANGE",
            f"grid endpoint did not return JSON (got {resp.headers.get('Content-Type')!r}) - "
            f"base URL may be wrong or the vendor changed the endpoint: {exc}",
        ) from exc
    if not isinstance(payload, dict) or "records" not in payload:
        raise CategorizedError("PARSE_FORMAT_CHANGE", "grid JSON has no `records` field - grid contract changed")

    rows, reported = _parse_rows(payload, county, base_url)

    # Loud, non-fatal cross-check. A genuine zero is normal on this platform
    # and must stay quiet; a MISMATCH is the thing that hid the original bug
    # for weeks, so it gets shouted about.
    if reported != len(rows):
        print(
            f"    WARNING: endpoint reports {reported} records but {len(rows)} were parsed"
            + (f" - more than the {ROWS_PER_PAGE}-row page size, pagination now needed" if reported > ROWS_PER_PAGE else "")
            + " - investigate before trusting this county's count",
            flush=True,
        )
    return rows, {"reported": reported, "rows": len(rows)}


def main() -> int:
    # Source permission (2026-10-12): no recorded fetch/parse permission for
    # fl_laft_pioneer -> 0 requests, exit 3. data/source_permissions.csv.
    _denied = _LS.permission_gate("fl_laft_pioneer")
    if _denied:
        return _denied
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(SOURCES_CSV, newline="", encoding="utf-8") as f:
        sources = list(csv.DictReader(f))

    recorder = StatusRecorder("fl_laft_pioneer", source_class="GOVERNMENT_PLATFORM")

    all_rows: list[dict] = []
    for i, src in enumerate(sources, 1):
        county, base_url = src["County"], src["BaseUrl"]
        print(f"[{i}/{len(sources)}] {county}", flush=True)
        try:
            session = requests.Session()
            rows, outcome = harvest_county(session, county, base_url)
            all_rows.extend(rows)
            if outcome["reported"] != outcome["rows"]:
                recorder.incomplete(county, "PARSE_COUNT_MISMATCH",
                                    f"platform reports {outcome['reported']} records, {outcome['rows']} parsed",
                                    row_count=len(rows), source_url=base_url)
            elif rows:
                priced = sum(1 for r in rows if r.get("bid"))
                print(f"    {len(rows)} properties ({priced} with a base bid)", flush=True)
                recorder.complete(county, len(rows), source_url=base_url)
            else:
                print("    no properties currently listed (platform reports 0 records)", flush=True)
                recorder.empty(county, "reported_count_zero", source_url=base_url)
        except Exception as exc:  # noqa: BLE001 - one bad county must not kill the whole run
            category, _detail = describe_exception(exc)
            print(f"    ERROR ({category}): {exc}", flush=True)
            recorder.failed(county, exc, source_url=base_url)

    recorder.write()
    print(recorder.summary_line(), flush=True)

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(all_rows, f, indent=2)

    if all_rows:
        fieldnames = sorted({k for row in all_rows for k in row.keys()})
        with open(OUT_CSV, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(all_rows)
    else:
        OUT_CSV.write_text("", encoding="utf-8")

    print("")
    print("=" * 50)
    print(f"Harvested {len(all_rows)} LAFT properties total")
    print(f"Counties with matches: {len({r['county'] for r in all_rows})} of {len(sources)} checked")
    print("=" * 50)
    print(f"Saved: {OUT_JSON}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
