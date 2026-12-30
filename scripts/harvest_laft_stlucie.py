#!/usr/bin/env python3
"""
Harvest "Lands Available for Taxes" (LAFT) listings for St. Lucie County from
its AcclaimWeb/TributeWeb platform (by Aptitude Solutions) -
acclaimweb.stlucieclerk.gov/TributeWeb/ - a sixth distinct LAFT vendor,
separate from the PDF counties, the plain-HTML-table counties, the RealTDM
counties, the Pioneer/TaxSmartWeb counties, and Orange County's own TDSM
tool (see harvest_laft_pdfs.py / harvest_laft_html.py / harvest_laft_realtdm.py
/ harvest_laft_pioneer.py / harvest_laft_orange.py).

Single county so far - built as a standalone script (same pattern as Orange
County's harvester) rather than a CSV-driven list, since St. Lucie is the
only confirmed county on this exact platform. If more AcclaimWeb/TributeWeb
counties are confirmed later, this should be refactored into a CSV-driven
harvester the same way Pioneer/RealTDM are.

USES A REAL HEADLESS BROWSER (Playwright/Chromium), matching the same
precaution established for the Pioneer/TaxSmartWeb harvester, for the same
class of reason:

1. Confirmed live via the browser (2026-08-25) that clicking the "Lands
   Available" search-option link (a plain `<a href="#">` with NO visible
   onclick attribute in the DOM - it's bound via whatever JS framework this
   app uses, not inline HTML) is required before the "Search Records"
   button (`<input type="submit" id="butSearch">`) will search the right
   record set. This is the exact same "hidden tab/panel" class of bug that
   broke the Pioneer harvester's first Playwright attempt - see that
   module's docstring for the general lesson. Confirmed this app's page is
   real ASP.NET WebForms (a `__VIEWSTATE` hidden field is present), so the
   fix used for Volusia's __doPostBack pattern (a plain `requests`
   GET-then-POST with the captured viewstate) might also work here, but
   given the confirmed hidden-JS-click-handler dependency (not just a
   __doPostBack call) and this project's now-established "don't trust an
   HTTP-level reproduction of an unfamiliar site's search without checking
   it against a county KNOWN to have live data" lesson (see
   harvest_laft_pioneer.py), Playwright is used here from the start rather
   than attempting a `requests`-based reproduction first.
2. Confirmed live: clicking "Lands Available" then "Search Records" (a real
   `<form method="post">` submit, same URL, page reload) correctly returns
   St. Lucie's real live Lands Available list - confirmed with 5 real
   properties at the time of writing (Applicant/Case Number/Certificate
   Number/Issue Year/Parcel ID/Sale Date/Current Status/Opening
   Bid/Property Owners, status "LA" on every row).

Results table: a plain Bootstrap table, `<table id="dgResults"
class="table table-condensed">` - NOT a jqGrid like Pioneer's. Its header
row uses plain `<td>` cells (not `<th>`) with no id/class/aria-describedby
of any kind, so columns are matched by READING THE HEADER ROW'S TEXT AND
BUILDING A NAME->INDEX MAP at parse time, rather than assuming a fixed
column order - this is more robust to the vendor silently reordering
columns than a hardcoded positional index would be, and mirrors the
suffix-matching approach used for Pioneer's jqGrid (matching by a stable
identifier found in the live markup, not by position/assumption).

Zero-results handling: not yet confirmed live what a genuine zero look like
on this platform (St. Lucie has always had live LAFT properties whenever
checked so far) - treated the same as Pioneer's "no grid found" case (an
empty list, not an error) since that's the most common zero-result pattern
across every LAFT vendor in this project so far. Worth re-confirming by
hand if this ever silently returns 0 in production, per the same
known-nonzero-county discipline used for Pioneer.

CI note: relies on the same `playwright install chromium --with-deps` CI
step already added for the Pioneer harvester.

Output: harvest_laft_stlucie.json / .csv - kept separate from the other
harvesters' outputs. sync-laft-to-supabase.ps1 merges all of them.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

import laft_status as _LS  # noqa: E402 - permission gate
from laft_status import CategorizedError, StatusRecorder, describe_exception

HERE = Path(__file__).resolve().parent
OUT_DIR = HERE / "../out"
OUT_JSON = OUT_DIR / "harvest_laft_stlucie.json"
OUT_CSV = OUT_DIR / "harvest_laft_stlucie.csv"

BASE_URL = "https://acclaimweb.stlucieclerk.gov/TributeWeb/"
COUNTY = "St. Lucie"

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

# Matched by visible text, not by any id/href - see module docstring. The
# link has no stable id/onclick attribute in the DOM to key off of.
LANDS_AVAILABLE_LINK_SELECTOR = 'a:text-is("Lands Available")'
SEARCH_BUTTON_SELECTOR = "#butSearch"
RESULTS_TABLE_SELECTOR = "table#dgResults"

# Output field name for each known header-row label. Any header cell not in
# this map is still captured (slugified) rather than silently dropped, so a
# new column the vendor adds shows up in the output instead of vanishing.
HEADER_FIELD_MAP = {
    "applicant": "applicant",
    "case number": "case_no",
    "certificate number": "certificate_no",
    "issue year": "issue_year",
    "parcel id": "parcel",
    "sale date": "sale_date",
    "current status": "status",
    "opening bid": "bid",
    "property owners": "owners",
}

BID_KIND = "OPENING_BID"  # the results grid's own header: "Opening Bid"


def harvest() -> list[dict]:
    return harvest_with_outcome()[0]


# One more attempt after a timeout (2026-12-30): the 2026-12-30 09:57 UTC run
# FAILED with "Page.click: Timeout 10000ms exceeded" waiting for the "Lands
# Available" link, while the 2026-12-28 and 2026-12-29 runs read the list
# COMPLETE - a slow page, not a layout change. A page the site refuses
# (HTTP 403 / the CDN's "Access Denied" page, which this host answers some
# networks) is NEVER retried or worked around: it is reported as blocked.
ATTEMPTS = 2
RETRY_PAUSE_SECONDS = 20
LINK_TIMEOUT_MS = 25_000


def blocked_page(status: int | None, title: str) -> bool:
    """True when the site refused the request (HTTP 403, or the CDN's
    "Access Denied" page) - a block to report, not something to retry."""
    return status == 403 or "access denied" in (title or "").lower()


def _read_once(p) -> str:
    browser = p.chromium.launch()
    page = browser.new_page(user_agent=UA)
    try:
        resp = page.goto(BASE_URL, timeout=30_000, wait_until="load")
        status = resp.status if resp is not None else None
        title = page.title()
        if blocked_page(status, title):
            raise CategorizedError("TRANSPORT_HTTP_403_BLOCKED",
                                   f"search page answered HTTP {status} ({title!r}) - blocked by the site, not retried")
        # Activate the "Lands Available" search option first - see
        # module docstring. Its own search-criteria panel (and correct
        # search-button behavior) depends on this being clicked first,
        # the same class of dependency confirmed for Pioneer.
        try:
            page.click(LANDS_AVAILABLE_LINK_SELECTOR, timeout=LINK_TIMEOUT_MS)
        except Exception as exc:  # noqa: BLE001 - say which page was showing
            print(f"    'Lands Available' link not found; page HTTP {status}, title {title!r}", flush=True)
            raise exc
        page.wait_for_selector(SEARCH_BUTTON_SELECTOR, state="visible", timeout=10_000)
        page.click(SEARCH_BUTTON_SELECTOR, timeout=10_000)
        page.wait_for_load_state("load", timeout=30_000)
        return page.content()
    finally:
        browser.close()


def read_with_retry(reader, *, attempts: int = ATTEMPTS, pause: float = RETRY_PAUSE_SECONDS, sleep=None) -> str:
    """reader() -> page HTML. A timeout gets one more try after `pause`
    seconds; a block (CategorizedError) or any other error is raised at once."""
    import time
    sleep = sleep or time.sleep
    for attempt in range(1, attempts + 1):
        try:
            return reader()
        except CategorizedError:
            raise
        except Exception as exc:  # noqa: BLE001 - only timeouts are retried
            if attempt >= attempts or "timeout" not in type(exc).__name__.lower():
                raise
            print(f"    attempt {attempt} timed out ({type(exc).__name__}); trying once more in {pause:.0f}s", flush=True)
            sleep(pause)
    raise RuntimeError("unreachable")


def harvest_with_outcome() -> tuple[list[dict], dict]:
    with sync_playwright() as p:
        html = read_with_retry(lambda: _read_once(p))
    return _parse_results_with_outcome(html)


# "Current Status" is "LA" on every offered row; these say the property is gone.
GONE_STATUSES = frozenset({"SOLD", "REDEEMED", "CANCELED", "CANCELLED", "WITHDRAWN", "ESCHEATED"})


def _slugify(label: str) -> str:
    return "_".join(label.lower().split())


def _parse_results(html: str) -> list[dict]:
    return _parse_results_with_outcome(html)[0]


def _parse_results_with_outcome(html: str) -> tuple[list[dict], dict]:
    """(rows, outcome). outcome["table_found"] is True when the results
    grid rendered with a header row - a grid with zero data rows is then a
    real, published-but-empty list (EMPTY). No grid at all is NOT a
    confirmed zero: this module's own docstring records that what a genuine
    zero looks like on this platform has never been observed, so that case
    is INCOMPLETE / UNCONFIRMED_EMPTY."""
    from bs4 import BeautifulSoup

    outcome = {"table_found": False, "rows": 0}
    soup = BeautifulSoup(html, "html.parser")
    table = soup.select_one(RESULTS_TABLE_SELECTOR)
    if table is None:
        return [], outcome

    rows = table.find_all("tr")
    if not rows:
        return [], outcome

    header_cells = [c.get_text(strip=True) for c in rows[0].find_all(["td", "th"])]
    if not header_cells or not any(header_cells):
        return [], outcome
    outcome["table_found"] = True
    field_names = [
        HEADER_FIELD_MAP.get(label.lower(), _slugify(label)) for label in header_cells
    ]

    out: list[dict] = []
    skipped = unread = 0
    for row in rows[1:]:
        cells = row.find_all("td")
        if not cells or len(cells) != len(field_names):
            # Pagination/footer rows (e.g. a lone page-number cell) won't
            # match the header's column count - skip rather than misalign.
            # Counted (main() logs it) so a paginated grid or a layout
            # change can never silently drop properties.
            if cells:
                skipped += 1
                # A footer, or the pager of a one-page grid, hides nothing.
                if set(re.findall(r"\d+", row.get_text(" ", strip=True))) - {"1"}:
                    unread += 1
            continue
        record = {
            field_names[i]: cells[i].get_text(strip=True)
            for i in range(len(cells))
            if cells[i].get_text(strip=True)
        }
        status = (record.get("status") or "").upper()
        if status in GONE_STATUSES:
            continue
        if status and not status.startswith("LA"):
            unread += 1                       # a status this reader does not know is never offered
            continue
        if record and not (record.get("case_no") or record.get("parcel") or record.get("certificate_no")):
            unread += 1
        if record.get("case_no") or record.get("parcel") or record.get("certificate_no"):
            record["county"] = COUNTY
            record["source"] = "laft"
            record["url_auction"] = BASE_URL
            if record.get("bid"):
                record["bid_kind"] = BID_KIND
            out.append(record)

    outcome["skipped_rows"] = skipped
    outcome["unread_rows"] = unread
    out, outcome["shared_case"] = disambiguate_shared_cases(out)
    outcome["rows"] = len(out)
    return out, outcome


def disambiguate_shared_cases(rows: list[dict]) -> tuple[list[dict], dict]:
    """The grid can list one case number on more than one row. The sync
    keys on (county, case_no) and keeps the LAST row of a key, so before
    this two of St. Lucie's five rows never reached the database
    (2026-11-06/07). Per shared case:
      * rows with the same parcel are one property listed twice: the last
        row is kept (what the sync kept), the others dropped and counted;
      * rows with different parcels are different properties: the last
        row keeps the plain case number (the identity already stored), each
        earlier parcel gets '<case>/<parcel>' so it is no longer dropped.
    Returns (rows, counts); counts carry numbers only, never a value."""
    groups: dict[str, list[int]] = {}
    for i, r in enumerate(rows):
        if r.get("case_no"):
            groups.setdefault(r["case_no"], []).append(i)
    counts = {"cases": 0, "rows": 0, "distinct_parcels": 0, "distinct_certificates": 0,
              "duplicate_rows_dropped": 0, "rows_renamed": 0}
    drop: set[int] = set()
    for case, idx in groups.items():
        if len(idx) < 2:
            continue
        counts["cases"] += 1
        counts["rows"] += len(idx)
        counts["distinct_parcels"] += len({rows[i].get("parcel") for i in idx})
        counts["distinct_certificates"] += len({rows[i].get("certificate_no") for i in idx})
        last_parcel = rows[idx[-1]].get("parcel")
        seen_parcels = {last_parcel}
        for i in reversed(idx[:-1]):
            parcel = rows[i].get("parcel")
            if parcel in seen_parcels or not parcel:
                drop.add(i)
                counts["duplicate_rows_dropped"] += 1
                continue
            seen_parcels.add(parcel)
            rows[i] = {**rows[i], "case_no": f"{case}/{parcel}"}
            counts["rows_renamed"] += 1
    return [r for i, r in enumerate(rows) if i not in drop], counts


def record_outcome(recorder: StatusRecorder, rows: list[dict], outcome: dict) -> None:
    if outcome.get("unread_rows"):
        recorder.incomplete(COUNTY, "PARSE_FORMAT_CHANGE", "grid rows not read (a further page, another layout or an unknown status)",
                            row_count=len(rows), source_url=BASE_URL)
    elif rows:
        recorder.complete(COUNTY, len(rows), source_url=BASE_URL)
    elif outcome.get("table_found"):
        recorder.empty(COUNTY, "empty_table", source_url=BASE_URL)
    else:
        recorder.incomplete(COUNTY, "UNCONFIRMED_EMPTY",
                            "no results grid rendered - a genuine zero has never been observed on this platform",
                            source_url=BASE_URL)


def main() -> int:
    # Source permission (2026-10-12): no recorded fetch/parse permission for
    # fl_laft_stlucie -> 0 requests, exit 3. data/source_permissions.csv.
    _denied = _LS.permission_gate("fl_laft_stlucie")
    if _denied:
        return _denied
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    recorder = StatusRecorder("fl_laft_stlucie", source_class="GOVERNMENT_PLATFORM")
    print(f"[1/1] {COUNTY}", flush=True)
    outcome: dict = {}
    try:
        rows, outcome = harvest_with_outcome()
        record_outcome(recorder, rows, outcome)
    except Exception as exc:  # noqa: BLE001 - report cleanly, don't crash the job
        category, _detail = describe_exception(exc)
        print(f"    ERROR ({category}): {exc}", flush=True)
        recorder.failed(COUNTY, exc, source_url=BASE_URL)
        rows = []
    recorder.write()
    print(recorder.summary_line(), flush=True)

    if rows:
        print(f"    {len(rows)} properties", flush=True)
    shared = (outcome or {}).get("shared_case") or {}
    if shared.get("cases"):
        print(f"    {shared['cases']} case number(s) on {shared['rows']} rows: {shared['distinct_parcels']} distinct parcel(s), "
              f"{shared['distinct_certificates']} distinct certificate(s); {shared['duplicate_rows_dropped']} repeated row(s) dropped, "
              f"{shared['rows_renamed']} row(s) given a case/parcel identity", flush=True)
    if (outcome or {}).get("skipped_rows"):
        print(f"    {outcome['skipped_rows']} grid row(s) skipped: cell count differs from the header (pager or layout change)", flush=True)
    if not rows:
        print("    no properties currently listed", flush=True)

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(rows, f, indent=2)

    if rows:
        fieldnames = sorted({k for row in rows for k in row.keys()})
        with open(OUT_CSV, "w", newline="", encoding="utf-8") as f:
            import csv

            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)
    else:
        OUT_CSV.write_text("", encoding="utf-8")

    print("")
    print("=" * 50)
    print(f"Harvested {len(rows)} LAFT properties total (St. Lucie County)")
    print("=" * 50)
    print(f"Saved: {OUT_JSON}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
