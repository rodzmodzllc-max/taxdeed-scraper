#!/usr/bin/env python3
"""
Harvest "Lands Available for Taxes" (LAFT) listings from counties on the
RealTDM platform (realtdm.com) - a shared, multi-tenant case-management
system used by a cluster of Florida county Clerks (confirmed live 2026-08:
Alachua, Highlands, Lee, Sarasota, Flagler, Santa Rosa, Washington - see
../data/laft_realtdm_counties.csv). Different from harvest_all_counties.ps1's
RealForeclose/Realauction auction platform and from harvest_laft_html.py's
plain static-table counties - this is a third, distinct vendor.

RealTDM LOOKS like a JS search-form portal (confirmed via browser: dropdown
selection triggers no visible network activity until you click "Process
Search"), but turns out to be a plain HTML <form method="post"> - the
"Process Search" click just submits a normal form POST back to the same
URL and the server re-renders the page with results baked into the HTML.
No JavaScript execution is required - `requests` alone reproduces it.
Confirmed live via the browser's network panel on Alachua and Highlands
before writing this script.

Requests per county:
1. GET the list page. Each tenant assigns its OWN numeric ID to each case
   status (confirmed: Alachua's "List of Lands - Available For Public" is
   status 1171; Highlands' is 1857 - NOT a shared enum across tenants),
   but the status LABEL TEXT is identical across tenants (same vendor
   template) - the ID is embedded in the page as
   `<a data-status-id="NNNN">List of Lands - Available For Public</a>`,
   so it's looked up per county rather than hardcoded.
2. POST the same URL with `filtercasestatus=<that ID>` and the rest of
   the form's fields empty/default. The response HTML contains the
   result cards directly - no separate AJAX/JSON call to chase down.
3. One POST to /public/cases/details PER CASE, to get the purchase price -
   see "PURCHASE PRICE" below.

A few RealTDM subdomains that LOOK like real tenants from search results
turn out to be unconfigured placeholders - confirmed live: osceola.realtdm.com
and nassau.realtdm.com both render as clerk name "TEST" instead of a real
county name. Treated as a hard signal to skip that tenant entirely rather
than harvest garbage - see _is_placeholder_tenant().

PURCHASE PRICE (added 2026-08-26 - this closes a real data-quality bug).
The case-LIST view does not surface a purchase price at all. Its only
monetary column is "Surplus Balance", which is NOT the price - it is
leftover proceeds from the failed auction and is legitimately $0.00 on
essentially every Lands Available case. Because nothing was mapped to
`bid`, sync-laft-to-supabase.ps1's "no published price" fallback kicked in
and every RealTDM property landed in the database with bid = 0, rendering
as "$0" in the app. Confirmed 2026-08-26: that was ALL of Polk (16),
Sarasota (14), Alachua (4), Highlands (3) and Lee (1) - 38 properties, the
large majority of every $0 row in the whole LAFT dataset.

The price does exist: it is on each case's DETAIL page, labelled
"Purchase Price" (alongside "Redemption Amount"), reachable by POSTing
`caseID` / `openCaseList` / `isPublic=1` to /public/cases/details. This
harvester now does that, one request per case. The original decision to
skip it cited "fan-out cost", but measured against real data that cost is
~38 extra requests across 7 counties per run - negligible, and plainly
worth it versus publishing a wrong $0 for every RealTDM property.

IMPORTANT AND DELIBERATE - the figure captured here is the BASE purchase
price, and it is slightly LOW. Confirmed live on all three counties
checked: the server-rendered HTML carries a base figure (identical to the
case's Redemption Amount), and the page's own client-side JS then adds
recording fees, doc stamps and interest accrued as of today, landing
~0.5-4% higher (e.g. Polk case 79816: raw 4,774.04 vs rendered 4,829.88).
Since this harvester deliberately does not execute JS, it stores the base
figure. That is a conservative, real, useful number - vastly better than
the $0 it replaces - but it is NOT a final quote, and the true figure is
date-sensitive. It must not be presented to a user as an exact amount to
tender. If an exact figure is ever needed, either execute the page JS or
reproduce the itemised calculation from the detail page's
`modalPurchasePriceCalculations` line items (TDA_TC_CERTTOT, TDA_TC_DELTAX,
TC_INT, PURCHASE_DOCSTAMPS, etc.).

Parsing of that field is done by locating the visible label text
"Purchase Price" and taking the nearest currency value, rather than by a
fixed CSS path - the same match-a-stable-visible-label discipline used by
every other harvester in this project. A case whose price cannot be found
is left WITHOUT a bid (falling back to the old behaviour) and logged, so a
vendor markup change degrades to the previous state rather than silently
writing a wrong number.

Output: harvest_laft_realtdm.json / .csv - kept separate from the PDF and
plain-HTML harvesters' outputs. sync-laft-to-supabase.ps1 merges all three.
"""
from __future__ import annotations

import csv
import json
import re
import sys
import time
from datetime import datetime
from pathlib import Path

import requests
from bs4 import BeautifulSoup

from harvest_cache import PARSER_VERSION, load_cache, record_cache_stats, save_cache
import laft_status as _LS  # noqa: E402 - permission gate
from laft_status import CategorizedError, StatusRecorder, describe_exception

HERE = Path(__file__).resolve().parent
SOURCES_CSV = HERE / "../data/laft_realtdm_counties.csv"
OUT_DIR = HERE / "../out"
OUT_JSON = OUT_DIR / "harvest_laft_realtdm.json"
OUT_CSV = OUT_DIR / "harvest_laft_realtdm.csv"

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

# Different RealTDM tenants word this status differently even though it's
# the same status semantically. Confirmed live 2026-08: Alachua's and
# Highlands' tenants use the full "List of Lands - Available For Public",
# but Flagler's and Santa Rosa's tenants use the shorter "List of Lands"
# for what is otherwise the identical status - checked directly on each
# tenant's own /public/cases/list page via its data-status-id links.
# Before this fix, Flagler and Santa Rosa ERRORed on every single run
# ("status ... not found on this tenant") - not because they have no LAFT
# list, but because the exact-string match only ever tried the long
# variant. Tried in order, first match wins; exact string match (not a
# substring/contains check) so this can't accidentally match some other,
# unrelated status on a tenant that happens to contain "List of Lands" as
# a fragment of a longer label.
STATUS_LABELS = ("List of Lands - Available For Public", "List of Lands")

# .search + rest-of-string capture, not \S+ - confirmed live some counties'
# case numbers contain a space (Alachua: "TD 2025-003"), others don't
# (Highlands: "25000019") - \S+ would silently truncate the former at the
# first space.
CASE_NO_RE = re.compile(r"CASE #(.+)")

# The detail page's own label for the figure we want. Matched as visible
# text, not by CSS path - see the PURCHASE PRICE note in the module
# docstring. Kept as a tuple so a vendor rewording can be added without
# restructuring the lookup.
PURCHASE_PRICE_LABELS = ("Purchase Price",)

# A currency amount as the vendor renders it, e.g. "$4,829.88" or
# "4,829.88". Anchored on the decimal cents so it can't match a bare case
# number or a year.
CURRENCY_RE = re.compile(r"\$?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{2})|\d+\.\d{2})")
# What may stand between the label and its own figure; any other word is
# another label.
PRICE_GAP_RE = re.compile(
    r"(?:[^\w$(]|\([^)]*\)|\d{1,2}/\d{1,2}/\d{2,4}|\b(?:as|of|on|today|base|estimated|current|details?|view|calculations?)\b)*", re.I)

# The list row carries the case's internal numeric ID, which the detail
# endpoint needs. Confirmed live it appears both as a `data-caseid`
# attribute and inside a checkbox value shaped "<caseID>|<caseNumber>" -
# both are tried, since only one may survive a vendor markup tweak.
CASE_ID_IN_VALUE_RE = re.compile(r"^(\d+)\|")

# How long a cached purchase-price lookup stays valid (added 2026-09-07,
# see scripts/harvest_cache.py for the shared load_cache/save_cache this
# reuses, and its FORCE_HARVEST=true bypass which applies here too).
#
# Deliberately much shorter than harvest_cache.py's own 7-day
# MAX_ENTRY_AGE_SECONDS default: the PURCHASE PRICE section of this file's
# own module docstring already establishes that the captured base figure is
# itself date-sensitive (interest accrues day to day, even before the
# client-side JS markup this harvester doesn't execute). Serving a cached
# price across a day boundary would risk exactly the "a bid price update
# gets missed" failure mode this project cares about - the user's own
# request for this change specifically called that out.
#
# 12 hours means the once-daily scheduled `laft` job (0 12 * * * UTC) is
# always more than a cache-lifetime removed from the previous day's fetch,
# so every real production run refetches every real price - the cache
# cannot go stale in production. It only pays off for same-day reruns
# (a `workflow_dispatch` retry, or running the script twice in a row while
# testing), which is exactly where the ~1-request-per-case fan-out cost
# was otherwise being paid again for no reason. A stale/missing entry, like
# every cache in this project, just falls through to a fresh fetch - there
# is no path where a stale price can be served past this window.
#
# Deliberately NOT keyed to "an upcoming auction date within 24 hours" the
# way the original request proposed: these are Lands Available for Taxes
# properties, i.e. already past a failed auction with no further auction
# date to be near - there is no "auction date" field on a LAFT case to
# bypass against, so a date-based trigger would have nothing real to check.
PRICE_CACHE_MAX_AGE_SECONDS = 12 * 3600

# EMPTY-VS-BROKEN (2026-09-29, master LAFT audit Phase A4). This harvester's
# own docstring admitted that "0 results looks identical to no properties
# right now". Two signals now separate them:
#
#   1. The results page must still be a recognisable realTDM case-list page
#      (the `<a data-status-id=...>` status links are present). A response
#      without them - a login/disclaimer interstitial, an error page, a
#      vendor redesign - is a FORMAT CHANGE, never an empty list.
#   2. A recognised page with zero `.content-box.load-case` cards is EMPTY
#      only if it also carries one of the phrases below. None of these
#      phrases has been captured from a live tenant yet (the audit could
#      not reach the site), so until one is confirmed and added here a zero
#      is recorded INCOMPLETE / UNCONFIRMED_EMPTY: the county's existing
#      rows stay active and nothing is closed out on its account. That is
#      the deliberate fail-closed default; adding the real phrase upgrades
#      the signal, silence never does.
REALTDM_EMPTY_MARKERS = (
    "no cases found",
    "no records found",
    "no results found",
    "no cases match",
    "0 cases found",
)

# What the figure captured from the detail page IS: the case's purchase
# price as the clerk publishes it (base figure - see PURCHASE PRICE above).
BID_KIND = "FIXED_PURCHASE_PRICE"

# Tenants whose Clerk says in writing that the figure shown online is NOT the
# amount to purchase, and that the amount is quoted only on a written
# request. For these the detail-page figure is never stored as a price: each
# row carries no bid and bid_kind QUOTED_ON_APPLICATION (laft_lifecycle.
# amount_of keeps that kind, NULL amount). No detail request is made.
#   Brevard (added 2026-12-30): the Clerk's "Lands Available for Taxes"
#   document (vweb01.brevardclerk.us Files.Serve LOLA.pdf, read 2026-12-30)
#   says "Minimum bid amounts shown online for properties on the List of
#   Lands Available are not the current bid amount" and bids must be
#   requested in writing (up to 30 days).
PRICE_QUOTED_ON_REQUEST = frozenset({"Brevard"})
QUOTED_BID_KIND = "QUOTED_ON_APPLICATION"


def _page_recognised(soup: BeautifulSoup) -> bool:
    return soup.find("a", attrs={"data-status-id": True}) is not None


def _empty_marker_present(soup: BeautifulSoup) -> bool:
    text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True).lower())
    return any(marker in text for marker in REALTDM_EMPTY_MARKERS)


# RealTDM's own date format ("Oct 21, 2025") isn't one
# sync-laft-to-supabase.ps1's ConvertTo-IsoDate knows how to parse (it only
# tries MM/dd/yyyy, M/d/yyyy, yyyy-MM-dd) - converted here at harvest time
# instead of teaching the PowerShell side a fourth format, so every
# harvester keeps writing the same date shape.
def _reformat_date(s: str) -> str | None:
    s = (s or "").strip()
    if not s:
        return None
    try:
        return datetime.strptime(s, "%b %d, %Y").strftime("%m/%d/%Y")
    except ValueError:
        return s or None  # pass through unrecognized shapes rather than drop the data


def _is_placeholder_tenant(soup: BeautifulSoup) -> bool:
    """Confirmed live: osceola.realtdm.com and nassau.realtdm.com both exist
    as DNS/routes but were never configured for that county - the page
    renders clerk name "TEST" instead of a real county name. A subdomain
    guess that lands on one of these would otherwise harvest nothing
    silently (0 results looks identical to "no properties right now") -
    this makes it a loud skip instead."""
    header = soup.find(string=re.compile(r"\bTEST\b"))
    return header is not None and soup.title is not None and "TEST" in soup.title.get_text()


def _find_status_id(soup: BeautifulSoup, labels: tuple[str, ...]) -> tuple[str, str] | None:
    """Return (status_id, matched_label) for the first of `labels` found on
    this tenant's page, or None if none of them are present. Exact text
    match against each `<a data-status-id="...">` link's text, tried in
    the order given in `labels` - see the STATUS_LABELS comment for why
    more than one variant needs to be tried."""
    for a in soup.find_all("a", attrs={"data-status-id": True}):
        text = a.get_text(strip=True)
        if text in labels:
            return a["data-status-id"], text
    return None


def _extract_case_id(card) -> str | None:
    """The internal numeric case ID the detail endpoint keys off. Tries the
    `data-caseid` attribute first, then a checkbox value shaped
    "<caseID>|<caseNumber>" - see CASE_ID_IN_VALUE_RE. Returns None rather
    than raising, so a card without one just skips its price lookup."""
    if card.has_attr("data-caseid") and str(card["data-caseid"]).strip():
        return str(card["data-caseid"]).strip()
    node = card.select_one("[data-caseid]")
    if node is not None and str(node.get("data-caseid", "")).strip():
        return str(node["data-caseid"]).strip()
    for inp in card.select("input[value]"):
        m = CASE_ID_IN_VALUE_RE.match(str(inp.get("value", "")))
        if m:
            return m.group(1)
    return None


def _extract_purchase_price(html: bytes) -> str | None:
    """Pull the "Purchase Price" figure out of a case detail page.

    Matched by visible label text and then the nearest currency value,
    NOT by a fixed CSS path - see the module docstring. Returns the raw
    currency string (sync-laft-to-supabase.ps1's ToNum strips formatting)
    or None if the label isn't found, so the caller can log it and leave
    `bid` absent rather than write something wrong.
    """
    soup = BeautifulSoup(html, "html.parser")
    for label in PURCHASE_PRICE_LABELS:
        found = re.compile(rf"\b{re.escape(label)}\b", re.IGNORECASE)
        for node in soup.find_all(string=found):
            # Walk outward from the label a few levels; the amount is rendered
            # as a sibling/child within the same card, but the exact nesting
            # depth differs slightly between tenants. Only a figure that
            # follows the label directly is its value: where the price is
            # blank, the next figure belongs to another label (Redemption
            # Amount, Surplus, Assessed Value) and the price stays absent.
            el = node.parent
            for _ in range(4):
                if el is None:
                    break
                for after in found.split(el.get_text(" ", strip=True))[1:]:
                    gap = PRICE_GAP_RE.match(after)
                    m = CURRENCY_RE.match(after, gap.end())
                    if m:
                        return m.group(1)
                el = el.parent
    return None


def _fetch_purchase_price(session: requests.Session, base_url: str, case_id: str) -> str | None:
    """One POST to the detail endpoint for a single case. Never raises -
    a per-case network/parse failure must not abort the county, let alone
    the run; the caller logs and leaves `bid` absent."""
    try:
        resp = session.post(
            f"{base_url}/public/cases/details",
            data={"caseID": case_id, "openCaseList": case_id, "isPublic": "1"},
            headers={"User-Agent": UA},
            timeout=30,
        )
        resp.raise_for_status()
        return _extract_purchase_price(resp.content)
    except Exception:  # noqa: BLE001 - deliberately swallowed, see docstring
        return None


def _parse_cases(html: bytes, county: str, source_url: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    cards = soup.select(".content-box.load-case")
    out: list[dict] = []
    for card in cards:
        case_el = card.select_one(".fs-5")
        case_text = case_el.get_text(strip=True) if case_el else ""
        m = CASE_NO_RE.search(case_text)
        if not m:
            continue
        record: dict = {"county": county, "source": "laft", "url_auction": source_url, "case_no": m.group(1)}
        case_id = _extract_case_id(card)
        if case_id:
            record["_case_id"] = case_id
        for row in card.select(".data-row"):
            label_el = row.select_one(".data-label")
            value_el = row.select_one(".data-value")
            if not label_el or not value_el:
                continue
            label = label_el.get_text(strip=True).lower()
            value = value_el.get_text(strip=True)
            if not value or value.upper() == "N/A":
                continue
            if label == "parcel number":
                record["parcel"] = value
            elif label == "sale date":
                d = _reformat_date(value)
                if d:
                    record["sale_date"] = d
            # "Date Created" and "Surplus Balance" are real fields on the
            # card but not ones sync-laft-to-supabase.ps1 reads - skipped
            # rather than mapped to something misleading (Surplus Balance
            # in particular is NOT the LAFT purchase price - a different
            # figure entirely, almost always $0.00 for a LAFT case - do not
            # ever map it to `bid`). The real price comes from the detail
            # page instead - see _fetch_purchase_price.
        if record.get("case_no") or record.get("parcel"):
            out.append(record)
    return out


def classify_results_page(html: bytes, rows: list[dict]) -> dict:
    """The empty-vs-broken outcome for one tenant's results POST - pure, so
    it can be tested on captured HTML. Keys: page_recognised, empty_marker,
    rows."""
    soup = BeautifulSoup(html, "html.parser")
    return {
        "page_recognised": _page_recognised(soup),
        "empty_marker": (not rows) and _empty_marker_present(soup),
        "rows": len(rows),
    }


def harvest_county(session: requests.Session, county: str, subdomain: str,
                    price_cache: dict, new_price_cache: dict) -> tuple[list[dict], dict, int, int]:
    base_url = f"https://{subdomain}.realtdm.com"
    url = f"{base_url}/public/cases/list"
    resp = session.get(url, headers={"User-Agent": UA}, timeout=30)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.content, "html.parser")

    if _is_placeholder_tenant(soup):
        raise CategorizedError("PLACEHOLDER_TENANT", f"{subdomain}.realtdm.com is an unconfigured placeholder tenant (renders as \"TEST\") - not a real county instance")

    found = _find_status_id(soup, STATUS_LABELS)
    if not found:
        raise CategorizedError("PARSE_FORMAT_CHANGE", f'none of the known "List of Lands" status labels {STATUS_LABELS!r} were found on this tenant - label wording may differ here')
    status_id, matched_label = found
    if matched_label != STATUS_LABELS[0]:
        print(f"    (matched alternate label {matched_label!r})", flush=True)

    form_data = {
        "filterPageNumber": "1",
        "filterFiltered": "1",
        "sectionRouteCode": "",
        "isPublic": "1",
        "filtercasestatus": status_id,
        "filterPartyName": "",
        "filterCaseNumber": "",
        "filterParcelNumber": "",
        "filterAppNumber": "",
        "filterCertNumber": "",
        "filterPropAddress": "",
        "filterSaleDateStart": "",
        "filterSaleDateStop": "",
        "filterBalanceType": "",
        # Confirmed default is 20/page - set high enough that a LAFT-sized
        # result set (single digits to low dozens, per every county checked
        # so far) never needs real pagination handling.
        "filterCasesPerPage": "500",
    }
    resp = session.post(url, data=form_data, headers={"User-Agent": UA}, timeout=30)
    resp.raise_for_status()
    rows = _parse_cases(resp.content, county, url)
    outcome = classify_results_page(resp.content, rows)

    if county in PRICE_QUOTED_ON_REQUEST:
        for row in rows:
            row.pop("_case_id", None)
            row.pop("bid", None)
            row["bid_kind"] = QUOTED_BID_KIND
        if rows:
            print(f"    purchase price: quoted on written request by the Clerk - no figure stored for {len(rows)} case(s)",
                  flush=True)
        outcome["price_unparsed"] = 0
        return rows, outcome, 0, 0

    # Second pass: one detail request per case for the purchase price. See
    # the PURCHASE PRICE section of the module docstring for why this is
    # worth the fan-out and why the figure is deliberately the base one.
    #
    # Change detection (added 2026-09-07): a price fetched within the last
    # PRICE_CACHE_MAX_AGE_SECONDS is reused instead of re-hit - see that
    # constant's comment for why the window is short enough that this never
    # serves a stale price on the real daily production schedule.
    priced = 0
    reused = 0
    missing_id = 0
    unparsed = 0
    now = time.time()
    for row in rows:
        case_id = row.pop("_case_id", None)
        if not case_id:
            missing_id += 1
            continue
        cache_key = f"{subdomain}:{case_id}"
        cached = price_cache.get(cache_key)
        price = None
        if cached and cached.get("price") and (now - float(cached.get("fetched_at", 0))) < PRICE_CACHE_MAX_AGE_SECONDS:
            price = cached["price"]
            reused += 1
        else:
            price = _fetch_purchase_price(session, base_url, case_id)
        if price:
            row["bid"] = price
            row["bid_kind"] = BID_KIND
            priced += 1
            new_price_cache[cache_key] = {"price": price, "fetched_at": now}
        else:
            unparsed += 1
    if rows:
        cache_note = f" ({reused} from cache)" if reused else ""
        print(f"    purchase price: {priced}/{len(rows)} found{cache_note}", flush=True)
        if missing_id:
            print(f"    WARNING: {missing_id} case(s) had no extractable case ID - no price looked up for those", flush=True)
        if unparsed:
            print(f"    WARNING: {unparsed} case(s) returned no parseable \"Purchase Price\" - left without a bid rather than guessing", flush=True)
    outcome["price_unparsed"] = unparsed + missing_id

    # "attempted" = every case a price lookup was actually possible for
    # (has a case ID) - excludes missing_id, which was never a candidate for
    # either a live fetch or a cache hit. This is the denominator
    # record_cache_stats() uses in main(), not len(rows).
    return rows, outcome, reused, priced + unparsed


def main() -> int:
    # Source permission (2026-10-12): no recorded fetch/parse permission for
    # fl_laft_realtdm -> 0 requests, exit 3. data/source_permissions.csv.
    _denied = _LS.permission_gate("fl_laft_realtdm")
    if _denied:
        return _denied
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(SOURCES_CSV, newline="", encoding="utf-8") as f:
        sources = list(csv.DictReader(f))

    # Purchase-price change detection - see PRICE_CACHE_MAX_AGE_SECONDS above
    # for the freshness window, and scripts/harvest_cache.py for load_cache/
    # save_cache and the shared FORCE_HARVEST=true bypass (set that env var
    # to force every case's price to be re-fetched regardless of cache age).
    price_cache = load_cache("laft_realtdm_prices")
    new_price_cache: dict = {}
    total_reused = 0
    total_attempted = 0

    recorder = StatusRecorder("fl_laft_realtdm", source_class="GOVERNMENT_PLATFORM", parser_version=str(PARSER_VERSION))

    all_rows: list[dict] = []
    for i, src in enumerate(sources, 1):
        county, subdomain = src["County"], src["Subdomain"]
        source_url = f"https://{subdomain}.realtdm.com/public/cases/list"
        print(f"[{i}/{len(sources)}] {county}", flush=True)
        try:
            session = requests.Session()
            rows, outcome, reused, attempted = harvest_county(session, county, subdomain, price_cache, new_price_cache)
            total_reused += reused
            total_attempted += attempted
            note = f"{outcome.get('price_unparsed', 0)} row(s) without a parseable purchase price" if outcome.get("price_unparsed") else None
            if rows:
                print(f"    {len(rows)} properties", flush=True)
                all_rows.extend(rows)
                recorder.complete(county, len(rows), source_url=source_url, reason=note)
            elif not outcome["page_recognised"]:
                print("    results page not recognised as a realTDM case list - INCOMPLETE (format change?)", flush=True)
                recorder.incomplete(county, "PARSE_FORMAT_CHANGE",
                                    "results response carried no realTDM status links - page shape not recognised",
                                    source_url=source_url)
            elif outcome["empty_marker"]:
                print("    no properties currently listed (tenant says so)", flush=True)
                recorder.empty(county, "empty_marker", source_url=source_url)
            else:
                print("    0 cases and no empty-result marker - INCOMPLETE (unconfirmed empty; see REALTDM_EMPTY_MARKERS)", flush=True)
                recorder.incomplete(county, "UNCONFIRMED_EMPTY",
                                    "zero case cards on a recognised page, but no empty-result phrase confirmed for this platform",
                                    source_url=source_url)
        except Exception as exc:  # noqa: BLE001 - one bad county must not kill the whole run
            category, _detail = describe_exception(exc)
            print(f"    ERROR ({category}): {exc}", flush=True)
            recorder.failed(county, exc, source_url=source_url)

    save_cache("laft_realtdm_prices", new_price_cache)
    recorder.write()
    print(recorder.summary_line(), flush=True)
    # Denominator is purchase-price lookups attempted, not len(sources) as in
    # the other two harvesters' record_cache_stats() calls - this cache
    # operates per-case, not per-source, so that's the unit a "hit ratio"
    # actually means here.
    record_cache_stats("laft_realtdm_prices", total_reused, total_attempted)
    if total_reused:
        print(f"\n{total_reused} purchase-price lookup(s) served from cache (fetched within the last "
              f"{PRICE_CACHE_MAX_AGE_SECONDS // 3600}h).", flush=True)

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

    with_bid = sum(1 for r in all_rows if r.get("bid"))
    print("")
    print("=" * 50)
    print(f"Harvested {len(all_rows)} LAFT properties total")
    print(f"Counties with matches: {len({r['county'] for r in all_rows})} of {len(sources)} checked")
    print(f"With a purchase price: {with_bid} of {len(all_rows)}")
    print("=" * 50)
    print(f"Saved: {OUT_JSON}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
