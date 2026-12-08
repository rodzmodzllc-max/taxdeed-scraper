#!/usr/bin/env python3
"""
Harvest "Lands Available for Taxes" (LAFT) lists published as real, static
HTML tables directly on the county Clerk's own site - no PDF download, no
login, no search form required.

Companion to harvest_laft_pdfs.py, which covers the PDF-published counties.
This one covers the counties a fresh 2026-08 research pass confirmed publish
a real table embedded in the page HTML. See ../data/laft_html_sources.csv
for the confirmed-live list (one row per county, URL + notes) - adding a
county here is a CSV edit, not a code change, same convention as the PDF
harvester.

That research pass checked 26 of Florida's larger/higher-volume counties.
(harvest_laft_pdfs.py's docstring cites an earlier "~20 counties confirmed
HTML table" estimate from an audit spreadsheet - that file no longer exists
anywhere in this project, so its findings couldn't be verified or reused.
This is a from-scratch replacement pass, and it came back far more
conservative: of the 26 counties actually fetched and read, only 4 turned
out to be real static HTML tables. Most large counties gate the list behind
a search portal instead - RealTDM/Realauction case search, Landmark Web, a
custom ASP.NET disclaimer-postback, or a JS "report" app (Miami-Dade's
GovHub). Those need portal/form automation, not a simple GET+parse, and are
deliberately NOT handled by this script - see the commit this shipped in
for the full county-by-county writeup.)

Like the PDF harvester: never fabricate a value. If a county's table
doesn't publish a field, leave it null rather than guess. Indian River's
page explicitly warns the listed price is stale and buyers must call the
Tax Collector for the real current price - that disclaimer is preserved
verbatim (see NOTES_BY_COUNTY below) rather than silently dropped.

Uses the same "find the header row by content, not position" approach the
PDF harvester already uses for Hendry's buried header, adapted to HTML:
scans every <table> on the page (not just the first) and scores each row by
how many cells match a known column name, since several of these sites bury
the real data table inside old nested-table page layouts (confirmed live on
Escambia - 6+ decorative tables before the real one) or serve it from an
embedded iframe on a completely different subdomain than the page a person
would actually load (confirmed on Leon - leonclerk.com is just a wrapper;
the real table lives at lforms.leonclerk.com and is what's in the CSV), or
bury it dozens of blank Excel-export rows into one giant frameset-sheet
table (confirmed on Gadsden - see laft_html_sources.csv's Notes for that
county; also the reason the header-row scan can't assume the header is near
the top of the table).

Send a full, browser-realistic header set (not just User-Agent) on every
request - confirmed live 2026-08: 3 of these 18 counties (Escambia,
Columbia, Union) returned a 403 with only a User-Agent header set, despite
the exact same page loading fine in an ordinary browser and currently
having real (or legitimately empty) content - i.e. not a dead link, a
request-shape block. See BROWSER_HEADERS below.

CONFIRMED LIVE 2026-08-25 (workflow run #46): the fuller header set did
NOT fix Escambia/Columbia/Union - all three still 403 with it. Since the
same pages load fine from an ordinary (non-datacenter) IP, this points to
an IP-range block on GitHub Actions' runner IPs rather than anything
request-shape related, which no header change can fix. Left in place
anyway (harmless, and it may still help other counties or future WAF
configs) but do not assume this closes the gap for those three without
checking the next run's log.

FIXED 2026-08-25 (added a proxy fallback): since the block is IP-based, the
actual fix has to change where the request comes from, not what it looks
like. `fetch()` below tries the direct request first (free, zero added
latency, and confirmed live to work for all 15 non-blocked counties), and
only on a 403 retries once through ScraperAPI (https://www.scraperapi.com,
free tier - 5,000 requests/month, ~90/month is all these 3 counties need on
a daily schedule), which proxies the request through a rotating
non-datacenter IP pool and sidesteps the IP-reputation block. Requires the
SCRAPERAPI_KEY repo secret; see harvest-and-sync.yml for how it's wired in.

Output: harvest_laft_html.json / .csv - kept separate from
harvest_laft.json (the PDF harvester's own output) so this never has to
touch that script. sync-laft-to-supabase.ps1 reads both.
"""
from __future__ import annotations

import csv
import json
import os
import re
import sys
import time
from datetime import date, datetime
from pathlib import Path

import requests
from bs4 import BeautifulSoup

from harvest_cache import PARSER_VERSION, conditional_get, load_cache, record_cache_stats, save_cache
from laft_purchase_paths import apply_rules, capture_links, link_evidence, links_as_dicts, links_from_dicts, load_rules, write_evidence
from unit_freshness import backoff_decision, load_persisted as load_freshness, lookup as freshness_lookup
import laft_status as _LS  # noqa: E402 - permission gate
from laft_status import (CategorizedError, StatusRecorder, amount_kind_for_header, describe_exception,
                         extract_list_as_of, record_identifiers_plausible, unread_property)

HERE = Path(__file__).resolve().parent
SOURCES_CSV = HERE / "../data/laft_html_sources.csv"
OUT_DIR = HERE / "../out"
OUT_JSON = OUT_DIR / "harvest_laft_html.json"
OUT_CSV = OUT_DIR / "harvest_laft_html.csv"

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

# A bare User-Agent header is enough for 15 of these 18 counties, but 3
# (Escambia, Columbia, Union - confirmed live 2026-08) return a 403 with
# just that, from what looks like basic WAF/bot-detection gating on a
# thin, non-browser-realistic header set rather than blocking the UA
# string itself (both sites load fine, with real/legitimately-empty
# content, when opened in an actual browser). Sending the same header set
# a real browser sends is the standard fix for this class of block and is
# harmless for every county that was already working with UA alone.
# CONFIRMED LIVE 2026-08-25: it did NOT actually fix those three (still
# 403 - see the module docstring) but is left in place as a harmless,
# still-plausibly-correct improvement.
#
# Accept-Encoding deliberately omits "br" (Brotli) - confirmed live
# 2026-08-25: advertising it caused several counties (Sumter, Dixie,
# Franklin, Gulf, Holmes, Lafayette) to come back with "Some characters
# could not be decoded, and were replaced with REPLACEMENT CHARACTER."
# The `requests` library only auto-decompresses Brotli if the optional
# `brotli`/`brotlicffi` package is installed, which it isn't here - so a
# server that takes the hint and actually sends Brotli-encoded content
# gets silently mangled into garbage bytes on this end. Every one of those
# six counties happened to still resolve to "no properties currently
# listed" this run because looks_empty() apparently still matched through
# the corruption, but that's luck, not a guarantee for a real, non-empty
# row - so this stays gzip/deflate only, which `requests` decodes
# natively and no county has ever failed on.
BROWSER_HEADERS = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate",
    "Connection": "keep-alive",
    "Upgrade-Insecure-Requests": "1",
}

# ScraperAPI proxy fallback for the counties whose WAF 403s GitHub Actions'
# runner IPs specifically (Escambia, Columbia, Union - confirmed live
# 2026-08-25, see module docstring). Free tier: 5,000 requests/month,
# https://www.scraperapi.com - signed up for and configured by the project
# owner, never by this script. Read from the SCRAPERAPI_KEY repo secret at
# run time; intentionally NOT hardcoded or defaulted to anything, so a
# missing key fails loudly (see fetch()) instead of silently skipping the
# proxy step and reporting a blocked county as "0 properties."
SCRAPERAPI_KEY = os.environ.get("SCRAPERAPI_KEY", "").strip()
SCRAPERAPI_ENDPOINT = "https://api.scraperapi.com/"

# Confirmed live 2026-08-25 (first real run with a key configured): the 403
# IP-block workaround itself works correctly - all 3 blocked counties (
# Escambia, Columbia, Union) correctly triggered the proxy fallback - but
# ScraperAPI's own proxy pool returned a transient "500 Server Error:
# Internal Server Error" for 2 of the 3 (Escambia, Union) rather than page
# content. Columbia, hit in the exact same run through the exact same code
# path, succeeded on the first try - so this isn't a fundamental block on
# those 2 counties, it's node-level flakiness in ScraperAPI's own pool (a
# single bad/overloaded proxy node in the rotation, not specific to any one
# target site). Retrying a couple of times before giving up costs nothing
# beyond the retried requests themselves, still comfortably inside the free
# tier's monthly quota for 3 counties checked once a day.
SCRAPERAPI_MAX_ATTEMPTS = 3
SCRAPERAPI_RETRY_DELAY_SECONDS = 4

def fetch(session: requests.Session, url: str, *, extra_headers: dict | None = None,
          timeout: int = 30) -> requests.Response:
    """GET `url` directly first - this is free and works for every county
    that isn't actually IP-blocked (15 of 18, confirmed live). Only on a 403
    does this fall back to the ScraperAPI proxy (see SCRAPERAPI_KEY comment
    above), which routes the request through a rotating non-datacenter IP
    and gets past an IP-reputation block that no header change can fix -
    retried up to SCRAPERAPI_MAX_ATTEMPTS times since the proxy pool itself
    occasionally 500s on an individual node (see SCRAPERAPI_MAX_ATTEMPTS
    comment). A non-403 error on the DIRECT request (timeout, DNS failure,
    500, etc.) is left alone and propagates as-is without ever touching the
    proxy - the fallback is specifically for the IP-block signature (403
    despite a full browser header set), not a general retry-on-any-error
    wrapper, so a genuinely broken/dead source still surfaces as its own
    distinct error rather than being masked.

    `extra_headers` (added 2026-09-07) layers on top of BROWSER_HEADERS for
    the direct request only - this is how the change-detection cache (see
    _CacheAwareFetcher below) sends If-None-Match/If-Modified-Since without
    this function needing to know anything about caching. The ScraperAPI
    proxy call deliberately does NOT forward these - its API only takes a
    target url + api key, no custom request headers - so the 3 proxied
    counties (Escambia, Columbia, Union) never get a 304 and always do a
    full fetch+parse. That's a fail-safe default, not a bug: those 3 were
    never conditional before this change either."""
    req_headers = dict(BROWSER_HEADERS)
    if extra_headers:
        req_headers.update(extra_headers)
    resp = session.get(url, headers=req_headers, timeout=timeout)
    if resp.status_code != 403:
        resp.raise_for_status()
        return resp

    # Routing around a block through a commercial proxy is its own operation
    # (pre-sale blocker 4). Without a recorded fetch_via_proxy permission the
    # 403 stands and the county reads FAILED / PERMISSION_DENIED.
    _proxy = _LS.permission("fl_laft_html", "fetch_via_proxy")
    if not _proxy.allowed:
        raise CategorizedError("PERMISSION_DENIED", f"blocked with 403; proxy fallback not permitted "
                                                    f"[{_proxy.reason_code}] {_proxy.reason}")

    if not SCRAPERAPI_KEY:
        raise CategorizedError(
            "PROXY_NOT_CONFIGURED",
            "blocked with 403 (this is the known IP-range block on GitHub "
            "Actions runners, not a dead source - see module docstring) and "
            "SCRAPERAPI_KEY is not set, so there's no proxy to fall back to",
        )

    last_exc: Exception | None = None
    for attempt in range(1, SCRAPERAPI_MAX_ATTEMPTS + 1):
        print(
            f"    direct request blocked (403) - retrying via ScraperAPI proxy "
            f"(attempt {attempt}/{SCRAPERAPI_MAX_ATTEMPTS})...",
            flush=True,
        )
        try:
            resp = session.get(
                SCRAPERAPI_ENDPOINT,
                # country_code=us: these are all Florida county government
                # sites - forcing a US-sourced proxy IP avoids ever routing
                # through a non-US node that a .gov-adjacent site's WAF might
                # treat with even more suspicion than a plain datacenter IP.
                # Doesn't cost extra credits on ScraperAPI's plans (unlike
                # e.g. premium=true, deliberately not used here for that
                # reason - the free tier's rotating datacenter pool is what's
                # actually needed to dodge an IP-reputation block, not a
                # premium/residential pool).
                params={"api_key": SCRAPERAPI_KEY, "url": url, "country_code": "us"},
                timeout=60,
            )
            resp.raise_for_status()
            return resp
        except requests.exceptions.HTTPError as exc:
            last_exc = exc
            print(f"    proxy attempt {attempt} failed: {exc}", flush=True)
            if attempt < SCRAPERAPI_MAX_ATTEMPTS:
                time.sleep(SCRAPERAPI_RETRY_DELAY_SECONDS)

    assert last_exc is not None
    # Every proxy attempt failed. This is a PROXY failure, not a source
    # failure and not an empty list - recorded as such so the county is
    # FAILED in harvest_laft_status.json rather than a silent zero.
    raise CategorizedError("PROXY_FAILURE", f"ScraperAPI proxy failed on all {SCRAPERAPI_MAX_ATTEMPTS} attempts: {last_exc}") from last_exc


class _CacheAwareFetcher:
    """Adapts fetch() to the plain `.get(url, headers=..., timeout=...)`
    interface harvest_cache.conditional_get() expects, so this harvester
    gets the same HTTP-conditional-request + content-hash caching already
    proven in harvest_laft_pdfs.py, without conditional_get() needing to
    know anything about fetch()'s ScraperAPI 403 fallback. conditional_get()
    passes only the conditional validators (If-None-Match/If-Modified-Since)
    as `headers` - fetch() layers those on top of BROWSER_HEADERS itself."""

    def __init__(self, session: requests.Session):
        self.session = session

    def get(self, url: str, headers: dict | None = None, timeout: int = 30):
        return fetch(self.session, url, extra_headers=headers, timeout=timeout)


# Confirmed live 2026-08 (see laft_html_sources.csv Notes column for detail
# per county) - preserved verbatim on every row from that county rather than
# silently dropped, since it changes whether the published `bid` can be
# trusted at all.
NOTES_BY_COUNTY = {
    "Indian River": "Amounts listed are no longer the real opening bid per the county's own page - contact the Tax Collector (772-226-1338) for the current purchase price before relying on `bid` here.",
}

# Column-header aliases -> normalized field name. Matched case-insensitively
# after stripping whitespace/punctuation (see normalize_header). Deliberately
# generous with aliases so a new county added to the CSV later has a decent
# chance of working without a code change - add new aliases here, don't
# special-case a county by name in the parsing logic itself.
HEADER_MAP = {
    "case number": "case_no", "case #": "case_no", "case no": "case_no",
    "case number date": "case_no", # Manatee: "Case Number / Date" (slash stripped)
    "sale #": "case_no", "sale number": "case_no",
    "file no.": "case_no", "file no": "case_no", "file number": "case_no",
    "clerks filenumber": "case_no", # Escambia: "Clerk's FileNumber" (apostrophe stripped)
    "tax deed #": "case_no", "tax deed number": "case_no",
    "certificate #": "certificate_no", "certificate number": "certificate_no",
    "cert. no": "certificate_no", "cert no": "certificate_no", "cert. no.": "certificate_no",
    "certificate": "certificate_no", "tax certificate #": "certificate_no",
    "certification number": "certificate_no", # Leon
    "parcel id": "parcel", "parcel #": "parcel", "parcel number": "parcel",
    "parcel identification number": "parcel", "parcel id number": "parcel",
    "owner": "owner_name", "owners": "owner_name", "owner(s)": "owner_name",
    "name in which assessed": "owner_name",
    "last owner of record": "owner_name", # Gadsden
    "auction date": "sale_date", "sale date": "sale_date", "sales date": "sale_date",
    "original sale date": "sale_date", "tax deed sale date": "sale_date",
    "date of tax deed sale": "sale_date",
    "escheatment date": "escheatment_date", "expiration date": "escheatment_date",
    "amount to purchase": "bid", "opening bid": "bid", "minimum bid": "bid",
    "original opening bid": "bid", "purchase price": "bid", "price": "bid",
    "initial bid": "bid", "opening bid amount": "bid",
    "assessed value": "assessed", "property address": "address", "address": "address",
    "taxes address": "address", "legal address": "address",
    "legal description": "legal_desc", "description": "legal_desc",
    "description of property": "legal_desc",
    "homestead": "homestead",
    # If this column has a value, the property has already been sold and is
    # no longer available - same convention as the PDF harvester's Hendry fix.
    "sold to": "sold_to", "sold": "sold_to", "purchaser": "sold_to",
}

EMPTY_MARKERS = (
    "no available lands", "no properties at this time", "no properties available",
    "no parcels available", "there are no properties", "nothing available",
    "no lands available",
    # Read off the county pages themselves 2026-10-26 (each county read
    # INCOMPLETE every day because its own empty statement was not known):
    # Hamilton "No available properties at this time.", Holmes "THERE ARE NO
    # LOLA FILES AT THIS TIME" (LOLA = List Of Lands Available), Gulf "Gulf
    # County Does Not Have Any Property On The List Of Lands."
    "no available properties", "no lola files",
    "does not have any property on the list of lands",
    # Walton's Clerk page (waltonclerkfl.gov "Tax Deed List of Lands", read
    # 2026-11-30): "No list of available land is currently available."
    "no list of available land",
)

# Several clerk sites built on one WordPress theme (Franklin, Taylor,
# Lafayette - read 2026-10-26) render their lists client-side from a Vue
# component whose data is server-rendered into an attribute:
#   <tax-deed-sales :taxdeeds="[{...}, ...]">
# There is no <table> in the HTML, so the table parser saw nothing and the
# county read INCOMPLETE every day while Franklin (2) and Taylor (10)
# published real Lands Available entries. The same component also carries
# upcoming tax-deed SALES on other pages (Lafayette's tax-deeds page), so an
# entry counts as Lands Available only when the site's own permalink puts it
# in its `landavailables` post type; anything else is never inventory here.
_VUE_TAXDEEDS_RE = re.compile(r"<tax-deed-sales\b[^>]*?\s:taxdeeds\s*=\s*\"([^\"]*)\"", re.I | re.S)
_VUE_LAFT_POST_TYPE = "landavailables"
# Entry `status` values that mean the entry is on the list as offered. Any
# other value is not understood: the county reads INCOMPLETE (nothing is
# closed on a read we do not understand). "sold" is the list's own sold mark.
_VUE_OFFERED_STATUSES = frozenset({"", "available", "active"})
_VUE_SOLD_STATUSES = frozenset({"sold"})


def _vue_post_type(link: str | None) -> str | None:
    from urllib.parse import urlparse  # noqa: PLC0415
    parts = [p for p in urlparse(str(link or "")).path.split("/") if p]
    return parts[0].lower() if parts else None


def _vue_date(value) -> str | None:
    """MM/DD/YYYY from the component's own formatted date ("03/04/2024 10:00
    am" -> "03/04/2024"); None when it publishes none."""
    m = re.match(r"\s*(\d{1,2}/\d{1,2}/\d{4})", str(value or ""))
    return m.group(1) if m else None


def vue_taxdeed_entries(html_text: str) -> list[list[dict]] | None:
    """The decoded `:taxdeeds` arrays of every <tax-deed-sales> component on
    the page, or None when the page has no such component. A component
    whose attribute does not decode to a list of objects is returned as []
    (seen, not understood)."""
    import html as _html  # noqa: PLC0415
    found = _VUE_TAXDEEDS_RE.findall(html_text or "")
    if not found:
        return None
    out: list[list[dict]] = []
    for raw in found:
        try:
            data = json.loads(_html.unescape(raw))
        except ValueError:
            out.append([])
            continue
        out.append([d for d in data if isinstance(d, dict)] if isinstance(data, list) else [])
    return out


def rows_from_vue_taxdeeds(html_text: str, county: str, source_url: str) -> tuple[list[dict], dict] | None:
    """(rows, info) from the page's Lands Available component entries, or
    None when the page carries no `landavailables` entry at all (the caller
    then falls back to the table parser). `info` counts what was not kept:
    sold (identities in info['sold_rows']), rejected (identifier gate) and
    unrecognised (a status this reader does not understand)."""
    arrays = vue_taxdeed_entries(html_text)
    if arrays is None:
        return None
    entries = [e for arr in arrays for e in arr if _vue_post_type(e.get("link")) == _VUE_LAFT_POST_TYPE]
    if not entries:
        return None
    info = {"sold_rows": [], "rejected": 0, "unrecognised": 0}
    rows: list[dict] = []
    for e in entries:
        status = str(e.get("status") or "").strip().lower()
        record: dict = {"county": county, "source": "laft", "url_auction": source_url}
        case_no = str(e.get("file") or "").strip()
        parcel = str(e.get("parcel") or "").strip()
        cert = str(e.get("cert") or "").strip()
        if case_no:
            record["case_no"] = case_no
        if parcel:
            record["parcel"] = parcel
        if cert:
            record["certificate_no"] = cert
        sale = _vue_date(e.get("formatted_sale_date"))
        if sale:
            record["sale_date"] = sale
        esch = _vue_date(e.get("formatted_escheatment_date"))
        if esch:
            record["escheatment_date"] = esch
        # The figure is the ORIGINAL opening bid on both sites: Taylor's own
        # page says "The amounts listed are no longer the opening bid", and
        # Franklin labels its figure original_bid. Never a current price.
        amount = str(e.get("original_bid") or e.get("opening_bid") or "").strip()
        if amount and re.fullmatch(r"\d+(?:\.\d+)?", amount.replace(",", "")):
            record["bid"] = amount
            record["bid_kind"] = amount_kind_for_header("original opening bid")
        links = []
        if str(e.get("link") or "").startswith("https://"):
            links.append({"header": "Lands Available entry", "text": str(e.get("title") or ""), "href": e["link"]})
        pdf = e.get("pdf_file") if isinstance(e.get("pdf_file"), dict) else {}
        if str(pdf.get("url") or "").startswith("https://"):
            links.append({"header": "Tax deed file", "text": str(pdf.get("title") or ""), "href": pdf["url"]})
        if links:
            record["row_links"] = links
        if not (record.get("case_no") or record.get("parcel")) or not record_identifiers_plausible(record):
            info["rejected"] += 1
            continue
        if status in _VUE_SOLD_STATUSES:
            ident = _sold_identity(record)
            if ident:
                info["sold_rows"].append(ident)
            continue
        if status not in _VUE_OFFERED_STATUSES:
            info["unrecognised"] += 1
            continue
        rows.append(finalize_record(record))
    return rows, info

# Putnam publishes real, current LAFT data (confirmed live 2026-08, 38
# properties) but not as a column-oriented table at all - it's a layout
# table where each property spans two rows: a 2-cell row ("T.D. <case>" /
# owner name) followed by a 3-cell row cramming links, legal description +
# parcel, and the three dates/price together into single cells. The
# header-row-by-content scan above finds nothing here (there's no row where
# multiple cells match a known column name - every cell is a paragraph of
# mixed text), so without this fallback Putnam would silently report 0
# properties despite having real, valuable data. Written as a structural
# pattern match (any table with "T.D. <case>" 2-cell rows), not a
# county-name check, so it applies automatically if another county turns
# out to share the same template.
_TD_CASE_RE = re.compile(r"^T\.D\.\s*(\S+)")
_PARCEL_SPLIT_RE = re.compile(r"Parcel Number\s*([\w.\-]+)", re.IGNORECASE)
_AUCTION_DATE_RE = re.compile(r"Auction date:\s*([\d/]+)", re.IGNORECASE)
_AVAILABLE_DATE_RE = re.compile(r"Available for Purchase:\s*([\d/]+)", re.IGNORECASE)
_PRICE_RE = re.compile(r"Estimated Purchase Price:\s*\$?([\d,]+\.\d{2})", re.IGNORECASE)

def normalize_header_key(h: str) -> str:
    key = re.sub(r"[^a-z0-9()#. ]", "", re.sub(r"\s+", " ", (h or "").strip().lower()))
    return re.sub(r"\s+", " ", key).strip()


def normalize_header(h: str) -> str | None:
    if not h:
        return None
    return HEADER_MAP.get(normalize_header_key(h))

def normalize_parcel(p: str) -> str:
    return re.sub(r"\s+", "", p.strip()).upper()

def canonical_key(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", value.upper())

def finalize_record(record: dict) -> dict:
    if record.get("parcel"):
        record["parcel"] = normalize_parcel(record["parcel"])
    if not record.get("case_no") and record.get("parcel"):
        record["case_no"] = canonical_key(record["parcel"])
    return record

def looks_empty(text: str) -> bool:
    low = re.sub(r"\s+", " ", text.lower())
    return any(marker in low for marker in EMPTY_MARKERS)

def _find_header_row(rows: list[list[str]]) -> tuple[int, list] | None:
    """Same discipline as the PDF harvester's _find_header_row: can't assume
    the header is row 0, and require at least 2 real field matches so a
    coincidental single match (a stray "Description" in body text) doesn't
    get mistaken for a real header."""
    best_idx, best_fields, best_score = None, None, 1
    for idx, row in enumerate(rows):
        fields = [normalize_header(c) for c in row]
        score = sum(1 for f in fields if f)
        if score > best_score:
            best_idx, best_fields, best_score = idx, fields, score
    if best_idx is None:
        return None
    return best_idx, best_fields

def _table_to_rows(table) -> list[list[str]]:
    rows = []
    for tr in table.find_all("tr"):
        cells = tr.find_all(["th", "td"])
        if cells:
            rows.append([c.get_text(" ", strip=True) for c in cells])
    return rows

# Pages that carry the tax-deed SALES next to the List of Lands
# (data/laft_html_sources.csv): only a table under a Lands Available heading is
# the list there. Elsewhere the page itself is the list.
COMBINED_PAGES = frozenset({"DeSoto", "Gulf", "Lafayette", "Wakulla"})
_LANDS_HEADING = re.compile(r"lands?\s+available|available\s+(?:lands?|for\s+taxes)|lists?\s+of\s+lands|\blola\b", re.I)
_OTHER_HEADING = re.compile(r"\b(?:upcoming|scheduled|previous|past|sold|redeemed|surplus|overbid)\b", re.I)


def _section_of(table) -> tuple[str, str]:
    """(the heading the table stands under, the text between the two)."""
    caption = table.find("caption")
    if caption and caption.get_text(strip=True):
        return caption.get_text(" ", strip=True), ""
    between: list[str] = []
    for el in table.previous_elements:
        name = getattr(el, "name", None)
        if name is None:
            between.append(str(el))
        elif name in ("h1", "h2", "h3", "h4", "h5", "h6", "strong", "b"):
            text = el.get_text(" ", strip=True)
            if text and (name.startswith("h") or _LANDS_HEADING.search(text) or _OTHER_HEADING.search(text)):
                return text, " ".join(reversed(between))
    return "", " ".join(reversed(between))


def _future_sale(record: dict) -> bool:
    """Land is available only after its sale: a later date is a scheduled sale."""
    for fmt in ("%m/%d/%Y", "%m-%d-%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(str(record.get("sale_date") or "").strip(), fmt).date() > date.today()
        except ValueError:
            continue
    return False


def _rows_from_card_table(rows: list[list[str]], county: str, source_url: str, unread: list | None = None) -> list[dict]:
    """See the _TD_CASE_RE comment above - fallback for Putnam-style "two
    rows per property, no header" tables. Scans for a 2-cell row starting
    with "T.D. <case>" followed by a 3-cell detail row, and pulls fields out
    of the crammed-together cell text with the same labeled-field regexes
    the PDF harvester's extract_label_value_rows() uses for Marion.
    `unread` (optional list) collects the cards that could not be read."""
    out: list[dict] = []
    i = 0
    while i < len(rows):
        row = rows[i]
        if len(row) == 2:
            m = _TD_CASE_RE.match(row[0].strip())
            if m and i + 1 < len(rows) and len(rows[i + 1]) == 3:
                case_no = m.group(1)
                owner_name = row[1].strip()
                detail = rows[i + 1]
                legal_and_parcel = detail[1]
                parcel_m = _PARCEL_SPLIT_RE.search(legal_and_parcel)
                legal_desc = (legal_and_parcel[:parcel_m.start()] if parcel_m else legal_and_parcel).strip()
                dates_price = detail[2]
                auction_m = _AUCTION_DATE_RE.search(dates_price)
                avail_m = _AVAILABLE_DATE_RE.search(dates_price)
                price_m = _PRICE_RE.search(dates_price)

                record: dict = {
                    "county": county, "source": "laft", "url_auction": source_url,
                    "case_no": case_no,
                }
                if owner_name:
                    record["owner_name"] = owner_name
                if legal_desc:
                    record["legal_desc"] = legal_desc
                if parcel_m:
                    record["parcel"] = parcel_m.group(1)
                if auction_m:
                    record["sale_date"] = auction_m.group(1)
                if avail_m:
                    # Not one of the standard fields sync-laft-to-supabase.ps1
                    # reads - kept in the JSON/CSV artifact for visibility
                    # (when the property actually becomes purchasable) even
                    # though it isn't synced to Supabase today.
                    record["available_date"] = avail_m.group(1)
                if price_m:
                    record["bid"] = price_m.group(1)
                    # Putnam's own label: "Estimated Purchase Price".
                    record["bid_kind"] = "ESTIMATED_PURCHASE_PRICE"
                if record_identifiers_plausible(record):
                    out.append(finalize_record(record))
                elif unread is not None:
                    unread.append(1)
                i += 2
                continue
            if m and unread is not None:
                unread.append(1)
        i += 1
    return out

def extract_rows(html: bytes, county: str, source_url: str) -> list[dict]:
    return extract_rows_with_outcome(html, county, source_url)[0]


def extract_rows_with_outcome(html: bytes, county: str, source_url: str) -> tuple[list[dict], dict]:
    """(rows, outcome). `outcome` records what the parser SAW so a zero can
    be classified honestly (see scripts/laft_status.py):

        empty_marker        - the page says nothing is listed        -> EMPTY
        header_table_found  - a table with a recognised header row was
                              found; with zero data rows that is a real,
                              published-but-empty list                -> EMPTY
        card_rows           - Putnam-style card table matched
        rows                - usable rows extracted

    No recognised table, no card rows and no marker (a page whose table
    structure was never seen populated - Sumter, Lafayette - or a page
    that changed shape) is INCOMPLETE: the list may be empty, this parser
    did not confirm it."""
    outcome = {"empty_marker": False, "header_table_found": False, "card_rows": False, "rows": 0, "rejected": 0,
               "list_as_of": None,
               # Rows the list itself marks sold ('Sold To' with a value):
               # identities only (county + case / parcel), for
               # scripts/inventory_status_writer.py - never inventory.
               "sold_rows": [],
               # Properties on the list this parser did not read: the list
               # was not read in full, so nothing may be closed from it.
               "unread": 0}
    soup = BeautifulSoup(html, "html.parser")
    page_text = soup.get_text(" ", strip=True)
    # The page's own "as of / updated / list date" statement, if it makes
    # one (laft_status.extract_list_as_of - the same phrase set the PDF
    # harvester reads off the document text). Recorded on the county's
    # status entry as list_as_of; never the retrieval time.
    outcome["list_as_of"] = extract_list_as_of(page_text)
    # A page whose tax-deed component carries entries, none of them in the
    # Lands Available post type (Lafayette's redesigned tax-deeds page,
    # 2026-11-30: one sale entry, no List of Lands anywhere on the site) is
    # a sale page, not a list - recorded so the county reads INCOMPLETE as
    # UNCONFIRMED_EMPTY rather than as a vanished table.
    _arrays = vue_taxdeed_entries(html.decode("utf-8", "replace") if isinstance(html, (bytes, bytearray)) else str(html or ""))
    outcome["sale_component_only"] = bool(_arrays) and any(_arrays) and not any(
        _vue_post_type(e.get("link")) == _VUE_LAFT_POST_TYPE for arr in _arrays for e in arr)
    # The statement may be about the sales on a combined page ("There are no
    # properties scheduled for sale"), so the list itself is read first.
    says_empty = looks_empty(page_text)

    # Vue-rendered list (Franklin / Taylor theme) - see _VUE_TAXDEEDS_RE.
    raw_text = html.decode("utf-8", "replace") if isinstance(html, (bytes, bytearray)) else str(html or "")
    vue = rows_from_vue_taxdeeds(raw_text, county, source_url)
    if vue is not None:
        vue_rows, info = vue
        outcome["vue_component"] = True
        outcome["sold_rows"] = info["sold_rows"]
        outcome["rejected"] = info["rejected"]
        outcome["unrecognised_status"] = info["unrecognised"]
        outcome["rows"] = len(vue_rows)
        if vue_rows or not says_empty:
            return vue_rows, outcome

    best: tuple | None = None
    tables: list[tuple] = []
    best_score = 1
    for table in soup.find_all("table"):
        rows = _table_to_rows(table)
        if len(rows) < 1:
            continue
        found = _find_header_row(rows)
        if not found:
            continue
        header_idx, field_names = found
        heading, between = _section_of(table)
        lands = bool(_LANDS_HEADING.search(heading))
        if not lands and (says_empty or county in COMBINED_PAGES or _OTHER_HEADING.search(heading)):
            outcome["other_tables"] = outcome.get("other_tables", 0) + 1
            continue
        score = sum(1 for f in field_names if f)
        tables.append((header_idx, field_names, rows, [normalize_header_key(c) for c in rows[header_idx]],
                       capture_links(table, source_url), table, between))
        if score > best_score:
            best_score = score
            # The anchors of every cell, per <tr> (same order as `rows`):
            # what the list publishes as links, kept beside each row for the
            # purchase-path rules (scripts/laft_purchase_paths.py).
            best = tables[-1]

    if not best and says_empty:
        outcome["empty_marker"] = True
        return [], outcome
    if not best:
        # No table had a real header row - try the card-style fallback
        # (Putnam) before giving up entirely.
        for table in soup.find_all("table"):
            rows = _table_to_rows(table)
            unread: list = []
            card_rows = _rows_from_card_table(rows, county, source_url, unread)
            if card_rows or unread:
                outcome["unread"] = len(unread)
                outcome["card_rows"] = True
                kept = [r for r in card_rows if not r.get("sold_to")]
                outcome["sold_rows"] = [x for x in (_sold_identity(r) for r in card_rows if r.get("sold_to")) if x]
                outcome["rows"] = len(kept)
                return kept, outcome
        return [], outcome
    outcome["header_table_found"] = True
    header_idx, field_names, rows, header_keys, links_by_row, best_table, between = best
    body = rows[header_idx + 1:]
    links_body = links_by_row[header_idx + 1:] + [[]] * (len(rows) - len(links_by_row))
    # The same list in several tables (one per year or section): same header,
    # not one table inside the other.
    for idx, _, more, keys, more_links, table, text in tables:
        if table is best_table or keys != header_keys or best_table in table.parents or table in best_table.parents:
            continue
        body = body + more[idx + 1:]
        links_body = links_body + more_links[idx + 1:] + [[]] * (len(more) - len(more_links))
        between += " " + text

    note = NOTES_BY_COUNTY.get(county)
    outcome["identified"] = "case_no" in field_names or "parcel" in field_names
    out: list[dict] = []
    for k, raw in enumerate(body):
        cell_texts = [c.strip() for c in raw if c and c.strip()]
        if not cell_texts:
            continue
        if all(looks_empty(c) for c in cell_texts):
            outcome["empty_marker"] = True
            continue

        record: dict = {"county": county, "source": "laft", "url_auction": source_url}
        if note:
            record["notes"] = note
        for i, field in enumerate(field_names):
            if not field or i >= len(raw):
                continue
            val = raw[i].strip()
            if val:
                record[field] = val
                if field == "bid":
                    record["bid_kind"] = amount_kind_for_header(header_keys[i] if i < len(header_keys) else None)
        if record.get("sold_to"):
            ident = _sold_identity(record)
            if ident:
                outcome["sold_rows"].append(ident)
            continue
        if record.get("case_no") or record.get("parcel"):
            # Identifier plausibility gate (laft_status.plausible_identifier):
            # a second header line ("Account" in Escambia's case column,
            # 2026-09) is not a property. Dropped whole, counted.
            if not record_identifiers_plausible(record):
                outcome["rejected"] += 1
                outcome["unread"] += unread_property(record)
                continue
            if _future_sale(record):
                outcome["rejected"] += 1
                outcome["unread"] += 1
                continue
            links = links_body[k] if k < len(links_body) else []
            if links:
                record["row_links"] = links_as_dicts(links)
            out.append(finalize_record(record))
        elif unread_property(record) or (not outcome["identified"] and len(cell_texts) > 1):
            outcome["unread"] += 1
    if says_empty and looks_empty(between) and out:
        # The list's own section says it is empty above rows that read as
        # properties: neither statement is taken.
        outcome["unread"] += len(out)
        out = []
    elif says_empty and not out and not outcome["unread"]:
        outcome["empty_marker"] = True
    outcome["rows"] = len(out)
    return out, outcome


def _sold_identity(record: dict) -> dict | None:
    """The identity of a row the list marks sold - county + case / parcel
    as the sync would key it - and nothing else (never the purchaser)."""
    ident = finalize_record({k: record.get(k) for k in ("county", "case_no", "parcel") if record.get(k)})
    if not ident.get("county") or not (ident.get("case_no") or ident.get("parcel")) or not record_identifiers_plausible(ident):
        return None
    return {"county": ident["county"], "case_no": ident.get("case_no"), "parcel": ident.get("parcel"), "source": "laft"}

def main() -> int:
    # Source permission (2026-10-12): no recorded fetch/parse permission for
    # fl_laft_html -> 0 requests, exit 3. data/source_permissions.csv.
    _denied = _LS.permission_gate("fl_laft_html")
    if _denied:
        return _denied
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(SOURCES_CSV, newline="", encoding="utf-8") as f:
        sources = list(csv.DictReader(f))

    # Change detection - see scripts/harvest_cache.py for the full rationale
    # and harvest_laft_pdfs.py for the original implementation of this same
    # pattern. A county whose page is byte-identical to the one we already
    # parsed costs nothing beyond (at most) the direct-fetch round trip,
    # instead of a full BeautifulSoup extract_rows() pass over every <table>
    # on the page. Any cache problem falls straight through to the original
    # fetch-and-parse path, so the worst case is simply the old behaviour.
    cache = load_cache("laft_html")
    new_cache: dict = {}
    reused = 0

    recorder = StatusRecorder("fl_laft_html", source_class="GOVERNMENT_DIRECT", parser_version=str(PARSER_VERSION))
    # Purchase-path rules (data/laft_purchase_link_rules.csv - none enabled
    # until verified) and the per-unit freshness record that drives the
    # blocked-source back-off (scripts/unit_freshness.py).
    rules = load_rules()
    freshness = load_freshness()
    link_evidence_by_county: dict[str, dict] = {}
    sold_rows: list[dict] = []

    all_rows: list[dict] = []
    session = requests.Session()
    fetcher = _CacheAwareFetcher(session)
    for i, src in enumerate(sources, 1):
        county, url = src["County"], src["Url"]
        print(f"[{i}/{len(sources)}] {county}", flush=True)
        entry = cache.get(url)
        status_kw = dict(source_url=(src.get("SourcePage") or "").strip() or url, document_url=url)
        attempt, why = backoff_decision(freshness_lookup(freshness, "FL", "fl_laft_html", county))
        if not attempt:
            # Held: no request is made, the county is recorded FAILED with the
            # hold as its reason (fail closed downstream), the cache is kept.
            print(f"    skipped - {why}", flush=True)
            recorder.failed(county, "TRANSPORT_HTTP_403_BLOCKED", why, **status_kw)
            if entry:
                new_cache[url] = entry
            continue
        try:
            status, content, validators = conditional_get(fetcher, url, entry, timeout=30)
            doc_kw = dict(document_sha256=validators.get("sha256"), document_etag=validators.get("etag"),
                          document_last_modified=validators.get("last_modified"))

            if status in ("not_modified", "unchanged") and entry and "rows" in entry:
                rows = entry["rows"]
                cacheable = True
                reused += 1
                why = "server says unchanged" if status == "not_modified" else "identical content"
                print(f"    unchanged ({why}) - reusing {len(rows)} cached rows, parse skipped", flush=True)
                doc_kw["list_as_of"] = entry.get("list_as_of")
                recorder.complete(county, len(rows), from_cache=True, **status_kw, **doc_kw)
            else:
                if content is None:
                    # 304 but no cached rows to reuse (cache was cleared, or
                    # this entry predates row caching) - refetch
                    # unconditionally rather than reporting zero rows.
                    resp = fetch(session, url)
                    content = resp.content
                rows, outcome = extract_rows_with_outcome(content, county, url)
                doc_kw["list_as_of"] = outcome.get("list_as_of")
                sold_rows.extend(outcome.get("sold_rows") or [])
                if outcome.get("sold_rows"):
                    print(f"    {len(outcome['sold_rows'])} row(s) the list marks sold - identities recorded, not inventory", flush=True)
                if outcome.get("rejected"):
                    print(f"    {outcome['rejected']} row(s) rejected by the identifier gate (not a parcel/case number)", flush=True)
                if outcome.get("unrecognised_status"):
                    # An entry whose status this reader does not understand:
                    # the list was read but not understood in full, so it
                    # never closes anything (rows read are still synced).
                    print(f"    {len(rows)} properties, {outcome['unrecognised_status']} entry(ies) with an "
                          "unrecognised status - INCOMPLETE", flush=True)
                    recorder.incomplete(county, "PARSE_FORMAT_CHANGE",
                                        "list entries carry a status this reader does not recognise",
                                        row_count=len(rows), **status_kw, **doc_kw)
                elif outcome.get("unread"):
                    print(f"    {len(rows)} properties, {outcome['unread']} not read - INCOMPLETE", flush=True)
                    recorder.incomplete(county, "PARSE_FORMAT_CHANGE", "rows of the list were not read",
                                        row_count=len(rows), **status_kw, **doc_kw)
                elif rows:
                    print(f"    {len(rows)} properties", flush=True)
                    recorder.complete(county, len(rows), **status_kw, **doc_kw)
                elif outcome["empty_marker"]:
                    print("    no properties currently listed (page says so)", flush=True)
                    recorder.empty(county, "empty_marker", **status_kw, **doc_kw)
                elif outcome.get("rejected"):
                    # A recognised table whose every row failed the identifier
                    # gate is a layout change, not an empty list - never EMPTY
                    # (EMPTY would let the lifecycle close the county out).
                    print("    0 usable rows - INCOMPLETE (every parsed row failed the identifier gate)", flush=True)
                    recorder.incomplete(county, "PARSE_FORMAT_CHANGE",
                                        "every parsed row failed the identifier plausibility gate",
                                        **status_kw, **doc_kw)
                elif outcome["header_table_found"]:
                    print("    no properties currently listed (recognised table, zero data rows)", flush=True)
                    recorder.empty(county, "empty_table", **status_kw, **doc_kw)
                elif outcome.get("sale_component_only"):
                    # The page lists tax-deed SALES only and states nothing
                    # about the List of Lands: never EMPTY (no statement),
                    # never a parse failure (nothing to parse).
                    print("    0 rows - the page carries tax-deed sale entries only and no List of Lands "
                          "statement - INCOMPLETE (unconfirmed empty)", flush=True)
                    recorder.incomplete(county, "UNCONFIRMED_EMPTY",
                                        "page publishes tax-deed sale entries only; no Lands Available entries and no empty-list statement",
                                        **status_kw, **doc_kw)
                else:
                    print("    0 rows, no recognised table and no empty marker - INCOMPLETE (unconfirmed empty)", flush=True)
                    recorder.incomplete(county, "PARSE_NO_TABLE",
                                        "no table with a recognised header, no card rows and no empty-list marker",
                                        **status_kw, **doc_kw)
                # A partial read is never replayed from the cache as complete.
                cacheable = not outcome.get("unread") and not outcome.get("unrecognised_status")

            # Purchase path: only an enabled, verified rule turns a captured
            # link into purchase_url; the value-free evidence summary is what
            # a human verifies a rule against.
            links_by_row = [links_from_dicts(r.get("row_links")) for r in rows]
            for r, links in zip(rows, links_by_row):
                apply_rules(r, links, rules, state="FL", source_id="fl_laft_html", list_url=status_kw["source_url"], document_url=url)
            link_evidence_by_county[county] = link_evidence(links_by_row, list_url=status_kw["source_url"], document_url=url)
            all_rows.extend(rows)
            # Only cache rows we actually believe in - caching a zero-row
            # parse would let one bad parse suppress a county until the page
            # changes (same discipline as harvest_laft_pdfs.py).
            if rows and cacheable:
                validators["rows"] = rows
                validators["list_as_of"] = doc_kw.get("list_as_of")
                new_cache[url] = validators
        except Exception as exc:  # noqa: BLE001 - one bad county must not kill the whole run
            category, _detail = describe_exception(exc)
            print(f"    ERROR ({category}): {exc}", flush=True)
            recorder.failed(county, exc, **status_kw)
            # Keep the previous good entry so a transient failure doesn't
            # also throw away a usable cache for the next run.
            if entry:
                new_cache[url] = entry

    save_cache("laft_html", new_cache)
    recorder.write()
    print(recorder.summary_line(), flush=True)
    record_cache_stats("laft_html", reused, len(sources))
    if reused:
        print(f"\n{reused} of {len(sources)} sources were unchanged - parse skipped for those.", flush=True)

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(all_rows, f, indent=2)
    with open(OUT_DIR / "harvest_laft_sold_html.json", "w", encoding="utf-8") as f:
        json.dump(sold_rows, f, indent=2)
    write_evidence(link_evidence_by_county)
    linked = sum(1 for r in all_rows if r.get("purchase_url"))
    print(f"purchase paths: {linked} row(s) carry a rule-verified link ({len([r for r in rules if r.enabled])} enabled rule(s)); "
          f"link evidence for {len(link_evidence_by_county)} county(ies) written to out/public/laft-link-evidence.json", flush=True)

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
