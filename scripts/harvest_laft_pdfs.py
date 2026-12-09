#!/usr/bin/env python3
"""
Harvest "Lands Available for Taxes" (LAFT) PDFs.

LAFT is Florida's fixed-price leftover-inventory program: a property that got
zero bids at a county's tax deed auction goes on this list, purchasable
directly from the Clerk at a set price for a statutory period. It is NOT the
same product as tax certificates (a separate lien-investment program, already
covered by harvest_lienhub_certificates.ps1) - do not merge the two.

As of 2026-08, none of the 67 counties had ANY automated LAFT coverage - a
67-county research pass (see LAFT_coverage_audit.xlsx delivered separately)
found the list is published as a real, scrapable HTML table in ~20 counties,
behind a search portal in ~27, and as a PDF in a handful. This script covers
the PDF ones specifically - the confirmed-URL list lives in
../data/laft_pdf_sources.csv, one row per county, so adding a county is a CSV
edit, not a code change. Every row was individually confirmed live (fetched
and read, not just found in a search result) before being added - see the
CSV's Notes column for what was confirmed and when. Sumter was checked and
found to publish its list as plain HTML on the clerk site rather than a PDF -
deliberately excluded here, would need a separate HTML scraper.

Deliberately conservative about what's actually confirmed: a county that
*might* publish LAFT as a PDF (e.g. a dead/stale link, or a page seen only in
search results but never actually fetched and read) does NOT belong in the
CSV. Every row here was fetched and its real column layout read before being
added - see the Notes column in the CSV for what was confirmed and when.

Every county's PDF has a different column layout (confirmed different even
across the 3 in this first batch), so this uses a tolerant header-name
normalizer rather than assuming one fixed schema - see HEADER_MAP below.
"Amount to Purchase" / opening bid is often just not published at all (e.g.
Marion) - never fabricate one; leave it null rather than guess.

Output: harvest_laft.json / harvest_laft.csv (source='laft', kept separate
from harvest_all.json/harvest_certificates.json - synced by
sync-laft-to-supabase.ps1, not the other two sync scripts).
"""
from __future__ import annotations

import csv
from collections import Counter
import io
import json
import re
import sys
from pathlib import Path

import pdfplumber
import requests

from harvest_cache import PARSER_VERSION, conditional_get, load_cache, record_cache_stats, save_cache
import laft_status as _LS  # noqa: E402 - permission gate
from laft_status import (StatusRecorder, amount_kind_for_header, describe_exception, extract_list_as_of,
                         plausible_identifier, record_identifiers_plausible, record_rejection_reason, unread_property)

HERE = Path(__file__).resolve().parent
sys.path.insert(1, str(HERE.parent))  # harvesters.* (repo root)
from harvesters.money import figure  # noqa: E402

SOURCES_CSV = HERE / "../data/laft_pdf_sources.csv"
OUT_DIR = HERE / "../out"
OUT_JSON = OUT_DIR / "harvest_laft.json"
OUT_CSV = OUT_DIR / "harvest_laft.csv"

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

# Column-header aliases -> normalized field name. Matched case-insensitively
# after stripping whitespace/punctuation. Add new aliases here as new
# counties' PDFs get confirmed and added to the CSV - do NOT special-case a
# county by name in the parsing logic itself.
HEADER_MAP = {
    "case number": "case_no", "case #": "case_no", "case no": "case_no",
    "sale #": "case_no", "sale number": "case_no",
    "file no.": "case_no", "file no": "case_no", "file number": "case_no",
    # "Tax Deed #" (Pasco) and bare "certificate" / "certificate:" (Glades,
    # F.S. 197.502(7) statutory template - the colon is already stripped by
    # normalize_header before this dict is consulted).
    "tax deed #": "case_no", "tax deed number": "case_no",
    "certificate #": "certificate_no", "certificate number": "certificate_no",
    "cert. no": "certificate_no", "cert no": "certificate_no", "cert. no.": "certificate_no",
    "certificate": "certificate_no", "tax certificate #": "certificate_no",
    "parcel id": "parcel", "parcel #": "parcel", "parcel number": "parcel",
    "parcel identification number": "parcel",
    # Added 2026-09-07 after confirming on Volusia's LAFT PDF (see
    # laft_pdf_sources.csv): pdfplumber's text-based table strategy can
    # cluster this column's "Short Parcel ID Number" header into a cell
    # that never includes "ID NUMBER", so the exact-string aliases above
    # never fire and the whole table - real, currently-purchasable
    # properties included - was being silently discarded as unrecognized.
    "short parcel": "parcel", "short parcel id": "parcel",
    "short parcel id number": "parcel",
    "owner": "owner_name", "owners": "owner_name", "owner(s)": "owner_name",
    "name in which assessed": "owner_name",
    "auction date": "sale_date", "sale date": "sale_date",
    "original sale date": "sale_date", "tax deed sale date": "sale_date",
    "date of tax deed sale": "sale_date",
    "escheatment date": "escheatment_date", "expiration date": "escheatment_date",
    "amount to purchase": "bid", "opening bid": "bid", "minimum bid": "bid",
    "original opening bid": "bid", "purchase price": "bid", "price": "bid",
    "initial bid": "bid",
    "assessed value": "assessed", "property address": "address", "address": "address",
    "taxes address": "address",
    "legal description": "legal_desc", "description": "legal_desc",
    "description of property": "legal_desc",
    # If this column has a value, the property has already been sold and is
    # no longer available - confirmed on Hendry's PDF ("SOLD TO"). Rows with
    # a non-blank sold_to are filtered out in _rows_from_table below rather
    # than surfaced as a currently-purchasable property.
    "sold to": "sold_to", "sold": "sold_to", "purchaser": "sold_to",
}

# Phrases seen in an otherwise-empty PDF that mean "no properties right now"
# rather than "the parser failed to find a table" - must not be treated as an
# error, and must not produce a fake row.
EMPTY_MARKERS = (
    "no available lands", "no properties at this time", "no properties available",
    "no parcels available", "there are no properties", "nothing available",
)


def normalize_header_key(h: str) -> str:
    """The normalised header text HEADER_MAP is keyed by (also what
    laft_status.amount_kind_for_header() reads the amount kind from)."""
    key = re.sub(r"[^a-z0-9()#. ]", "", (h or "").strip().lower())
    return re.sub(r"\s+", " ", key).strip()


def normalize_header(h: str) -> str | None:
    if not h:
        return None
    return HEADER_MAP.get(normalize_header_key(h))


# Municode-hosted PDFs (Hendry, Glades) live behind a per-document download
# id that changes when the clerk uploads a new version - the registered
# Hendry URL returned HTTP 404 on 2026-09-29. The clerk's own Municode node
# page (the CSV's SourcePage) embeds the CURRENT download link, so on a 404
# the harvester reads that page and follows the first munidocDownload link
# it finds. Best effort, and honestly limited: the node page is largely
# JavaScript-rendered, so the link may not be present in the static HTML;
# when it is not, the county is recorded FAILED / TRANSPORT_HTTP_404 with
# the reason, never as an empty list. Not verified against the live site
# from this sandbox (egress blocked) - see docs/otc-inventory-model.md.
MUNICODE_HOST = "mcclibraryfunctions.azurewebsites.us"
_MUNIDOC_LINK_RE = re.compile(r"https?://mcclibraryfunctions\.azurewebsites\.us/api/munidocDownload/\d+/[0-9a-f]+/pdf", re.I)
_MUNIDOC_RELATIVE_RE = re.compile(r"/api/munidocDownload/\d+/[0-9a-f]+/pdf", re.I)


# A county page that links its own Lands Available PDF directly (Pasco: the
# Clerk's "Lists of Lands" reports page re-dates the file name every
# publication - "...20260706.pdf" went 404 when "...20261014.pdf" replaced it,
# 2026-10-25). On a 404 the harvester follows the page's own PDF link whose
# file name or link text says Lands Available - never a guessed URL, never a
# link on another host than the page or the registered document.
_ANCHOR_RE = re.compile(r"<a\b[^>]*?href\s*=\s*[\"']([^\"']+)[\"'][^>]*>(.*?)</a>", re.I | re.S)
_LANDS_AVAILABLE_RE = re.compile(r"lands?[\s_%20-]*available", re.I)


def discover_successor_pdf(source_page_html: str, current_url: str, page_url: str | None = None) -> str | None:
    """The current list's link on the clerk's source page that is NOT the
    (dead) URL we already tried, or None: a Municode munidocDownload link
    first, else (when `page_url` is given) a .pdf link on the page whose file
    name or link text says Lands Available, resolved against the page and
    kept only on the page's or the registered document's own host."""
    found = discover_successor_pdfs(source_page_html, current_url, page_url=page_url)
    return found[0] if found else None


def discover_successor_pdfs(source_page_html: str, current_url: str, page_url: str | None = None) -> list[str]:
    """Every candidate discover_successor_pdf() would consider, in its order,
    without duplicates or the dead URL. Municode links whose own anchor text
    says Lands Available come first (a node page can list several
    documents)."""
    if not source_page_html:
        return []
    from urllib.parse import unquote, urljoin, urlparse  # noqa: PLC0415
    labelled = []
    for href, text in _ANCHOR_RE.findall(source_page_html):
        label = re.sub(r"<[^>]+>", " ", text)
        if _LANDS_AVAILABLE_RE.search(label) or re.search(r"\blola\b", label, re.I):
            m = _MUNIDOC_LINK_RE.search(href) or _MUNIDOC_RELATIVE_RE.search(href)
            if m:
                labelled.append(m.group(0) if m.group(0).startswith("http") else f"https://{MUNICODE_HOST}{m.group(0)}")
    candidates = labelled + list(_MUNIDOC_LINK_RE.findall(source_page_html))
    candidates += [f"https://{MUNICODE_HOST}{m}" for m in _MUNIDOC_RELATIVE_RE.findall(source_page_html)]
    if page_url:
        hosts = {urlparse(page_url).hostname, urlparse(current_url).hostname}
        for href, text in _ANCHOR_RE.findall(source_page_html):
            href = href.replace("&amp;", "&").strip()
            label = unquote(href) + " " + re.sub(r"<[^>]+>", " ", text)
            if ".pdf" not in href.lower() or not _LANDS_AVAILABLE_RE.search(label):
                continue
            absolute = urljoin(page_url, href)
            if absolute.startswith("http://"):
                absolute = "https://" + absolute[len("http://"):]
            if urlparse(absolute).hostname in hosts:
                candidates.append(absolute)
    out: list[str] = []
    for cand in candidates:
        if cand.rstrip("/") != current_url.rstrip("/") and cand not in out:
            out.append(cand)
    return out


def municode_lands_available_nodes(html_text: str, page_url: str) -> list[str]:
    """Links in the same Municode library (same host and the page's own
    library path) whose link text says Lands Available - a child node of the
    source page. Never another host or another library."""
    from urllib.parse import urljoin, urlparse  # noqa: PLC0415
    base = urlparse(page_url or "")
    lib = "/".join(base.path.split("/")[:3]).lower()  # "/FL/<library>"
    out: list[str] = []
    for href, text in _ANCHOR_RE.findall(html_text or ""):
        label = re.sub(r"<[^>]+>", " ", text)
        if not (_LANDS_AVAILABLE_RE.search(label) or re.search(r"\blola\b", label, re.I)):
            continue
        absolute = urljoin(page_url, href.replace("&amp;", "&").strip())
        u = urlparse(absolute)
        if (u.scheme != "https" or u.hostname != base.hostname or not u.path.lower().startswith(lib)
                or "nodeid=" not in u.query.lower()):
            continue
        if absolute.split("#")[0] != (page_url or "").split("#")[0] and absolute not in out:
            out.append(absolute)
    return out


def urlparse_host(url: str | None) -> str | None:
    from urllib.parse import urlparse  # noqa: PLC0415
    return urlparse(url or "").hostname


_INDEX_TEXT_RE = re.compile(r"lists?\s+of\s+lands|lands?\s+available", re.I)


def _site(host: str | None) -> str:
    parts = (host or "").lower().split(".")
    return ".".join(parts[-2:])


def discover_list_index_pages(source_page_html: str, page_url: str, current_url: str) -> list[str]:
    """Non-PDF links on the source page whose link TEXT names the lists of
    lands (e.g. "Lists of Lands"), on the same site (registrable domain) as
    the source page or the registered document: the county's own index of
    its published lists. Upgraded to https; never another site."""
    if not source_page_html or not page_url:
        return []
    from urllib.parse import urljoin, urlparse  # noqa: PLC0415
    sites = {_site(urlparse(page_url).hostname), _site(urlparse(current_url).hostname)}
    out: list[str] = []
    for href, text in _ANCHOR_RE.findall(source_page_html):
        href = href.replace("&amp;", "&").strip()
        label = re.sub(r"<[^>]+>", " ", text)
        if ".pdf" in href.lower() or not _INDEX_TEXT_RE.search(label):
            continue
        absolute = urljoin(page_url, href)
        if absolute.startswith("http://"):
            absolute = "https://" + absolute[len("http://"):]
        if not absolute.startswith("https://") or _site(urlparse(absolute).hostname) not in sites:
            continue
        if absolute.split("#")[0].rstrip("/") == page_url.split("#")[0].rstrip("/") or absolute in out:
            continue
        out.append(absolute)
    return out


def source_class_for_url(url: str) -> str:
    """Government-hosted document -> GOVERNMENT_DIRECT; a clerk document
    published through a third-party document platform (Municode) ->
    GOVERNMENT_PLATFORM. The clerk is the source of record either way."""
    return "GOVERNMENT_PLATFORM" if MUNICODE_HOST in (url or "") else "GOVERNMENT_DIRECT"


def normalize_parcel(p: str) -> str:
    """Light, non-destructive cleanup of a parcel/folio number as extracted
    from PDF cell text: trims stray whitespace PDF extraction leaves around
    tokens and collapses internal whitespace, then uppercases. Never touches
    digits, dashes, or leading zeros - those are part of the county's real
    parcel format and altering them would make the displayed number wrong."""
    return re.sub(r"\s+", "", p.strip()).upper()


def canonical_key(value: str) -> str:
    """Strip every non-alphanumeric character and uppercase, producing a
    format-independent matching key. Two parcel numbers that print
    differently only because of dash/space placement (e.g.
    "10-27-25-C1-00001.0100" vs "102725C100001.0100") collapse to the same
    key here."""
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def finalize_record(record: dict) -> dict:
    """Applied to every extracted row right before it's kept. Normalizes the
    displayed parcel value and - when the source PDF doesn't publish a real
    case/file number - derives a stable, format-independent case_no from the
    parcel so sync-laft-to-supabase.ps1's on_conflict(source,county,case_no)
    upsert always recognizes the same physical property across harvest runs,
    even if the PDF's parcel formatting drifts slightly between runs (this
    is what was causing Hendry's duplicate-card bug: two harvests of the
    same property extracted its parcel with different punctuation, so each
    run's case_no fallback - previously just the raw parcel string - never
    matched the other run's row, and both stuck around as separate rows)."""
    if record.get("parcel"):
        record["parcel"] = normalize_parcel(record["parcel"])
    if not record.get("case_no") and record.get("parcel"):
        record["case_no"] = canonical_key(record["parcel"])
    return record


# Counties whose clerk publishes an empty list as the table header alone, with
# no "no properties" wording (Hendry's 09-28-2026 list, read 2026-10-28: title,
# the statutory paragraph, the column header row, nothing after it). For these
# counties ONLY, that exact shape is an explicit empty table (laft_status
# "empty_table"), so the county counts as read and absent rows close. Any digit
# after the header row - a parcel, a bid, a date - means the parser missed
# rows, and the read stays INCOMPLETE.
HEADER_ONLY_EMPTY_COUNTIES = frozenset({"Hendry"})
_HEADER_LINE_RE = re.compile(r"parcel identification number.*minimum bid", re.I)


def header_only_list(text: str) -> bool:
    lines = [l.strip() for l in (text or "").splitlines() if l.strip()]
    idx = next((i for i, l in enumerate(lines) if _HEADER_LINE_RE.search(l)), None)
    if idx is None or "list of lands available" not in (text or "").lower():
        return False
    return not any(re.search(r"\d", l) for l in lines[idx + 1:])


def looks_empty(text: str) -> bool:
    # Collapse all whitespace (including the mid-phrase line breaks PDF text
    # extraction leaves behind, e.g. DeSoto's placeholder wraps as "NO
    # PROPERTIES\nAT THIS TIME") so EMPTY_MARKERS matches regardless of how
    # the source PDF wrapped the line.
    low = re.sub(r"\s+", " ", text.lower())
    return any(marker in low for marker in EMPTY_MARKERS)


def _find_header_row(table: list) -> tuple[int, list] | None:
    """Return (row_index, field_names) for whichever row looks most like a
    real header, or None if no row is a plausible match.

    Can't just assume row 0 - confirmed on Hendry, whose PDF renders the
    title, the multi-line disclaimer paragraph, AND the actual data all
    inside one pdfplumber-detected table (one bordered box with internal
    divider lines), so the real "File No. / Cert. No / ..." header sits
    several rows down, with the title text ("LIST OF LANDS AVAILABLE FOR
    TAXES") misidentified as row 0 instead. Score every row by how many
    cells normalize to a known field and take the best one, requiring at
    least 2 matches so a stray coincidental match (e.g. a "Description"
    sentence in the preamble) can't be mistaken for a real header.
    """
    best_idx, best_fields, best_score = None, None, 1
    for idx, row in enumerate(table):
        fields = [normalize_header(c) for c in row]
        score = sum(1 for f in fields if f)
        if score > best_score:
            best_idx, best_fields, best_score = idx, fields, score
    if best_idx is None:
        return None
    return best_idx, best_fields


# Rows the county's own list marks sold ('Sold To' / 'Purchaser' column
# with a value - Hendry keeps them on the list). They are never inventory,
# but they ARE a source-published result: their IDENTITY (county + case /
# parcel, never the purchaser) is written to out/harvest_laft_sold_pdfs.json
# for scripts/inventory_status_writer.py. Reset per run in main().
SOLD_ROWS: list[dict] = []
OUT_SOLD_JSON = OUT_DIR / "harvest_laft_sold_pdfs.json"


def record_sold_identity(record: dict) -> None:
    ident = finalize_record({k: record.get(k) for k in ("county", "case_no", "parcel") if record.get(k)})
    if ident.get("county") and (ident.get("case_no") or ident.get("parcel")) and record_identifiers_plausible(ident):
        SOLD_ROWS.append({"county": ident["county"], "case_no": ident.get("case_no"), "parcel": ident.get("parcel"), "source": "laft"})


# A property printed as a line of text, for a page whose rows were not read: a
# dollar amount beside a parcel-length number that is not a telephone number.
_PHONE_RE = re.compile(r"\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}")


def property_lines(text: str) -> int:
    """How many lines of a page read as a property (counts only)."""
    n = 0
    for line in (text or "").splitlines():
        rest = _PHONE_RE.sub(" ", line)
        if re.search(r"\$\s?\d[\d,]*\.\d{2}", rest) and any(
                len(re.findall(r"\d", tok)) >= 6 and plausible_identifier(tok)
                for tok in rest.split() if not re.search(r"[$/]", tok) and not re.fullmatch(r"[\d,]+\.\d{2}", tok)):
            n += 1
    return n


def _fits_columns(record: dict) -> bool:
    """A row read under the header of an earlier page: its price is a figure
    and its date a date, else the columns have moved."""
    return ((record.get("bid") is None or figure(record["bid"]) is not None)
            and (record.get("sale_date") is None or re.fullmatch(r"\d{1,4}[/-]\d{1,2}[/-]\d{2,4}", record["sale_date"]) is not None))


def _rows_from_table(table: list, county: str, source_url: str, rejected: list | None = None,
                     carry: dict | None = None) -> list[dict]:
    """`rejected` (optional list) collects the count of rows dropped by the
    identifier plausibility gate (laft_status.record_identifiers_plausible)
    so extract_rows_with_outcome() can report them; the values themselves
    are never logged. `carry` (optional dict) keeps the list's header from
    page to page: a later page often prints its rows without one."""
    rows: list[dict] = []
    if not table or (len(table) < 2 and not carry):
        return rows
    found_header = _find_header_row(table)
    carried = False
    if found_header:
        header_idx, field_names = found_header
        header_keys = [normalize_header_key(str(c)) if c else "" for c in table[header_idx]]
        body = table[header_idx + 1:]
        if carry is not None and any(f in ("case_no", "parcel") for f in field_names):
            carry.update(field_names=field_names, header_keys=header_keys, numbered=False)
    elif carry and len(table[0]) == len(carry["field_names"]):
        field_names, header_keys, body, carried = carry["field_names"], carry["header_keys"], table, True
    else:
        return rows  # not a recognizable data table - e.g. a stray formatting grid
    # Where the list numbers its properties, a line with an empty case cell is
    # the rest of the property above it (Pasco prints the legal description
    # under each row, and its pieces land in the parcel and bid columns: 17
    # of them were listed as properties until 2026-12-08). Never a
    # property; counted with the other rejected rows.
    case_col = field_names.index("case_no") if "case_no" in field_names else None

    def case_cell(raw) -> str:
        return str(raw[case_col] or "").strip() if case_col is not None and case_col < len(raw) else ""

    numbered = any(re.search(r"\d", case_cell(raw)) for raw in body)
    if carried:
        numbered = numbered or carry["numbered"]
    elif carry:
        carry["numbered"] = numbered
    parcel_col = field_names.index("parcel") if "parcel" in field_names else None

    def cut_parcel(i: int) -> bool:
        """The parcel goes on in the line above or below: this is a piece."""
        def cell(j: int) -> str:
            return str(body[j][parcel_col] or "").strip() if 0 <= j < len(body) and parcel_col < len(body[j]) else ""
        return parcel_col is not None and (cell(i).endswith("-") or (
            not (numbered and case_cell(body[i - 1] if i else [])) and cell(i - 1).endswith("-")))

    for i_raw, raw in enumerate(body):
        # Defense in depth: a "no properties" notice can render as a
        # 1-column/1-row table rather than page-level text (this is what
        # actually happened for DeSoto - looks_empty() missed it because of
        # a mid-phrase line break, and every cell in the row was the same
        # placeholder sentence). Skip a row outright if every non-empty cell
        # is itself an empty marker - it is never real property data.
        cell_texts = [str(c).strip() for c in raw if c and str(c).strip()]
        if cell_texts and all(looks_empty(c) for c in cell_texts):
            continue

        record: dict = {"county": county, "source": "laft", "url_auction": source_url}
        for i, field in enumerate(field_names):
            if not field or i >= len(raw) or raw[i] is None:
                continue
            val = str(raw[i]).strip()
            if field == "parcel":
                val = re.sub(r"-\s*\n\s*", "-", val)     # a parcel wrapped at its own hyphen
            if val:
                record[field] = val
                if field == "bid":
                    # What the county's own column label says this amount
                    # IS - carried through to purchase_amount_kind.
                    record["bid_kind"] = amount_kind_for_header(header_keys[i] if i < len(header_keys) else None)
        # A "SOLD TO" (or similar) column with a value means this property
        # has already been purchased and is no longer available - confirmed
        # on Hendry's PDF, which keeps sold rows on the same list rather
        # than removing them. Never surface those as a currently-available
        # property.
        if record.get("sold_to"):
            record_sold_identity(record)
            continue
        # A row needs at least a case/parcel identifier to be worth keeping -
        # matches the same "skip if no case/address" discipline
        # sync-harvest-to-supabase.ps1 already applies to the auction ledger.
        if record.get("case_no") or record.get("parcel"):
            # Identifier plausibility gate: a wrapped column heading or a
            # paragraph that landed in the parcel/case cell is not a
            # property (Volusia "IDNUMBER", Pasco's whole-page run - see
            # laft_status.plausible_identifier). Dropped whole, counted.
            if (numbered and not case_cell(raw)) or not record_identifiers_plausible(record):
                _reject(rejected, record, unread=unread_property(record))
                continue
            if cut_parcel(i_raw) or (carried and not _fits_columns(record)):
                _reject(rejected, record, unread=True)
                continue
            rows.append(finalize_record(record))
    return rows


# Every HEADER_MAP key, longest-first so e.g. "sale date" matches before the
# more generic "sale #" would ever get a chance to swallow it. Used by
# extract_label_value_rows() below - the last-resort parser for counties
# that publish LAFT as plain "Label: value" text rather than any kind of
# grid pdfplumber can detect as a table (confirmed on Marion: two properties,
# each just "Sale #: ... Sale Date: ... Parcel #: ... Description: ...", no
# ruling lines and no whitespace-aligned columns either).
_LABEL_PATTERN = re.compile(
    r"(?i)(" + "|".join(re.escape(k) for k in sorted(HEADER_MAP, key=len, reverse=True)) + r")\s*:?\s+"
)


def extract_label_value_rows(full_text: str, county: str, source_url: str, rejected: list | None = None) -> list[dict]:
    matches = list(_LABEL_PATTERN.finditer(full_text))
    if not matches:
        return []
    # The field of the very first label seen is treated as the per-property
    # anchor: seeing it again means a new property block has started. This
    # works regardless of which field a given county happens to lead with.
    anchor_field = HEADER_MAP[matches[0].group(1).lower()]

    records: list[dict] = []
    current: dict | None = None
    for i, m in enumerate(matches):
        field = HEADER_MAP[m.group(1).lower()]
        value_end = matches[i + 1].start() if i + 1 < len(matches) else len(full_text)
        value = re.sub(r"\s+", " ", full_text[m.end():value_end]).strip(" .,;:-")
        if not value or looks_empty(value):
            continue
        if field == anchor_field or current is None:
            _keep_label_record(current, records, rejected)
            current = {"county": county, "source": "laft", "url_auction": source_url}
        current[field] = value
        if field == "bid":
            current["bid_kind"] = amount_kind_for_header(m.group(1).lower())
    _keep_label_record(current, records, rejected)
    return records


class RejectLog(list):
    """The identifier gate's rejections: one entry per dropped row (as
    before) plus `reasons`, a count per reason code (laft_status.
    record_rejection_reason) - never a value."""

    def __init__(self) -> None:
        super().__init__()
        self.reasons: Counter = Counter()
        self.unread = 0          # dropped rows that are properties (laft_status.unread_property)
        self.cases: set = set()  # their case numbers, so the second strategy does not bring a piece back


def _reject(rejected: list | None, record: dict, *, unread: bool = False) -> None:
    if rejected is None:
        return
    rejected.append(1)
    if isinstance(rejected, RejectLog):
        rejected.reasons[record_rejection_reason(record) or "unknown"] += 1
        rejected.unread += unread
        if unread and record.get("case_no"):
            rejected.cases.add(record["case_no"])


def _keep_label_record(current: dict | None, records: list[dict], rejected: list | None) -> None:
    if not current or not (current.get("case_no") or current.get("parcel")):
        return
    if current.get("sold_to"):
        record_sold_identity(current)
        return
    # Same identifier gate as _rows_from_table: a "Parcel ID" label whose
    # value ran on to the end of the page (Pasco, 2026-09) is not a parcel.
    if not record_identifiers_plausible(current):
        _reject(rejected, current)
        return
    records.append(finalize_record(current))


def extract_rows(pdf_bytes: bytes, county: str, source_url: str) -> list[dict]:
    return extract_rows_with_outcome(pdf_bytes, county, source_url)[0]


def extract_rows_with_outcome(pdf_bytes: bytes, county: str, source_url: str) -> tuple[list[dict], dict]:
    """(rows, outcome). `outcome` says what the parser actually SAW, so a
    zero-row result can be classified honestly instead of reported as an
    empty list:

        empty_marker  - the document itself says nothing is listed (EMPTY)
        table_seen    - pdfplumber found at least one table-like grid
        rows          - number of usable property rows extracted

    Zero rows with no empty marker (Brevard's procedural-text LOLA.pdf, or
    any layout neither table strategy nor the label scanner recognises) is
    an INCOMPLETE observation - the list may well be empty, but this parser
    did not confirm it."""
    outcome = {"empty_marker": False, "table_seen": False, "rows": 0, "rejected": 0, "list_as_of": None,
               # Properties in the document this parser did not read: never
               # a COMPLETE read, nothing may be closed from it.
               "unread": 0}
    rejected: list = RejectLog()
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        full_text = "\n".join(p.extract_text() or "" for p in pdf.pages)
        # The list's own as-of date, when the document states one (see
        # laft_status.extract_list_as_of); the filename fallback is applied
        # by main(), which knows the URL.
        outcome["list_as_of"] = extract_list_as_of(full_text)
        # The wording may be boilerplate above a filled list ("If there are no
        # properties listed below ..."), so the tables are read first.
        says_empty = looks_empty(full_text)

        rows: list[dict] = []
        text_strategy_settings = {
            "vertical_strategy": "text",
            "horizontal_strategy": "text",
            "snap_tolerance": 3,
            "join_tolerance": 3,
        }
        carried: dict[str, dict] = {"lines": {}, "text": {}}     # the two strategies cut columns differently
        unread_pages: list[int] = []
        for page in pdf.pages:
            sold_before = len(SOLD_ROWS)
            by_lines = RejectLog()
            line_rows: list[dict] = []
            by_text = RejectLog()
            text_rows: list[dict] = []
            page_tables = page.extract_tables()
            # Always also try the text-alignment strategy, even when the
            # default (line-based) detector found something - a table can be
            # "found" with the wrong column boundaries (e.g. a merged
            # header/data cell) and silently yield zero valid rows, which
            # looks identical to "no table at all" unless both strategies
            # get a chance. Where the line-based detector read a case or a
            # parcel, its row stands: the text strategy cuts a wrapped parcel
            # into pieces, and a piece was the parcel of a real case.
            if not page_tables:
                page_tables = page.extract_tables(table_settings=text_strategy_settings)
                strategy_used = ["text"] * len(page_tables)
            else:
                strategy_used = ["lines"] * len(page_tables)
                extra = page.extract_tables(table_settings=text_strategy_settings)
                page_tables = page_tables + extra
                strategy_used = strategy_used + ["text"] * len(extra)

            for table, strat in zip(page_tables, strategy_used):
                if table:
                    outcome["table_seen"] = True
                log = by_lines if strat == "lines" else by_text
                found = _rows_from_table(table, county, source_url, log, carried[strat])
                if not found and table:
                    # Diagnostic only, never fatal - lets a CI run reveal
                    # exactly why a real, non-empty PDF still produced 0
                    # rows (e.g. Hendry: visually a real bordered table, but
                    # worth confirming pdfplumber sees the same header row)
                    # instead of guessing blind from outside the sandbox.
                    header_preview = table[0][:8] if table else []
                    print(f"      [debug] {strat} strategy found a "
                          f"{len(table)}-row table but 0 usable rows - "
                          f"header: {header_preview}", flush=True)
                (line_rows if strat == "lines" else text_rows).extend(found)
            cases = {r.get("case_no") for r in line_rows} | by_lines.cases
            parcels = {r.get("parcel") for r in line_rows if r.get("parcel")}
            page_rows = line_rows + [r for r in text_rows if r.get("case_no") not in cases
                                     and (not r.get("parcel") or r["parcel"] not in parcels)]
            rows.extend(page_rows)
            rejected.extend(by_lines + by_text)
            rejected.reasons.update(by_lines.reasons + by_text.reasons)
            # The pieces the text strategy drops beside a read table are not
            # properties; on its own, what it drops counts.
            rejected.unread += by_lines.unread or (0 if line_rows else by_text.unread)
            if not page_rows and len(SOLD_ROWS) == sold_before and not by_lines.unread and not by_text.unread:
                unread_pages.append(property_lines(page.extract_text() or ""))
        if rows:
            rejected.unread += sum(unread_pages)        # a page of the list that gave no row

        if not rows and says_empty and not rejected.unread and not sum(unread_pages):
            outcome["empty_marker"] = True
            return [], outcome
        if rows and says_empty:
            rejected.unread += 1                        # the document says both: never a complete read
        if not rows and not says_empty:
            # Neither table strategy found anything grid-like at all (e.g. a
            # "Sale #: ... Sale Date: ... Parcel #: ..." label block per
            # property, with no column alignment to detect as a table
            # either). Fall back to scanning the raw text for known field
            # labels.
            rows = extract_label_value_rows(full_text, county, source_url, rejected)
            if not rows:
                snippet = re.sub(r"\s+", " ", full_text).strip()[:300]
                print(f"      [debug] no table detected by either strategy "
                      f"and no labels matched - text starts: {snippet!r}",
                      flush=True)

        # Dedupe in case both strategies independently found the same row.
        seen = set()
        deduped = []
        for r in rows:
            key = (r.get("case_no"), r.get("parcel"))
            if key in seen:
                continue
            seen.add(key)
            deduped.append(r)
        rows = deduped
    outcome["rows"] = len(rows)
    outcome["rejected"] = len(rejected)
    outcome["unread"] = rejected.unread
    outcome["rejected_reasons"] = dict(sorted(rejected.reasons.items()))
    if not rows and not rejected and county in HEADER_ONLY_EMPTY_COUNTIES and header_only_list(full_text):
        outcome["empty_table"] = True
    return rows, outcome


# A dead registered link: 404 Not Found, or 410 Gone (Brevard's _cache path,
# 2026-10-26). Either way the source page may link the current document.
SUCCESSOR_ON_STATUS = (404, 410)

# A successor this harvester DISCOVERED (never the registered URL) is read as
# the county's list only when it says it is one - its file name, or the text
# of its first pages. A Municode node or an index page can link more than one
# document (tax-deed sale notices, procedures); reading the wrong one as the
# Lands Available list would close every row of the county.
_LAFT_DOCUMENT_TEXT_RE = re.compile(r"lands?\s+available|available\s+for\s+taxes|list\s+of\s+lands|\blola\b", re.I)


def successor_is_lands_available(url: str, content: bytes | None) -> bool:
    from urllib.parse import unquote  # noqa: PLC0415
    if _LANDS_AVAILABLE_RE.search(unquote(url or "")):
        return True
    if not content:
        return False
    try:
        with pdfplumber.open(io.BytesIO(content)) as pdf:
            text = "\n".join((p.extract_text() or "") for p in pdf.pages[:2])
    except Exception:  # noqa: BLE001 - not a readable PDF is "not shown to be the list"
        return False
    return bool(_LAFT_DOCUMENT_TEXT_RE.search(text))


# Municode munidocs node pages (Hendry) are a JavaScript application: the
# static HTML the runner fetched on 2026-10-26 carried no munidocDownload link,
# so the 404 on the registered document left Hendry FAILED every day and its
# row was never re-verified. The document link appears only once the page has
# rendered (the CSV note: "found by opening the Tax Deeds node and reading the
# iframe src"). The laft job already installs Playwright/Chromium (St. Lucie,
# Hillsborough), so the official page is rendered - the same page a visitor
# opens, no login, no other host - and the rendered DOM's iframe sources and
# anchors are offered to discover_successor_pdf(). Not verified live from the
# sandbox (library.municode.com answers 403 here); the content check above
# keeps a wrong document from ever being read as the list.
MUNICODE_LIBRARY_HOST = "library.municode.com"
MUNICODE_DOCUMENT_SELECTOR = "iframe[src*='munidoc'], embed[src*='munidoc'], a[href*='munidocDownload'], iframe[src$='.pdf']"


def render_page_links(url: str, timeout_ms: int = 45_000) -> str:
    """HTML made of the rendered page's iframe / embed / anchor targets with
    their visible text, for discover_successor_pdf(). Empty on any failure."""
    try:
        from playwright.sync_api import sync_playwright  # noqa: PLC0415
    except ImportError:
        return ""
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                page = browser.new_page(user_agent=UA)
                # Not "networkidle": the Municode application keeps polling, so
                # the page never goes idle and every daily render timed out
                # (laft job, 2026-10-27: 45 s TimeoutError, Hendry FAILED for a
                # month). Load the document, then wait for the thing we read -
                # a document frame or a munidocDownload link - and read what is
                # there either way.
                page.goto(url, timeout=timeout_ms, wait_until="domcontentloaded")
                try:
                    page.wait_for_selector(MUNICODE_DOCUMENT_SELECTOR, timeout=timeout_ms, state="attached")
                except Exception:  # noqa: BLE001 - read whatever rendered
                    pass
                found = page.evaluate(
                    """() => {
                        const out = [];
                        for (const el of document.querySelectorAll('iframe[src], embed[src], object[data]'))
                            out.push([el.src || el.data || '', el.title || 'Lands Available document frame']);
                        for (const a of document.querySelectorAll('a[href]'))
                            out.push([a.href, (a.innerText || a.textContent || '').trim()]);
                        return out;
                    }""")
                srcs = [f.url for f in page.frames if f.url and f.url != "about:blank"]
            finally:
                browser.close()
    except Exception as exc:  # noqa: BLE001 - a render failure leaves the 404 standing
        print(f"      rendering the source page failed ({type(exc).__name__})", flush=True)
        return ""
    import html as _html  # noqa: PLC0415
    parts = [f'<a href="{_html.escape(h, quote=True)}">{_html.escape(t or "")}</a>' for h, t in (found or []) if h]
    parts += [f'<iframe src="{_html.escape(s, quote=True)}"></iframe>' for s in srcs]
    return "\n".join(parts)


def rendered_outline(rendered_html: str, limit: int = 20) -> str:
    """A value-free outline of what render_page_links() saw - frame / link
    hosts and link texts with every digit masked - so a run that cannot find
    the current document says where to look (job logs are public)."""
    from urllib.parse import urlparse  # noqa: PLC0415
    frames = re.findall(r'<iframe src="([^"]*)"', rendered_html or "")
    links = _ANCHOR_RE.findall(rendered_html or "")
    hosts = sorted({urlparse(h).hostname or "?" for h in frames + [a for a, _ in links]})
    texts = []
    for _, t in links:
        t = re.sub(r"\d", "#", re.sub(r"<[^>]+>|\s+", " ", t)).strip()
        if t and t not in texts:
            texts.append(t[:60])
    return (f"{len(frames)} frame(s), {len(links)} link(s); hosts {hosts[:10]}; "
            f"link texts {texts[:limit]}")


def _fetch_with_successor(url: str, source_page: str | None, entry: dict | None, *, render=None):
    """conditional_get(), plus the successor-link discovery on a dead
    registered link (404 / 410 - see discover_successor_pdf). Returns
    (status, content, validators, url_used, discovered_from). `render`
    (tests) replaces render_page_links."""
    render = render or render_page_links
    try:
        status, content, validators = conditional_get(requests, url, entry, headers={"User-Agent": UA}, timeout=30)
        return status, content, validators, url, None
    except requests.exceptions.HTTPError as exc:
        code = getattr(getattr(exc, "response", None), "status_code", None)
        if code not in SUCCESSOR_ON_STATUS or not source_page:
            raise
        print(f"      registered PDF link returned {code} - looking for the current link on the clerk's source page", flush=True)
        page = requests.get(source_page, headers={"User-Agent": UA}, timeout=30)
        page.raise_for_status()
        page_url = getattr(page, "url", None) or source_page
        candidates = discover_successor_pdfs(page.text, url, page_url=page_url)
        if not candidates:
            # One hop, no further: the county's own index page that the source
            # page links as its "Lists of Lands" (Pasco: pascoclerk.com/202 ->
            # app.pascoclerk.com's reports page, which links the dated PDF).
            for index_url in discover_list_index_pages(page.text, page_url, url)[:2]:
                print(f"      following the source page's own list index: {index_url}", flush=True)
                index = requests.get(index_url, headers={"User-Agent": UA}, timeout=30)
                if index.status_code != 200:
                    continue
                candidates = discover_successor_pdfs(index.text, url, page_url=getattr(index, "url", None) or index_url)
                if candidates:
                    break
        if not candidates and _site(urlparse_host(page_url)) == _site(MUNICODE_LIBRARY_HOST):
            print("      the source page is a Municode application - rendering it to read the current document link", flush=True)
            rendered = render(page_url)
            candidates = discover_successor_pdfs(rendered, url, page_url=page_url)
            if not candidates:
                print(f"      rendered page: {rendered_outline(rendered)}", flush=True)
            if not candidates:
                # One hop inside the same Municode library: a child node whose
                # own link text says Lands Available.
                for node_url in municode_lands_available_nodes(rendered, page_url)[:1]:
                    print(f"      rendering the library's own Lands Available node: {node_url}", flush=True)
                    candidates = discover_successor_pdfs(render(node_url), url, page_url=node_url)
        if not candidates:
            raise
        mismatched = 0
        for successor in candidates[:4]:
            print(f"      trying discovered successor: {successor}", flush=True)
            status, content, validators = conditional_get(requests, successor, None, headers={"User-Agent": UA}, timeout=30)
            if successor_is_lands_available(successor, content):
                return status, content, validators, successor, source_page
            mismatched += 1
            print("      not the Lands Available list (neither its file name nor its text says so) - skipped", flush=True)
        raise _LS.CategorizedError(
            "PARSE_FORMAT_CHANGE",
            f"{mismatched} discovered document(s) did not say they are the Lands Available list - none read")


def main() -> int:
    # Source permission (2026-10-12): no recorded fetch/parse permission for
    # fl_laft_pdfs -> 0 requests, exit 3. data/source_permissions.csv.
    _denied = _LS.permission_gate("fl_laft_pdfs")
    if _denied:
        return _denied
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(SOURCES_CSV, newline="", encoding="utf-8") as f:
        sources = list(csv.DictReader(f))

    recorder = StatusRecorder("fl_laft_pdfs", source_class="GOVERNMENT_DIRECT", parser_version=str(PARSER_VERSION))

    # Change detection - see scripts/harvest_cache.py for the full rationale.
    # A county whose PDF is byte-identical to the one we already parsed costs
    # nothing beyond (at most) the download, instead of a full pdfplumber
    # parse. Any cache problem falls straight through to the original
    # fetch-and-parse path, so the worst case is simply the old behaviour.
    cache = load_cache("laft_pdf")
    new_cache: dict = {}
    reused = 0

    all_rows: list[dict] = []
    SOLD_ROWS.clear()
    for i, src in enumerate(sources, 1):
        county, url = src["County"], src["Url"]
        source_page = (src.get("SourcePage") or "").strip() or None
        print(f"[{i}/{len(sources)}] {county}", flush=True)
        entry = cache.get(url)
        status_kw = dict(source_url=source_page or url, document_url=url, source_class=source_class_for_url(url))
        # A county-specific record (e.g. Volusia's disclaimer step) decides for
        # that county; denied -> recorded FAILED / PERMISSION_DENIED, 0 requests.
        _cp = _LS.permission("fl_laft_pdfs", "fetch", county=county)
        if not _cp.allowed:
            recorder.failed(county, "PERMISSION_DENIED", f"{_cp.reason_code}: {_cp.reason}", **status_kw)
            print(f"    {county}: fetch not permitted [{_cp.reason_code}] - skipped, 0 requests", flush=True)
            continue
        try:
            status, content, validators, url_used, _discovered = _fetch_with_successor(url, source_page, entry)
            status_kw["document_url"] = url_used
            doc_kw = dict(document_sha256=validators.get("sha256"), document_etag=validators.get("etag"),
                          document_last_modified=validators.get("last_modified"))

            if status in ("not_modified", "unchanged") and entry and "rows" in entry:
                rows = entry["rows"]
                cacheable = True
                reused += 1
                why = "server says unchanged" if status == "not_modified" else "identical content"
                print(f"      unchanged ({why}) - reusing {len(rows)} cached rows, parse skipped", flush=True)
                doc_kw["list_as_of"] = entry.get("list_as_of") or extract_list_as_of(None, url_used)
                recorder.complete(county, len(rows), from_cache=True, **status_kw, **doc_kw)
            else:
                if content is None:
                    # 304 but we have no cached rows to reuse (cache was
                    # cleared, or this entry predates row caching). Refetch
                    # unconditionally rather than reporting zero rows.
                    resp = requests.get(url_used, headers={"User-Agent": UA}, timeout=30)
                    resp.raise_for_status()
                    content = resp.content
                rows, outcome = extract_rows_with_outcome(content, county, url_used)
                doc_kw["list_as_of"] = outcome.get("list_as_of") or extract_list_as_of(None, url_used)
                if outcome.get("rejected"):
                    why = ", ".join(f"{k} {v}" for k, v in (outcome.get("rejected_reasons") or {}).items())
                    print(f"      {outcome['rejected']} row(s) rejected by the identifier gate (not a parcel/case number)"
                          + (f": {why}" if why else ""), flush=True)
                # A partial read is never replayed from the cache as complete.
                cacheable = not outcome["unread"]
                if outcome["unread"]:
                    print(f"      {len(rows)} properties, {outcome['unread']} line(s) of the list not read - INCOMPLETE", flush=True)
                    recorder.incomplete(county, "PARSE_FORMAT_CHANGE", "properties of the list were not read",
                                        row_count=len(rows), **status_kw, **doc_kw)
                elif rows:
                    print(f"      {len(rows)} properties", flush=True)
                    recorder.complete(county, len(rows), **status_kw, **doc_kw)
                elif outcome["empty_marker"]:
                    print("      no properties currently listed (document says so)", flush=True)
                    recorder.empty(county, "empty_marker", **status_kw, **doc_kw)
                elif outcome.get("empty_table"):
                    print("      no properties currently listed (the list is its header row alone)", flush=True)
                    recorder.empty(county, "empty_table", **status_kw, **doc_kw)
                elif outcome.get("rejected"):
                    # Every candidate row failed the identifier gate: the
                    # parser found something but none of it was a property.
                    # A layout change, not an empty list - never close-out.
                    print("      0 usable rows - INCOMPLETE (every parsed row failed the identifier gate)", flush=True)
                    recorder.incomplete(county, "PARSE_FORMAT_CHANGE",
                                        "every parsed row failed the identifier plausibility gate",
                                        **status_kw, **doc_kw)
                else:
                    # Zero rows but the document never said it was empty:
                    # Brevard's procedural-only PDF, or a layout this parser
                    # does not recognise. Not an authoritative empty list.
                    print("      0 rows and no empty marker - INCOMPLETE (unconfirmed empty, parser saw "
                          f"{'a table' if outcome['table_seen'] else 'no table'})", flush=True)
                    recorder.incomplete(county, "PARSE_NO_TABLE" if not outcome["table_seen"] else "UNCONFIRMED_EMPTY",
                                        "no recognisable data table and no empty-list marker in the PDF",
                                        **status_kw, **doc_kw)

            all_rows.extend(rows)
            # Only cache rows we actually believe in. Caching a zero-row parse
            # would let one bad parse suppress a county until the PDF changed.
            if rows and cacheable:
                validators["rows"] = rows
                validators["list_as_of"] = doc_kw.get("list_as_of")
                new_cache[url_used] = validators
        except Exception as exc:  # noqa: BLE001 - one bad county must not kill the whole run
            category, detail = describe_exception(exc)
            print(f"      ERROR ({category}): {exc}", flush=True)
            recorder.failed(county, exc, **status_kw)
            # Keep the previous good entry so a transient failure doesn't also
            # throw away a usable cache for the next run.
            if entry:
                new_cache[url] = entry

    save_cache("laft_pdf", new_cache)
    recorder.write()
    print(recorder.summary_line(), flush=True)
    record_cache_stats("laft_pdf", reused, len(sources))
    if reused:
        print(f"\n{reused} of {len(sources)} sources were unchanged - parse skipped for those.", flush=True)

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(all_rows, f, indent=2)
    with open(OUT_SOLD_JSON, "w", encoding="utf-8") as f:
        json.dump(SOLD_ROWS, f, indent=2)
    if SOLD_ROWS:
        print(f"{len(SOLD_ROWS)} row(s) the lists themselves mark sold - identities written to {OUT_SOLD_JSON.name} (not inventory)")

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
