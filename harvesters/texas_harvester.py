"""Texas delinquent-tax-sale / struck-off-inventory harvester (ARCHITECTURAL DRAFT).

Status: DRAFT SKELETON, not a working scraper yet. This mirrors the shape of
scripts/harvest_laft_pdfs.py (the Florida LAFT-PDF harvester) - CSV-driven
per-county source list, tolerant HEADER_MAP column aliasing, "never
fabricate a field the source doesn't publish" discipline - but every
vendor-specific parsing function below is a stub. Each Florida harvester in
this project only became trustworthy after a real per-source verification
pass (confirm the URL is live, confirm what the DOM/PDF/API actually looks
like today, confirm which columns are actually populated vs. usually blank,
record all of that in a Notes column). None of that per-vendor pass has
happened yet for Texas - what follows is the confirmed *entry points* this
session's research turned up, not confirmed *scrapers*.

--- What was actually confirmed live this session (2026-09) ---

  1. taxsales.lgbs.com - Linebarger Goggan Blair & Sampson's tax sale
     portal. Confirmed reachable. NOT yet inspected for DOM structure,
     pagination, or per-county URL pattern - that's the first real work
     item before harvest_lgbs() is anything but a stub.

  2. pbfcm.com - Perdue Brandon Fielder Collins & Mott. Confirmed live
     (via search-engine indexing this session; the live site itself was
     unreachable from this sandbox - see the correction below), "struck-
     off tax resale property" PDFs at a predictable URL shape:
         pbfcm.com/docs/taxdocs/resales/<client-slug>taxresale.pdf
     e.g. nacogdochescountytaxresale.pdf, chamberscountytaxresale.pdf.
     This is structurally the closest analog to Florida's laft_pdf_sources
     pattern (per-client PDF, one row per property) - harvest_pbfcm() is
     the best candidate to reach "real" status first, following
     harvest_laft_pdfs.py's own CSV+PDF-table-extraction approach.

     CORRECTION, 2026-09-08 (this is the load-bearing reason the URL
     pattern above says "<client-slug>", not "<countyname>" as an earlier
     draft of this module assumed): PBFCM's resale PDFs are keyed by
     PBFCM's own taxing-unit CLIENT name, which is NOT always "the
     county." Confirmed slugs found this session include county names
     (nacogdochescountytaxresale.pdf, chamberscountytaxresale.pdf,
     matagordacountytaxresale.pdf) but also independent school districts
     and cities (huffmanisdtaxresale.pdf, willisisdtaxresale.pdf,
     channelviewisdtaxresale.pdf, fortbendisdtaxresale.pdf) - a single
     geographic county can have zero, one, or several separate PBFCM
     client lists (one per taxing unit that retained PBFCM), and there is
     no guarantee "<countyname>taxresale.pdf" exists just because the
     county exists.

     Concretely, for the two counties this session was asked to
     prioritize: NO "harriscountytaxresale.pdf" or "fortbendcountytaxresale.pdf"
     was found. Harris County's delinquent-tax collection is represented
     by Linebarger Goggan Blair & Sampson (LGBS), not PBFCM - confirmed
     via a Harris County Tax Office-linked brochure naming Linebarger
     directly - so Harris County struck-off inventory should be sourced
     from harvest_lgbs() or directly from the Harris County Tax Office
     (hctax.net), not harvest_pbfcm(). The one Fort Bend-area PBFCM
     document found is "fortbendisdtaxresale.pdf" - Fort Bend ISD (a
     school district within the county), not a Fort Bend County-wide
     list. Before building a per-county source CSV for this harvester,
     the real next step is enumerating PBFCM's actual client list (their
     taxresale.html page names a client picker, not fetchable from this
     sandbox this session - see below) rather than guessing county-name
     slugs.

     ALSO NOT yet confirmed: the actual column layout inside any of these
     PDFs, whether they're a real table (pdfplumber-extractable) or
     scanned/image-only - pbfcm.com returned a TLS-level connection error
     from both this project's web-fetch tooling and a live browser this
     session (independent of a specific page; the whole site was
     unreachable, which reads as a site-side/network issue rather than a
     bot block, but was not resolved), so no PDF content was actually
     opened and inspected this session despite the URLs above being
     confirmed to exist via search-engine indexing.

  3. liveauctions.govease.com - GovEase, a real online TX tax-deed auction
     vendor, per-county URL pattern:
         liveauctions.govease.com/tx/<countyslug>/<id>/browse
     e.g. liveauctions.govease.com/tx/txwichita/1429/browse.
     Confirmed reachable. NOT yet inspected for whether listing data is
     server-rendered (scrapeable) or loaded via an XHR/JSON API (which
     would be both easier and more robust to target directly - worth
     checking network requests before writing a DOM scraper).

--- Discovered but not yet scoped in Step 1 ---

  - MVBA (mvbalaw.com) - a third major TX delinquent-tax law firm running
    monthly tax sale listings. Found via research, not named in the
    original request. Not yet inspected at all.
  - County Tax Sale App / CTSA (countytaxsaleapp.org) - found via
    research. Not yet inspected at all.
  - hctax.net (Harris County Tax Office) - found this session while
    correcting the Harris-County-via-PBFCM assumption above. Harris
    County publishes its own tax sale FAQ/info directly
    (hctax.net/About/Announcements/Tax Sale FAQs.pdf) alongside using
    LGBS as its collection attorney - worth checking whether the county
    site itself publishes a struck-off/resale list independent of LGBS's
    portal, since a first-party county source is generally more current
    and lower-risk to scrape than a law-firm portal. Not yet inspected.

Neither of the two above is wired into SOURCES below yet - adding them is
future scoping work, flagged here so they aren't silently lost.

--- Output contract ---

UPDATED 2026-09-08, after 003_ledger_type_and_state_isolation.sql: this
session's multi-state query-isolation work split what used to be one
`source` field (both "which ledger" AND "which vendor") into two fields,
because Texas - unlike Florida - has more than one vendor feeding the SAME
ledger (e.g. both LGBS and PBFCM can feed Event Terminal/auction rows for
different counties). `TexasSaleRow.source` below is NOT the vendor tag
anymore - it is one of the three ledger values Florida already uses
('auction' | 'laft' | 'certificate'), so the DB's
sync_ledger_type_from_source trigger derives ledger_type for Texas rows
the exact same way it already does for Florida rows, with zero special-
casing. The vendor tag moved to the new `harvester_source` field.

Every harvest_*() function should normalize to the same row shape,
mirroring the core `properties` schema fields named in the original
request:
    account_number (named parcel_id in the original request - see the
    "harvest_lgbs() shipped" note below for why it was renamed),
    county, state ('TX'), auction_date, min_bid, cad_market_value,
    legal_description, address
plus:
  - `source`: which of the three ledgers this row belongs to, using
    Florida's own three values so the DB trigger derives ledger_type
    for free - 'auction' for a live-bid Sheriff/Constable sale (Event
    Terminal), 'laft' for struck-off/resale inventory (OTC Catalog),
    'certificate' for a redeemable deed already sold (Yield Desk). See
    the open semantic-mismatch note on the 'certificate' mapping in
    public/app.js's LEDGERS comment block and
    claude/fl-tx-region-switcher.md - reusing FL's lien-shaped ledger slot
    for TX's deed-shaped Yield Desk is a surface fit, not a clean one.
  - `harvester_source`: the actual vendor/provenance tag (e.g. 'tx_pbfcm',
    'tx_lgbs', 'tx_govease') so a row can still be traced back to which
    harvester produced it, independent of which ledger it landed in.

Never fabricate a field a source doesn't actually publish - leave it None
and let a later CAD-enrichment pass fill it in if possible, the same
discipline harvest_laft_pdfs.py already follows for Florida (e.g. "Amount
to Purchase" is often simply not published there - it's left null, not
guessed).

--- harvest_lgbs() shipped 2026-09-09 ---

Built after a live-verification pass confirmed the API's real field
semantics (see the function's own docstring for the details: pagination,
the `area=TX` parameter NOT actually being a strict state filter, and why
`status` rather than `sale_type` decides the ledger). Two design decisions
worth flagging here because they aren't obvious from the field names alone:

  - `TexasSaleRow.account_number` (LGBS's own CAD parcel/account number,
    e.g. HCAD's 13-digit account format) is what becomes the DB's `case_no`
    - NOT `cause_number`. This looks backwards next to Florida (where
    case_no is the legal case number), but a live sample this session
    showed two different properties (two different account numbers) sharing
    one `cause_nbr` - a single Texas tax suit routinely covers multiple
    parcels. Using cause_number as case_no would let the second parcel's
    upsert silently overwrite the first's row under this table's
    (state, source, county, case_no) unique constraint. account_number
    is always per-parcel, so it's the safe uniqueness key; cause_number
    goes into the DB's `parcel` column instead, as a secondary/display-only
    identifier (matches enrich_property_details_tx.py's _fetch_hcad()/
    _fetch_tad(), which already expect a CAD account number as input - so
    a future enrichment pass should read this table's `case_no` for TX
    rows, not `parcel`).
  - LGBS publishes real per-property lat/lon (`geometry.coordinates`) -
    `TexasSaleRow.latitude`/`longitude` carry that straight through, so
    LGBS-sourced rows can skip scripts/geocode_properties.py's Census
    Geocoder pass entirely (that script already only processes rows where
    latitude IS NULL, so this requires no change there - it will simply
    have nothing to do for these rows).

--- harvest_realauction() shipped 2026-09-14 ---

Texas's own instances of the same RealAuction/RealForeclose platform
Florida's harvest_all_counties.ps1 already scrapes -
`<county>.texas.sheriffsaleauctions.com` (most of the confirmed 24
counties) or `<county>.texas.realforeclose.com` (Montgomery, Travis - a
genuinely different hostname pattern, confirmed live, not just a branding
difference). See the function's own docstring for the full live-
verification writeup: the calendar's CALSELT/dayid markup and AITEM_-block
AJAX pagination are byte-for-byte identical to Florida's, but the
per-property field LABELS are Texas's own ("Cause Number" / "Account
Number" rather than FL's "Case #" / "Parcel ID"), and - exactly like
harvest_lgbs() - the legal Cause Number is not safely unique per parcel
(confirmed live: one cause number can cover several separately-numbered
sub-lots), so Account Number, not Cause Number, is what maps to this
table's uniqueness-bearing `case_no` (via TexasSaleRow.account_number).

data/tx_realauction_counties.csv's hostnames are a mix of individually
browser-confirmed (Smith, Dallas, El Paso, San Patricio, Montgomery,
Travis) and pattern-derived-but-unverified (the remaining 18, built from
the confirmed `<lowercased county name, spaces removed>.texas.
sheriffsaleauctions.com` convention) - see that CSV and the harvester's own
docstring before assuming every row in it has been individually checked.

Known open question, carried over unresolved from the original vendor
research (claude/texas-vendor-reconnaissance.md): Dallas, Ellis, Galveston,
Gregg, Hopkins, Llano, Nueces, Orange, El Paso and Victoria are harvested by
BOTH LGBS and RealAuction. Both vendors' account/parcel-number formats look
county-appraisal-district-native but have not been confirmed to actually
match digit-for-digit for the same physical property, so
sync-texas-to-supabase.py's (county, case_no) de-dup will NOT catch a
same-property row harvested by both vendors unless their account-number
strings happen to be identical - meaning these overlap counties may show
duplicate-but-differently-keyed cards in the app until this is
investigated and resolved. Not fixed here; flagging again so it isn't lost.

--- Production end-to-end verification, 2026-09-14 (run #128, workflow_dispatch) ---

First actual run of this harvester through the real `texas` GitHub Actions
job (not a local/synthetic test). Harvested successfully: tx_lgbs (411 rows,
9 counties) and tx_realauction (25 rows, 4/24 counties with matches) both
ran, combined into 436 total rows written to out/harvest_texas.json. Two
real bugs found and fixed as a direct result of this being a genuine
end-to-end run rather than a unit test:

  1. Sync failed 100% (0 of 436 rows reached Supabase) - `harvester_source`
     is sent in every row's payload but does not exist as a column on the
     live `public.properties` table, even though the migration that adds it
     (003_ledger_type_and_state_isolation.sql) has been committed since
     2026-09-08. Same "migration written, never run against production"
     failure CLAUDE.md already documents for schema-v4/schema-v7. Browser
     automation cannot type the ALTER TABLE itself into the Supabase SQL
     Editor (safety-tooling restriction), so scripts/sync-texas-to-supabase.py
     now omits harvester_source (SEND_HARVESTER_SOURCE = False) until a
     human runs that migration for real - see that script's own comment.
  2. Per-county logging silently said nothing for a county whose calendar
     DID have scheduled dates but whose AJAX pages yielded zero rows with a
     parseable Account Number - indistinguishable in the log from a county
     never visited at all. Hit 6/24 counties this run (Cameron, El Paso,
     Galveston, Gregg, Orange, Victoria), including El Paso, an
     individually browser-confirmed-good hostname - meaning this wasn't
     only a pattern-derived-guess problem. Fixed: harvest_realauction() now
     prints exactly one terminal line per county covering all three
     outcomes (no auction days / N kept / dates-found-but-0-kept), so this
     case is never silently identical to "not visited."

Confirmed working correctly by this run: errors on one county/page never
aborted the run (LGBS's page-6 timeout was caught, logged, and the harvest
continued with what it already had; each RealAuction per-county failure is
independently caught); Account Number (not Cause Number) is what
sync-texas-to-supabase.py maps to case_no (see that script - unchanged by
this pass); the (county, case_no) dedup and county/state/source values all
came out as designed. NOT yet confirmed by this run: whether the 6
dates-found-but-0-kept counties (especially El Paso) are a real parsing gap
or a genuinely-empty calendar - the fix above makes this visible in future
logs, but this run predates the fix, so it wasn't itself distinguishable at
the time. See claude/texas-vendor-reconnaissance.md for the full verification
writeup and the rerun's results.
"""

from __future__ import annotations

import csv
import os
import sys
from dataclasses import dataclass, fields
from pathlib import Path

HERE = Path(__file__).parent
SOURCES_CSV = HERE / "../data/tx_pbfcm_counties.csv"  # NOT YET CREATED - see note below

# Tolerant column-name aliasing for whatever header variants each PBFCM
# per-county PDF turns out to use once real PDFs are opened and compared -
# mirrors HEADER_MAP in harvest_laft_pdfs.py, which exists because
# Florida's per-county LAFT PDFs were NOT consistent about column naming
# even though they came from "the same" program. Populate this for real
# once at least 3-4 PBFCM county PDFs have actually been opened and diffed
# - guessing the aliases ahead of that would repeat the mistake this
# project explicitly avoided for Florida (never assume one source's column
# names transfer unchanged to the next).
HEADER_MAP: dict[str, str] = {
    # "raw pdf column text (lowercased)": "normalized field name"
    # TODO: populate from real PBFCM PDFs, e.g.:
    # "acct #": "parcel_id",
    # "adjudged value": "cad_market_value",
    # "minimum bid": "min_bid",
}


@dataclass
class TexasSaleRow:
    """Normalized output row - the contract every harvest_*() function fills.

    Field selection mirrors the properties columns named in the Step 1
    request plus the 002_add_texas_support.sql additions
    (redemption_expiration_date / max_statutory_return_usd are NOT computed
    here - those are an enrichment-time concern, see
    enrich_property_details_tx.py and tx_yield_calc.py; a harvester's job
    is to capture what the source actually publishes at listing time, not
    to derive anything).

    `source` / `harvester_source` split 2026-09-08 (see the module
    docstring's "Output contract" section) - `source` is the LEDGER
    ('auction' | 'laft' | 'certificate', Florida's own three values so
    003_ledger_type_and_state_isolation.sql's trigger derives ledger_type
    automatically), `harvester_source` is the VENDOR tag
    ('tx_pbfcm' | 'tx_lgbs' | 'tx_govease'). Each harvest_*() function
    should set both - e.g. harvest_pbfcm() emits
    source='laft', harvester_source='tx_pbfcm' for struck-off resale rows
    (PBFCM's resale PDFs are OTC Catalog / struck-off inventory listings,
    not live sale-date auctions - confirm this against real PDF content
    once pbfcm.com is reachable, don't assume every PBFCM row is 'laft'
    without checking, some client lists may turn out to be upcoming-sale
    notices instead of struck-off inventory).

    `account_number` / `cause_number` split, added with harvest_lgbs()
    2026-09-09 - see the module docstring's "harvest_lgbs() shipped" note
    for why `account_number` (the CAD parcel/account id), not
    `cause_number` (the legal tax-suit cause number), is what the sync
    script maps to the DB's uniqueness-bearing `case_no` column.
    """

    account_number: str | None  # CAD parcel/account number - maps to DB `case_no` (see module docstring)
    county: str | None
    state: str = "TX"
    auction_date: str | None = None  # ISO 'YYYY-MM-DD' once parsed; raw string is fine as a first pass
    min_bid: float | None = None
    cad_market_value: float | None = None
    legal_description: str | None = None
    address: str | None = None
    cause_number: str | None = None  # legal tax-suit cause/case number - maps to DB `parcel` (secondary id, see module docstring)
    latitude: float | None = None
    longitude: float | None = None
    source: str = ""  # 'auction' | 'laft' | 'certificate' - which FL-shaped ledger this row belongs to
    harvester_source: str = ""  # 'tx_pbfcm' | 'tx_lgbs' | 'tx_govease' - which vendor produced it
    # Phase 72 (auction-link provenance). `auction_url` is a URL the harvester
    # itself fetched or read from the source - never composed from a county
    # name or a provider homepage - and `auction_url_kind` says what it opens
    # ('property' | 'sale' | 'county' | 'info', see migration 013). Both stay
    # None when the source published nothing usable: sync-texas-to-supabase.py
    # then omits url_auction entirely, so the DB column stays null and the UI
    # says "Auction link not published" rather than showing a guess.
    #   harvest_realauction(): the county's sale-date PREVIEW page it already
    #     fetched (the same page Florida stores as url_auction), kind 'sale'.
    #   harvest_lgbs(): the record's own `property_loc` (the online sale site
    #     LGBS publishes for that record), kind 'county' - only when https,
    #     not a bare homepage and not a blocked vendor's host
    #     (_lgbs_published_links()). None otherwise; never composed.
    auction_url: str | None = None
    auction_url_kind: str | None = None
    # The county sale-list document the source publishes for the record
    # (LGBS `county_sale_list`), verbatim - maps to DB `document_url`. A
    # document, never a purchase link. None when not published (2026-10-25).
    sale_list_url: str | None = None
    # The vendor's own raw sale status, verbatim (LGBS: "Scheduled for
    # Auction" / "Scheduled for Online Auction" / "Available for Future Sale" /
    # "Struck off to Jurisdiction"). `source` above collapses those into a
    # ledger; this keeps the distinction the UI needs to avoid describing a
    # struck-off or not-yet-scheduled row as a scheduled auction. Maps to DB
    # `tx_sale_status`. None for RealAuction (its "Sale Type" field has been
    # observed blank; it is not a status vocabulary and is not stored here).
    sale_status: str | None = None


# ---------------------------------------------------------------------------
# Phase 12 (Production Provenance & Data Lineage Integration)
# ---------------------------------------------------------------------------
#
# FIELD_LINEAGE_MAP documents, as DATA (not as per-row Provenance objects -
# see build_row_provenance()'s own docstring for why field-level lineage is
# represented this way), the source-field -> TexasSaleRow-field mapping
# each real harvester actually performs. This is the answer to Phase 12
# Step 4/8's "field -> source -> source field -> transformation" question
# for the two real production sources - read directly from harvest_lgbs()/
# harvest_realauction()'s own row-construction code above, not invented.
# Keyed by harvester_source, matching SourceRecord.source_id.
#
# A value of None means the field is NOT populated by that source (e.g.
# RealAuction publishes no coordinates) - explicitly recorded as "not
# provided" rather than omitted, so a future reader can tell "this source
# doesn't have this field" apart from "nobody documented this yet".
FIELD_LINEAGE_MAP: dict[str, dict[str, str | None]] = {
    "tx_lgbs": {
        "account_number": "account_nbr",
        "county": "county (normalized via _lgbs_normalize_county())",
        "auction_date": "sale_date_only",
        "min_bid": "minimum_bid (parsed via _lgbs_to_float())",
        "cad_market_value": "value (parsed via _lgbs_to_float())",
        "legal_description": "sale_notes",
        "address": "composed from multiple raw fields via _lgbs_compose_address()",
        "cause_number": "cause_nbr",
        "latitude": "geometry.coordinates[1] (parsed via _lgbs_to_float())",
        "longitude": "geometry.coordinates[0] (parsed via _lgbs_to_float())",
        "source": "status (mapped via LGBS_STATUS_TO_LEDGER)",
        "auction_url": "property_loc (verbatim; https, not a bare homepage, not a blocked vendor host - "
                       "_lgbs_published_links(), 2026-10-25); never composed",
        "auction_url_kind": "constant 'county' when property_loc is kept - the record's online sale site, not a "
                            "per-property page",
        "sale_status": "status (verbatim, unmapped - Phase 72)",
        "sale_list_url": "county_sale_list (verbatim, https only - the county sale-list document; 2026-10-25)",
    },
    "tx_realauction": {
        "account_number": "'Account Number' field (via _realauction_get_field())",
        "county": "data/tx_realauction_counties.csv (the CSV row this harvest came from, not a per-row source field)",
        "auction_date": "the calendar day's dayid attribute (via _realauction_date_to_iso())",
        "min_bid": "'Est. Min. Bid' field (parsed via _realauction_to_float())",
        "cad_market_value": "'Adjudged Value' field (parsed via _realauction_to_float())",
        "legal_description": None,  # not published by this vendor
        "address": "'Property Address' field",
        "cause_number": "'Cause Number' field",
        "latitude": None,  # not published by this vendor - see geocode_properties.py for the ENRICHED-stage backfill
        "longitude": None,
        "source": "constant 'auction' - see harvest_realauction()'s own docstring for why (no struck-off/resale feed)",
        "auction_url": "the sale-date PREVIEW page fetched for this row's county host + AuctionDate (Phase 72)",
        "auction_url_kind": "constant 'sale' - a sale-event page, not a per-property page (Phase 72)",
        "sale_status": None,  # 'Sale Type' is read but observed blank and is not a status vocabulary (Phase 72)
        "sale_list_url": None,  # no sale-list document is published by this vendor
    },
    # 2026-10-26 (owner decision): the three vendors unblocked that day.
    # harvesters/texas_vendors.py + harvesters/tx_sale_tables.py.
    "tx_pbfcm": {
        "account_number": "the PDF table's account column ('Cad Account #', 'Geographic ID', 'Account Number', "
                          "'Prop Id', 'PID#') or the document's own label ('Account #', 'GEO:', 'Parcel ID:')",
        "county": "the county entry of taxsale.html / taxresale.html the document is listed under",
        "auction_date": "the sale document's heading ('... SALES FOR NOVEMBER 3, 2026'); AUCTIONS only, else None",
        "min_bid": "the 'Minimum Bid' / 'Estimated Minimum' / 'Judgment Amount' column",
        "cad_market_value": "'Adjudged Value' / 'Appraised Value' / 'Market Value' column or label",
        "legal_description": "'Legal Description' column",
        "address": "a 'Property Address' column or the address the legal-description cell ends with",
        "cause_number": "'Cause No.' / 'Suit #' / 'Case #' column or label",
        "latitude": None,
        "longitude": None,
        "source": "the index page: taxsale.html -> 'auction', taxresale.html -> 'laft'",
        "auction_url": None,
        "auction_url_kind": None,
        "sale_status": None,
        "sale_list_url": "the PDF the row was read from (verbatim)",
    },
    "tx_mvba": {
        "account_number": "PDF account column / 'Account #' label; online: 'Account No.' in the item description",
        "county": "the link text on the month / trust page; online: '<County> County, Texas' in the item",
        "auction_date": "sale document heading; online: the auction's own `starts` date",
        "min_bid": "'MIN BID' column; online: item `minimum_bid`",
        "cad_market_value": "'Market Value' column where published",
        "legal_description": "'PROPERTY DESCRIPTION' column; online: the description before ':::::'",
        "address": "'Approximate Property Address:' where published",
        "cause_number": "'SUIT #' column; online: 'Suit No.'",
        "latitude": None,
        "longitude": None,
        "source": "month-sales page and online auctions -> 'auction'; trust page -> 'laft'",
        "auction_url": "online: the item's own `item_url` (mvbataxsales.com)",
        "auction_url_kind": "constant 'property' when auction_url is set",
        "sale_status": None,
        "sale_list_url": "the PDF the row was read from (verbatim); None for online items",
    },
    "tx_govease": {
        "account_number": "'Account Number:' / 'Account #' on the row or its parcel page, else the table's 'Parcel #' "
                          "when it is not a suit number",
        "county": "the Texas county picker entry ('TX - <County>')",
        "auction_date": "the parcel page's 'scheduled to begin MM/DD/YYYY', else None",
        "min_bid": "'Minimum Bid' / 'Face Value' / 'Starting Bid'",
        "cad_market_value": "'Adjudged Value' in the property description",
        "legal_description": "the parcel page's 'Legal Description'",
        "address": "'Parcel Address' / 'Physical Address'",
        "cause_number": "'Cause No.' / 'Cause Number' / 'Suit No.' label, else 'Parcel #' when an account is labelled",
        "latitude": None,
        "longitude": None,
        "source": "constant 'auction' (online tax-deed auctions); HOA foreclosures are skipped",
        "auction_url": "the parcel's own page (openparcel / openstandardparcel)",
        "auction_url_kind": "constant 'property'",
        "sale_status": None,
        "sale_list_url": None,
    },
}


def build_row_provenance(harvester_source: str, *, retrieved_at: str):
    """Construct a whole-row `Provenance` record (harvesters/governance/
    provenance.py) for one already-harvested row, identified by its
    `harvester_source` (e.g. "tx_lgbs") - the same string every
    TexasSaleRow carries and the same string that survives the
    TexasSaleRow -> out/harvest_texas.json -> sync-script-dict round trip
    (unlike a full TexasSaleRow object, which does not - see this
    function's two real call sites: harvesters/texas_harvester.py's
    main(), which has real TexasSaleRow instances, and
    scripts/sync-texas-to-supabase.py, which only ever has the plain dict
    parsed back from that JSON file - accepting just the id string, the
    one piece of data both call sites actually have, lets one function
    serve both without a TexasSaleRow-shaped adapter). Phase 12
    integration point - closes the gap docs/data-provenance.md's own
    "Remaining risks" #1 named: "No production code path actually
    constructs a Provenance record yet."

    Deliberately WHOLE-ROW, not one Provenance object per field: this
    pipeline harvests and normalizes a listing as a single unit (see
    harvest_lgbs()/harvest_realauction() above - there is no point where
    an individual field exists as a separately-tracked value before the
    full TexasSaleRow is built), and nothing downstream in this codebase
    reads a per-field Provenance object - generating 13 of them per row,
    for thousands of rows, on every harvest run, for a story no code
    consumes would be exactly the over-engineering Phase 12 Step 23 warns
    against. Field-level lineage (Phase 12 Step 4/8's actual objective) is
    answered instead by FIELD_LINEAGE_MAP above, which is real, checkable
    data pulled from this module's own harvesting code, at zero per-row
    runtime cost.

    Stage is NORMALIZED, not RAW: this pipeline never persists the raw
    API/HTML payload anywhere (parsed inline, in-memory, then discarded -
    confirmed by inspection of harvest_lgbs()/harvest_realauction() above,
    neither of which writes the raw response body anywhere) - constructing
    a RAW-stage Provenance would claim a materialized artifact that does
    not exist. See docs/provenance-production-integration.md's "Raw data
    provenance" section for the full accounting of what is and is not
    retained per source.

    `source_url`/`restrictions` come from the existing registry/gate
    (harvesters/governance/registry.py, harvesters/governance/gate.py) -
    the SAME data check_ingestion_gate() already used to decide this row
    was allowed to be harvested at all, not a second, independently
    maintained copy. This is deliberate: provenance must never become an
    alternate path around governance (Phase 12 Step 16) - it is a report
    ON TOP OF that decision, sourced from it directly.
    """
    # Two valid import contexts for this module (see this function's own
    # docstring on its two real call sites): run directly as __main__ (sys.
    # path[0] is this file's own directory, harvesters/, so the bare
    # `governance` package resolves - main()'s existing imports already
    # rely on this) OR imported as `harvesters.texas_harvester` by
    # scripts/sync-texas-to-supabase.py (which only puts the repo ROOT on
    # sys.path, where `governance` isn't a top-level package - only
    # `harvesters.governance` is). Try the bare form first (matches every
    # other import in this file); fall back to the package-qualified form
    # for the second context, rather than forcing the sync script to
    # mutate sys.path further than it already does.
    try:
        from governance import FieldClassification, PipelineStage, Provenance, check_ingestion_gate
        from governance.registry import get_source
    except ImportError:
        from harvesters.governance import FieldClassification, PipelineStage, Provenance, check_ingestion_gate
        from harvesters.governance.registry import get_source

    decision = check_ingestion_gate(harvester_source)
    src = get_source(harvester_source)  # None for an unknown source - get_source() never raises (see registry.py)
    source_url = src.source_url if src is not None else ""

    return Provenance(
        source_id=harvester_source,
        source_url=source_url,
        source_field=None,  # whole-row record - see FIELD_LINEAGE_MAP for per-field detail
        retrieved_at=retrieved_at,
        stage=PipelineStage.NORMALIZED,
        classification=FieldClassification.PUBLIC,  # every TX field harvested to date is public tax-sale data - see docs/data-provenance.md
        restrictions=decision.restrictions,
        is_source_provided=True,
    )


def _texas_vendors():
    """harvesters/texas_vendors.py, imported either way this module is loaded."""
    try:
        from harvesters import texas_vendors  # noqa: PLC0415
    except ImportError:  # pragma: no cover - loaded with harvesters/ on sys.path only
        import texas_vendors  # noqa: PLC0415
    return texas_vendors


def _vendor_rows(rows: list[dict]) -> list[TexasSaleRow]:
    return [TexasSaleRow(**r) for r in rows]


def harvest_pbfcm(limit: int | None = None, stats: dict | None = None) -> list[TexasSaleRow]:
    """Perdue Brandon Fielder Collins & Mott's public tax-sale and resale
    PDFs (www.pbfcm.com taxsale.html -> AUCTIONS, taxresale.html ->
    AVAILABLE), read with harvesters/tx_sale_tables.py. Implemented
    2026-10-26 under the owner's decision of that date (terms risk accepted,
    legal review pending). See harvesters/texas_vendors.py."""
    return _vendor_rows(_texas_vendors().harvest_pbfcm(stats=stats, limit=limit))


def harvest_mvba(limit: int | None = None, stats: dict | None = None) -> list[TexasSaleRow]:
    """McCreary Veselka Bragg & Allen: the monthly sale PDFs and trust lists
    on mvbalaw.com and the firm's own online auctions (mvbataxsales.com JSON
    API). Implemented 2026-10-26 under the owner's decision of that date.
    See harvesters/texas_vendors.py."""
    return _vendor_rows(_texas_vendors().harvest_mvba(stats=stats, limit=limit))


LGBS_API_URL = "https://taxsales.lgbs.com/api/property_sales/"
LGBS_PAGE_SIZE = 500  # confirmed live 2026-09-09 that the API honors limit=500

# Phase 57. A page is retried this many times TOTAL (not in addition to a
# first try) before the walk gives up - the same total-attempts convention
# `max_retries` uses elsewhere in this repo, stated explicitly because that
# ambiguity has bitten this codebase before.
LGBS_PAGE_ATTEMPTS = int(os.environ.get("LGBS_PAGE_ATTEMPTS", "4"))
# 2026-11-05: 1.5 -> 5 s base (5, 10, 20 s between attempts). The Nov 3 and
# Nov 4 runs lost the whole walk to a ~10-second burst of timeouts at page 5
# (offset 2000) that the same request, minutes later, answered in 2 s.
LGBS_RETRY_BACKOFF_SECONDS = float(os.environ.get("LGBS_RETRY_BACKOFF_SECONDS", "5"))
LGBS_TIMEOUT_SECONDS = float(os.environ.get("LGBS_TIMEOUT_SECONDS", "45"))
# A 500-row page that still fails after its attempts is read once more as
# 100-row pages over the same offsets, each with its own attempts. Only when
# one of those fails too is the walk truncated (INCOMPLETE, closes nothing).
LGBS_SPLIT_SIZE = 100


def _lgbs_get(tls, url: str, attempts: int, page_label: str, counters: dict):
    """One LGBS page with up to `attempts` tries; None when every try failed."""
    import json
    import time
    import urllib.error
    import urllib.parse
    for attempt in range(1, attempts + 1):
        try:
            with tls.urlopen(url, timeout=LGBS_TIMEOUT_SECONDS) as resp:
                return json.loads(resp.read())
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError) as exc:
            if attempt == attempts:
                print(f"harvest_lgbs: {page_label} failed after {attempts} attempts ({url}): {exc}",
                      file=sys.stderr)
                return None
            backoff = LGBS_RETRY_BACKOFF_SECONDS * (2 ** (attempt - 1))
            counters["retried"] = counters.get("retried", 0) + 1
            print(f"harvest_lgbs: {page_label} attempt {attempt} failed ({exc}) - retrying in {backoff:.1f}s",
                  file=sys.stderr)
            time.sleep(backoff)
    return None


def _lgbs_with_query(url: str, **updates) -> str:
    import json
    import time
    import urllib.error
    import urllib.parse
    parts = urllib.parse.urlsplit(url)
    q = dict(urllib.parse.parse_qsl(parts.query, keep_blank_values=True))
    q.update({k: str(v) for k, v in updates.items()})
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path, urllib.parse.urlencode(q), parts.fragment))


def _lgbs_split_page(tls, url: str, page_num: int, counters: dict):
    """Read the offsets of one failed page as LGBS_SPLIT_SIZE-row pages.

    Returns a payload shaped like the API's own ({count, next, results}) or
    None when any piece fails. `next` is the page after this one, built the
    same way the API builds it (offset + limit), and None at the end of the
    feed, so the walk continues exactly where the full page would have."""
    import time
    import urllib.parse
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
    try:
        limit = int(q.get("limit") or LGBS_PAGE_SIZE)
        offset = int(q.get("offset") or 0)
    except ValueError:
        return None
    results: list = []
    counts: set = set()
    sub = offset
    while sub < offset + limit:
        size = min(LGBS_SPLIT_SIZE, offset + limit - sub)
        part = _lgbs_get(tls, _lgbs_with_query(url, limit=size, offset=sub),
                         LGBS_PAGE_ATTEMPTS, f"page {page_num} (rows {sub}-{sub + size - 1})", counters)
        if part is None:
            return None
        counts.add(part.get("count"))
        got = part.get("results", []) or []
        results.extend(got)
        sub += size
        if len(got) < size or not part.get("next"):
            break
        time.sleep(0.3)
    if len(counts) != 1:
        return None
    count = next(iter(counts))
    more = isinstance(count, int) and offset + limit < count and sub >= offset + limit
    return {"count": count, "results": results,
            "next": _lgbs_with_query(url, limit=limit, offset=offset + limit) if more else None}

# Authoritative status -> ledger mapping, confirmed 2026-09-09 by
# cross-referencing /api/sale_status/'s 8-value enum against real sampled
# rows. `sale_type` (SALE/RESALE/STRUCK OFF/FUTURE SALE) is NOT reliable
# alone for this: live samples showed a `sale_type=SALE` row can carry
# status "Cancelled", "Sold", or "Struck off to Jurisdiction" - so this
# harvester filters/maps on `status`, never `sale_type`. Statuses not
# listed here (Cancelled, Sold, Stayed, Sale Results Pending) are resolved
# or in-limbo and are dropped entirely rather than defaulted to a ledger.
LGBS_STATUS_TO_LEDGER: dict[str, str] = {
    "Scheduled for Auction": "auction",
    "Scheduled for Online Auction": "auction",
    "Available for Future Sale": "laft",
    "Struck off to Jurisdiction": "laft",
}

# Python's str.title() mis-capitalizes county names with an internal
# capital ("MCLENNAN COUNTY".title() -> "Mclennan" instead of "McLennan") -
# override the TX Mc-prefixed counties. Extend this if a future county is
# found mis-cased (the same Miami-Dade-hyphen lesson in this repo's
# CLAUDE.md "Known landmines" section - verify a naive string transform
# against every real value it will actually see, don't assume).
_LGBS_COUNTY_NAME_OVERRIDES = {
    "Mclennan": "McLennan",
    "Mcculloch": "McCulloch",
    "Mcmullen": "McMullen",
    # 2026-10-26: "DEWITT COUNTY" / "DE WITT COUNTY" title-case to neither
    # spelling the app's basemap and county roster use ("DeWitt").
    "Dewitt": "DeWitt",
    "De Witt": "DeWitt",
}


def _lgbs_normalize_county(raw: str | None) -> str | None:
    """'HARRIS COUNTY' -> 'Harris' - matches this app's existing
    county-naming convention (Title Case, no "County" suffix - see
    data/realauction_counties.csv and public/app.js), not LGBS's own
    ALL-CAPS-plus-suffix style."""
    if not raw:
        return None
    name = raw.strip()
    if name.upper().endswith(" COUNTY"):
        name = name[: -len(" COUNTY")]
    name = name.strip().title()
    return _LGBS_COUNTY_NAME_OVERRIDES.get(name, name) or None


def _lgbs_to_float(value) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


# Hosts a record's `property_loc` may never be stored from: the blocked
# Texas vendors (CLAUDE.md: never PBFCM / MVBA / CTSA / GovEase). Kept equal
# to the vendor part of scripts/laft_purchase_paths.UNTRUSTED_HOST_SUFFIXES
# (a test pins the subset).
LGBS_LINK_BLOCKED_HOSTS = ("govease.com", "pbfcm.com", "mvbalaw.com", "ctsa.com")


def _https_url(value) -> str | None:
    from urllib.parse import urlsplit
    if not isinstance(value, str):
        return None
    url = value.strip()
    if not url.startswith("https://") or any(c.isspace() for c in url):
        return None
    return url if urlsplit(url).hostname else None


def _lgbs_published_links(raw: dict) -> tuple[str | None, str | None, str | None]:
    """(auction_url, auction_url_kind, sale_list_url) from the links one LGBS
    record itself publishes (read 2026-10-25, value-free field probe through
    the ingestion gate: 4,203 Texas records; `county_sale_list` on 464,
    every one with a sale date; `property_loc` on 260). Each URL is kept
    verbatim or not at all - nothing is composed, rewritten or upgraded.

      property_loc     -> auction_url, kind 'county' (the county's online sale
                          site for this record). Refused when not https, a
                          bare homepage (no path, no query) or on a blocked
                          vendor's host.
      county_sale_list -> sale_list_url (the county sale-list document),
                          https only - built exactly as LGBS's own map page
                          builds its "County Property Sale List / PDF report"
                          link (scripts/views/map/map-partial.html,
                          ng-href="{{map.county_sale_list}}.pdf", shown only
                          when the record's sale_published is 'Y'). The field
                          itself has no extension and answers HTTP 404 (audit
                          2026-10-28 B24 / F69, re-checked 2026-10-29: 30 of
                          30 published lists + '.pdf' -> 200 application/pdf,
                          every bare value and all 7 sale_published='N' lists
                          -> 404). An unpublished list is no link at all.
    """
    from urllib.parse import urlsplit
    auction_url = _https_url(raw.get("property_loc"))
    if auction_url:
        parts = urlsplit(auction_url)
        host = (parts.hostname or "").lower()
        if (parts.path in ("", "/") and not parts.query) or any(host == b or host.endswith("." + b) for b in LGBS_LINK_BLOCKED_HOSTS):
            auction_url = None
    sale_list = _https_url(raw.get("county_sale_list"))
    if sale_list and str(raw.get("sale_published") or "").strip().upper() != "Y":
        sale_list = None
    if sale_list and not sale_list.lower().endswith(".pdf"):
        sale_list += ".pdf"
    return auction_url, ("county" if auction_url else None), sale_list


def _lgbs_compose_address(raw: dict) -> str | None:
    street = (raw.get("prop_address_one") or raw.get("street_name") or "").strip()
    city = (raw.get("prop_city") or "").strip().title()
    zipcode = (raw.get("prop_zipcode") or "").strip()
    if not zipcode.strip("0-"):
        zipcode = ""                      # "00000" / "0": the vendor's blank
    if not street and not city:
        return None
    pieces = [p for p in [street] if p]
    if city:
        pieces.append(f"{city}, TX{(' ' + zipcode) if zipcode else ''}")
    elif zipcode:
        pieces.append(f"TX {zipcode}")
    return ", ".join(pieces) if pieces else None


def _tls_chain():
    """harvesters/tls_chain.py, imported either way this module is loaded."""
    try:
        from harvesters import tls_chain  # noqa: PLC0415
    except ImportError:  # pragma: no cover - loaded with harvesters/ on sys.path only
        import tls_chain  # noqa: PLC0415
    return tls_chain


def harvest_lgbs(limit: int | None = None, stats: dict | None = None) -> list[TexasSaleRow]:
    """Harvest Linebarger Goggan Blair & Sampson's public tax-sale API.

    API confirmed live 2026-09-09 via a real browser session (this
    sandbox's own outbound network cannot reach taxsales.lgbs.com - see
    CLAUDE.md-adjacent notes on _fetch_hcad()/_fetch_tad() in
    enrich_property_details_tx.py for the identical situation: the request
    mechanics below were verified through a separate live-browser fetch
    path, not by running this function from this sandbox):

        GET https://taxsales.lgbs.com/api/property_sales/?area=TX&limit=&offset=

    Unauthenticated, DRF-style pagination (`count`/`next`/`previous`/
    `results`); confirmed the API honors limit=500.

    CRITICAL, confirmed live: `area=TX` is NOT a strict state filter. A
    live sample of `area=TX&status=Scheduled+for+Auction` returned rows
    with `"state":"PA","county":"PHILADELPHIA COUNTY"` interleaved with
    real Texas rows (LGBS also runs Philadelphia County sales through this
    same portal/API). This function filters on each row's own `state`
    field and never trusts the query parameter alone - skipping that
    filter would silently import Pennsylvania properties into this app's
    Texas ledger.

    `limit`, when given, caps the number of TexasSaleRow results returned
    (stops paginating once reached) - useful for a quick smoke test without
    walking the full ~6,500+ row dataset.

    See LGBS_STATUS_TO_LEDGER above for the status->ledger mapping and why
    it keys off `status`, not `sale_type`; see the module docstring's
    "harvest_lgbs() shipped" note for the account_number/cause_number ->
    case_no/parcel mapping and the lat/lon passthrough.
    """
    import json
    import time
    import urllib.error
    import urllib.parse
    import urllib.request

    # taxsales.lgbs.com serves its certificate without the intermediate
    # (2026-10-07 on); tls_chain supplies it - verification is unchanged.
    tls = _tls_chain()

    url = f"{LGBS_API_URL}?{urllib.parse.urlencode({'area': 'TX', 'limit': str(LGBS_PAGE_SIZE)})}"

    rows: list[TexasSaleRow] = []
    counties_seen: set[str] = set()
    seen_raw = 0
    skipped_non_tx = 0
    skipped_status: dict[str, int] = {}
    page_num = 0
    limited = False

    pages_retried = 0
    pages_split = 0
    truncated_at_page: int | None = None
    # 2026-10-26 (Texas close-out): what the feed itself says it holds. The
    # walk may close absent rows only when it read exactly that many records
    # and the total never moved between pages (an offset walk over a list
    # that changed mid-walk can skip one record and read another twice).
    source_counts: set = set()
    record_ids: set = set()
    records_without_id = 0
    unattributed = 0
    rows_per_county: dict[str, int] = {}

    while url:
        page_num += 1

        # Phase 57. Retry a failed page instead of abandoning the walk.
        #
        # This loop used to `break` on the first network error and return
        # whatever it had, which is a silent fail-open: a truncated harvest
        # is indistinguishable from a complete one to every caller, and the
        # only clue was a stderr line nothing consumed. Phases 45-50
        # established that this API's failures cluster on request POSITION
        # rather than on query shape - i.e. exactly the transient, retryable
        # kind - so one bad page part-way through the walk was silently
        # costing every page after it.
        #
        # Measured 2026-09-17: 440 rows live in production from a roster that
        # observed 97 counties and ~4,205 genuine TX records (6,309 envelope
        # records less the 2,104 Philadelphia rows the `area=TX` leak lets
        # through). Retrying is the difference between stopping at the first
        # hiccup and walking the whole feed.
        counters: dict = {}
        payload = _lgbs_get(tls, url, LGBS_PAGE_ATTEMPTS, f"page {page_num}", counters)
        if payload is None:
            print(f"harvest_lgbs: page {page_num} - reading the same rows as {LGBS_SPLIT_SIZE}-row pages",
                  file=sys.stderr)
            payload = _lgbs_split_page(tls, url, page_num, counters)
            if payload is not None:
                pages_split += 1
            else:
                print(f"harvest_lgbs: page {page_num} could not be read - TRUNCATING the walk here, "
                      "so this harvest is INCOMPLETE", file=sys.stderr)
        pages_retried += counters.get("retried", 0)

        if payload is None:
            truncated_at_page = page_num
            break

        source_counts.add(payload.get("count"))
        for raw in payload.get("results", []):
            seen_raw += 1
            if raw.get("id") is None:
                records_without_id += 1
            else:
                record_ids.add(raw.get("id"))

            if raw.get("state") != "TX":
                skipped_non_tx += 1
                continue

            status = raw.get("status")
            ledger = LGBS_STATUS_TO_LEDGER.get(status)
            if ledger is None:
                skipped_status[status] = skipped_status.get(status, 0) + 1
                continue

            county = _lgbs_normalize_county(raw.get("county"))
            account_number = raw.get("account_nbr") or None
            if not county or not account_number:
                # A Texas record this walk cannot attribute to a county and
                # account: it might be any stored row, so no county of this
                # read may be closed against (lgbs_county_entries).
                unattributed += 1
                continue

            coords = ((raw.get("geometry") or {}).get("coordinates")) or [None, None]
            lon, lat = (list(coords) + [None, None])[:2]
            auction_url, auction_url_kind, sale_list_url = _lgbs_published_links(raw)

            rows.append(
                TexasSaleRow(
                    account_number=account_number,
                    county=county,
                    auction_date=raw.get("sale_date_only") or None,
                    min_bid=_lgbs_to_float(raw.get("minimum_bid")),
                    cad_market_value=_lgbs_to_float(raw.get("value")),
                    legal_description=(raw.get("sale_notes") or "").strip() or None,
                    address=_lgbs_compose_address(raw),
                    cause_number=raw.get("cause_nbr") or None,
                    latitude=_lgbs_to_float(lat),
                    longitude=_lgbs_to_float(lon),
                    source=ledger,
                    harvester_source="tx_lgbs",
                    # Phase 72: keep the vendor's own status verbatim alongside
                    # the ledger it was mapped to. 2026-10-25: the links the
                    # record itself publishes, verbatim or not at all.
                    sale_status=status,
                    auction_url=auction_url,
                    auction_url_kind=auction_url_kind,
                    sale_list_url=sale_list_url,
                )
            )
            counties_seen.add(county)
            rows_per_county[county] = rows_per_county.get(county, 0) + 1

            if limit is not None and len(rows) >= limit:
                url = None
                limited = True
                break

        if url is None:
            break
        url = payload.get("next")
        # Confirmed live: LGBS's own `next` links come back as plain
        # http://, not https:// - upgrade before following so every request
        # after the first stays encrypted.
        if url and url.startswith("http://"):
            url = "https://" + url[len("http://") :]
        if url:
            time.sleep(0.3)  # polite pacing between pages - same rationale as
            # enrich_property_details_tx.py's REQUEST_DELAY_SECONDS

    # `complete` means the walk reached the end of the feed - either the API
    # stopped handing back a `next` link, or the caller's own `limit` was
    # satisfied. It does NOT mean every record was kept: rows are dropped on
    # purpose for being non-TX or for carrying a resolved/in-limbo status.
    # A truncated walk is the one case where "fewer rows" means "we do not
    # know what we missed", which is why it is reported separately.
    complete = truncated_at_page is None
    # One total, the same on every page, and an integer - or no total at all.
    only = next(iter(source_counts)) if len(source_counts) == 1 else None
    source_count = only if isinstance(only, int) and not isinstance(only, bool) else None
    count_matches = bool(complete and not limited and source_count is not None and seen_raw == source_count
                         and (records_without_id or len(record_ids) == seen_raw))
    if stats is not None:
        stats.update(
            {
                "complete": complete,
                "limited": limited,
                "source_count": source_count,
                "source_counts_seen": len(source_counts),
                "count_matches": count_matches,
                "distinct_record_ids": len(record_ids),
                "records_without_id": records_without_id,
                "unattributed": unattributed,
                "rows_per_county": dict(sorted(rows_per_county.items())),
                "pages_walked": page_num,
                "pages_retried": pages_retried,
                "pages_split": pages_split,
                "truncated_at_page": truncated_at_page,
                "raw_rows_seen": seen_raw,
                "rows_kept": len(rows),
                "counties_seen": sorted(counties_seen),
                "skipped_non_tx": skipped_non_tx,
                "skipped_status": dict(skipped_status),
            }
        )

    print(
        f"harvest_lgbs: kept {len(rows)} TX rows across {len(counties_seen)} counties "
        f"({seen_raw} raw rows walked over {page_num} page(s), {skipped_non_tx} non-TX "
        f"rows dropped, dropped-status breakdown: {skipped_status}) - "
        f"walk {'COMPLETE' if complete else 'INCOMPLETE'}"
        + ("" if complete else f", truncated at page {truncated_at_page}"),
        file=sys.stderr,
    )
    if complete and not limited and not (count_matches and not unattributed):
        # Why the per-county entries read INCOMPLETE (lgbs_county_entries),
        # counts only - no total had been printed before 2026-11-06.
        print(
            f"harvest_lgbs: walk not verified - feed total {source_count} "
            f"({len(source_counts)} distinct total(s) across pages), {seen_raw} records read, "
            f"{len(record_ids)} distinct ids, {records_without_id} without an id, "
            f"{unattributed} Texas record(s) without a county or account",
            file=sys.stderr,
        )
    return rows


TX_COUNTIES_CSV = HERE / "../data/tx_county_coverage_matrix.csv"


def texas_counties(path: Path | None = None) -> list[str]:
    """Texas's 254 counties, spelled the way this app stores them
    (data/tx_county_coverage_matrix.csv). Empty when the file is missing -
    then no county gets an EMPTY entry and nothing absent is closed."""
    path = path or TX_COUNTIES_CSV
    if not path.exists():
        return []
    with open(path, newline="", encoding="utf-8") as f:
        return sorted({(r.get("county") or "").strip() for r in csv.DictReader(f) if r.get("state") == "TX"} - {""})


def lgbs_county_entries(stats: dict, counties: list[str]) -> list[dict]:
    """Per-county read status of one LGBS walk, in the shape every status
    file uses (harvesters/ledgers/health.py reads it).

    LGBS is ONE statewide feed, so every county's read is the walk's read:
      * the walk reached the end of the feed, was not cut by `limit`, read
        exactly the `count` the API reported (the same on every page; and,
        when records carry an `id`, as many distinct ids), and attributed
        every Texas record to a county + account
          -> COMPLETE for each county with rows, and EMPTY (signal: the
             complete statewide walk lists no record for it) for every other
             Texas county;
      * a page failed after its retries -> FAILED, TRANSPORT_PAGE_FAILED
        (read as SOURCE_UNAVAILABLE: closes nothing);
      * anything else (count mismatch, a moved total, an unattributable
        record, a limited walk) -> INCOMPLETE for every county.
    A county the feed names but the roster does not spell is still recorded
    from the walk itself."""
    per = dict(stats.get("rows_per_county") or {})
    names = sorted(set(counties) | set(per))
    verified = bool(stats.get("complete") and stats.get("count_matches") and not stats.get("unattributed")
                    and not stats.get("limited"))
    out = []
    for county in names:
        n = int(per.get(county, 0))
        e = {"source_id": "tx_lgbs", "county": county, "row_count": n}
        if stats.get("truncated_at_page") is not None:
            e.update(status="FAILED", transport_ok=False, error_category="TRANSPORT_PAGE_FAILED",
                     reason=f"page {stats.get('truncated_at_page')} failed after its retries")
        elif not verified:
            if stats.get("limited"):
                why = "walk cut short by a row limit"
            elif stats.get("unattributed"):
                why = f"{stats.get('unattributed')} Texas record(s) without a county or account"
            else:
                why = (f"read {stats.get('raw_rows_seen')} record(s); the feed reported "
                       f"{stats.get('source_count')} (or a total that changed between pages)")
            e.update(status="INCOMPLETE", transport_ok=True, parse_ok=True, reason=why)
        elif n:
            e.update(status="COMPLETE", transport_ok=True, parse_ok=True,
                     reason="statewide feed walked to its end; records read equal the feed's own count")
        else:
            e.update(status="EMPTY", transport_ok=True, parse_ok=True,
                     empty_signal="complete statewide feed walk lists no record for this county",
                     reason="statewide feed walked to its end; records read equal the feed's own count")
        out.append(e)
    return out


REALAUCTION_COUNTIES_CSV = HERE / "../data/tx_realauction_counties.csv"
REALAUCTION_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

# Texas's own field-label vocabulary for this vendor, confirmed live 2026-09-14
# against Dallas County's 10/06/2026 sale (33 of 34 properties still
# pending/"waiting") - genuinely different label text from Florida's own
# RealAuction/RealForeclose skin (which uses "Case #", "Certificate #",
# "Opening Bid", "Assessed Value", "Parcel ID"), so harvest_all_counties.ps1's
# Get-Field label list could NOT simply be reused unchanged even though the
# underlying platform, calendar markup (CALSELT/dayid - see below) and
# AITEM_-block AJAX pagination are all identical to Florida's. Texas's own
# label set: "Sale Type", "Cause Number", "Precinct/Sale Number",
# "Adjudged Value", "Est. Min. Bid", "Account Number", "Property Address".
REALAUCTION_FIELD_LABELS = (
    "Sale Type",
    "Cause Number",
    "Account Number",
    "Adjudged Value",
    "Est. Min. Bid",
    "Property Address",
)


def _realauction_get_field(block: str, label: str) -> str | None:
    """Python port of harvest_all_counties.ps1's Get-Field - same CAD_LBL/
    CAD_DTA pattern the FL script depends on, confirmed live to be the exact
    same markup Texas's RealAuction/RealForeclose skin emits (2026-09-14,
    Dallas County) despite the label TEXT itself differing from Florida's
    (see REALAUCTION_FIELD_LABELS above)."""
    import re

    pat = re.escape(label) + r':(?:@F|<)[\s\S]{0,200}?CAD_DTA\\">\s*([^@<]*(?:<a[^>]*>([^<]*)</a>)?[^@<]*)'
    m = re.search(pat, block)
    if not m:
        return None
    v = m.group(2) if m.group(2) else m.group(1)
    if v is None:
        return None
    v = v.replace('\\"', '"')
    v = re.sub(r"\s+", " ", v).strip()
    return v or None


def _realauction_to_float(value: str | None) -> float | None:
    if not value:
        return None
    try:
        from harvesters.money import figure  # noqa: PLC0415
    except ImportError:  # pragma: no cover - loaded with harvesters/ on sys.path only
        from money import figure  # type: ignore  # noqa: PLC0415
    return figure(value)


def _realauction_date_to_iso(mmddyyyy: str) -> str | None:
    try:
        mm, dd, yyyy = mmddyyyy.split("/")
        return f"{yyyy}-{mm}-{dd}"
    except ValueError:
        return None

# The waiting list serves this many items per page (scripts/realauction_results.py
# PAGE_SIZE, measured); a sale date with more pages than this is a partial read.
REALAUCTION_PAGE_SIZE = 10
REALAUCTION_MAX_PAGES = 30


def _realauction_is_area_response(txt: str) -> bool:
    """True when an AJAX body is the site's own listing response (a JSON
    object carrying `retHTML` / `rlist`) - the only body from which "this
    page lists nothing" may be read. A login wall, an HTML error page or an
    unparseable body is not."""
    import json as _json
    try:
        data = _json.loads(txt)
    except ValueError:
        return False
    return isinstance(data, dict) and ("retHTML" in data or "rlist" in data)


def _realauction_waiting_pages(txt: str | None) -> int | None:
    """The number of Waiting-list pages the site itself reports, read from
    its own status refresh (`FNC=UPDATE&ref=<ids>`, the call auction.js's
    UpdateAuctions() reads): `WM` is the page count it writes into the
    pager's "page N of M" (`PFS('W', data.WC, data.WM)`). None when the body
    is not that response or carries no integer `WM`.

    Measured 2026-11-03 (Galveston, 30 waiting items): the pager walks pages
    1..3 and then repeats page 3; the refresh answered WM=3. A list whose
    length is a multiple of ten therefore ends on a repeated FULL page, which
    is indistinguishable from a stuck pager without this count."""
    import json as _json
    try:
        data = _json.loads(txt or "")
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    wm = data.get("WM")
    if isinstance(wm, bool):
        return None
    if isinstance(wm, int):
        return wm
    if isinstance(wm, str) and wm.strip().isdigit():
        return int(wm.strip())
    return None


def _realauction_rlist(txt: str) -> str:
    """The comma-separated auction ids a listing response carries (`rlist`),
    digits and commas only; empty when absent."""
    import json as _json
    import re as _re
    try:
        data = _json.loads(txt)
    except ValueError:
        return ""
    raw = str(data.get("rlist") or "") if isinstance(data, dict) else ""
    return ",".join(x for x in (p.strip() for p in raw.split(",")) if _re.fullmatch(r"\d+", x))


def harvest_realauction(limit: int | None = None, stats: dict | None = None) -> list[TexasSaleRow]:
    """Harvest Texas's RealAuction/RealForeclose county sites
    (`<county>.texas.sheriffsaleauctions.com` / `<county>.texas.realforeclose.com`).

    CONFIRMED LIVE 2026-09-14, resolving the open question left from this
    project's first pass at this vendor (see
    claude/texas-vendor-reconnaissance.md): this is genuinely the same
    RealAuction/RealForeclose platform Florida's harvest_all_counties.ps1
    already scrapes (identical calendar markup, identical AJAX pagination),
    NOT a different skin needing different scraping mechanics. The first
    pass's "zero CALSELT/dayid matches" result was a false alarm caused by
    checking a county (Smith) that simply had no scheduled sale in the
    checked date range - not a markup difference. Verified directly against
    Dallas County:

      - Calendar days with a scheduled sale carry BOTH a `CALSELT` class
        token and a `dayid="MM/DD/YYYY"` attribute on the same `<div
        class="CALBOX ... CALSELT ">` element - byte-for-byte the same
        pattern FL's `CALSELT[^>]*dayid=['"](\\d{2}/\\d{2}/\\d{4})['"]` regex
        depends on.
      - The per-property listing AJAX call
        (`zaction=AUCTION&Zmethod=UPDATE&FNC=LOAD&AREA=W&PageDir=<n>`,
        after first hitting `zaction=AUCTION&zmethod=PREVIEW&AuctionDate=...`
        to seed session state) returns the identical `AITEM_`-delimited
        block format FL's script splits on.
      - Texas's own per-property field LABELS differ from Florida's (see
        REALAUCTION_FIELD_LABELS) - most importantly "Cause Number" (the
        legal tax-suit cause number - confirmed live to carry a "(N)"
        sub-lot suffix, e.g. "TX-23-02150 (3)", matching the
        "Precinct/Sale Number" field's "/3" - i.e. one cause number can
        cover multiple separately-auctioned parcels, the EXACT same
        multi-parcel-per-legal-case risk harvest_lgbs() already found and
        designed around) and "Account Number" (the CAD parcel/account
        number - confirmed live to be per-parcel-unique, e.g.
        "00000478120000000" for Dallas CAD). This harvester therefore maps
        Account Number -> TexasSaleRow.account_number (-> DB `case_no`) and
        Cause Number -> TexasSaleRow.cause_number (-> DB `parcel`),
        mirroring harvest_lgbs()'s account_number/cause_number split for
        exactly the same reason: cause_number is not safely unique per
        parcel, account_number is.

    Every row surfaced this way is, by construction, sitting under a
    specific scheduled AuctionDate on the calendar - unlike LGBS (whose
    single API mixes scheduled-auction and struck-off-inventory rows keyed
    off `status`), RealAuction gives no separate struck-off/resale feed, so
    every row here maps to the 'auction' ledger (Event Terminal), never
    'laft'. The "Sale Type" field was observed BLANK on every sampled
    property this session (all "Tax Sale" calendar entries, none marked
    resale) - if a future run finds it populated with something like
    "RESALE" or "STRUCK OFF", that should be investigated before assuming
    'auction' still applies, the same "don't trust one field name alone"
    lesson harvest_lgbs() already learned from `sale_type`.

    No lat/lon is published by this vendor (unlike LGBS's `geometry`) - left
    None, same as every other non-LGBS source; scripts/geocode_properties.py
    already backfills any row where latitude IS NULL, so this needs no
    special handling here.

    Hostnames for Angelina, Aransas, Atascosa, Caldwell, Cameron, Ellis,
    Galveston, Gregg, Hopkins, Jackson, Kaufman, Llano, Matagorda, Nueces,
    Orange, Tyler, Victoria, Wilson are PATTERN-DERIVED (lowercased county
    name + ".texas.sheriffsaleauctions.com"), not individually browser-
    confirmed - only Smith, Dallas, El Paso, San Patricio (the
    ".sheriffsaleauctions.com" pattern) and Montgomery, Travis (the
    ".texas.realforeclose.com" variant, confirmed live to be genuinely
    different from the rest) were actually loaded and verified this
    session. A wrong pattern-derived hostname fails this function's request
    for that one county (caught and logged below, per-county, same as every
    other per-county failure) rather than crashing the whole harvest -
    correcting a bad guess just means fixing one row in
    data/tx_realauction_counties.csv once it's noticed.

    2026-11-03: the roster equals the platform's own "Jump To" list of Texas
    sites (24 vendor ids, the same on every county instance). One
    pattern-derived host was wrong: Tyler County's site is
    `tylercounty.texas.sheriffsaleauctions.com` (the site's own SWITCH call
    for vendor 10026 answers that host); `tyler.texas...` redirected to the
    vendor's marketing page and read INCOMPLETE on every run. A sweep of all
    254 county names on both host patterns found five more instances
    (Bexar, Brooks, Cherokee, Fort Bend, Rusk: template title "Sheriff or
    Constable", absent from the Jump To list, no sale day in any sampled
    month 2025-02..2027-01) and Hidalgo (its calendar is served only behind
    the login page). None is in the roster - see the PR / docs for why.

    `limit`, when given, caps total rows returned across all counties
    (stops early) - same contract as harvest_lgbs()'s `limit`.
    """
    import csv as csv_module
    import http.cookiejar
    import re
    import time
    import urllib.error
    import urllib.parse
    import urllib.request

    if not REALAUCTION_COUNTIES_CSV.exists():
        print(f"harvest_realauction: {REALAUCTION_COUNTIES_CSV} not found - nothing to harvest", file=sys.stderr)
        return []

    with open(REALAUCTION_COUNTIES_CSV, newline="", encoding="utf-8") as f:
        counties = list(csv_module.DictReader(f))

    rows: list[TexasSaleRow] = []
    seen_keys: set[tuple[str, str]] = set()
    counties_with_matches = 0
    county_entries: list[dict] = []
    limited = False
    now = __import__("datetime").datetime.now()

    for c in counties:
        county_name = c["County"]
        host = c["Host"]

        jar = http.cookiejar.CookieJar()
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        # 2026-10-26 (Texas close-out): one read status per county. A county
        # is COMPLETE only when every request succeeded, every item parsed,
        # and every sale date's paging ended on the site's own end signal
        # (see _realauction_page_end); EMPTY only when the calendar or the
        # waiting list positively shows nothing. Anything else closes nothing.
        failures: list[str] = []
        parse_problems: list[str] = []
        truncations: list[str] = []
        empty_dates = 0

        def _get(url: str, extra_headers: dict | None = None) -> str | None:
            req = urllib.request.Request(url, headers={"User-Agent": REALAUCTION_USER_AGENT, **(extra_headers or {})})
            try:
                with opener.open(req, timeout=25) as resp:
                    return resp.read().decode("utf-8", errors="replace")
            except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError) as exc:
                print(f"harvest_realauction: {county_name} request failed ({url}): {exc}", file=sys.stderr)
                failures.append(url)
                return None

        # Walk the current month plus the next 2, same 3-month lookahead
        # harvest_all_counties.ps1 uses, for the same reason: the calendar
        # page only ever shows the currently-displayed month.
        dates: list[str] = []
        for month_offset in range(3):
            total_month = now.month - 1 + month_offset
            year = now.year + total_month // 12
            month = total_month % 12 + 1
            ts_literal = f"{{ts '{year:04d}-{month:02d}-01 00:00:00'}}"
            cal_url = f"https://{host}/index.cfm?zaction=user&zmethod=calendar&selCalDate=" + urllib.parse.quote(ts_literal, safe="")
            html = _get(cal_url)
            if html is None:
                continue
            found = re.findall(r"CALSELT[^>]*dayid=['\"](\d{2}/\d{2}/\d{4})['\"]", html)
            if not found and "CALBOX" not in html:
                # Not a calendar page at all (a login wall, an error page):
                # "no sale days" cannot be read from it.
                parse_problems.append(f"calendar month {month_offset} carried no calendar")
            dates.extend(found)
        dates = sorted(set(dates))
        # A sale day already past (earlier in the current month) is not read:
        # its items sit in the Closed / Canceled area, never on the Waiting
        # list, so it can only ever read "0 properties" (measured 2026-11-03
        # on Atascosa, Llano, Orange, Victoria). Today's sale day is still read.
        past_dates = [d for d in dates if (_realauction_date_to_iso(d) or "") < now.strftime("%Y-%m-%d")]
        dates = [d for d in dates if d not in past_dates]

        county_kept = 0
        no_dates = not dates
        for date in dates:
            preview_url = f"https://{host}/index.cfm?zaction=AUCTION&zmethod=PREVIEW&AuctionDate={date}"
            calendar_referer_url = f"https://{host}/index.cfm?zaction=USER&zmethod=CALENDAR"
            if _get(preview_url, {"Referer": calendar_referer_url}) is None:
                continue

            for page in range(REALAUCTION_MAX_PAGES):
                # The site's own pager (scripts/realauction_results.py, measured):
                # page 0 is PageDir=0&doR=1; the NEXT page is PageDir=1&doR=0.
                # doR=1 re-reads the first page - asking PageDir=N&doR=1 (this
                # function before 2026-10-26) returned the first ten items
                # again, so every sale date stopped at ten properties. With
                # bypassPage=1 the server also ignores PageDir (measured on the
                # Florida hosts, run 40380815661), so the next page sends
                # bypassPage=0 exactly as the site's own changePage() does.
                update_url = (
                    f"https://{host}/index.cfm?zaction=AUCTION&Zmethod=UPDATE&FNC=LOAD"
                    + ("&AREA=W&PageDir=0&doR=1&bypassPage=1" if page == 0
                       else "&AREA=W&PageDir=1&doR=0&bypassPage=0")
                    + "&test=1"
                )
                txt = _get(
                    update_url,
                    {
                        "Accept": "application/json, text/javascript, */*; q=0.01",
                        "X-Requested-With": "XMLHttpRequest",
                        "Referer": preview_url,
                    },
                )
                if txt is None:
                    break
                blocks = txt.split("AITEM_")[1:] if "AITEM_" in txt else []
                if not blocks:
                    if not _realauction_is_area_response(txt):
                        parse_problems.append(f"{date} page {page}: not a listing response")
                    elif page == 0:
                        empty_dates += 1
                    break

                new_on_page = 0
                for block in blocks:
                    fields_found = {label: _realauction_get_field(block, label) for label in REALAUCTION_FIELD_LABELS}
                    account_number = fields_found["Account Number"]
                    if not account_number:
                        parse_problems.append(f"{date} page {page}: an item without an Account Number")
                        continue
                    key = (county_name, account_number)
                    if key in seen_keys:
                        continue
                    seen_keys.add(key)
                    new_on_page += 1

                    rows.append(
                        TexasSaleRow(
                            account_number=account_number,
                            county=county_name,
                            auction_date=_realauction_date_to_iso(date),
                            min_bid=_realauction_to_float(fields_found["Est. Min. Bid"]),
                            cad_market_value=_realauction_to_float(fields_found["Adjudged Value"]),
                            legal_description=None,  # not published in this feed - see docstring
                            address=fields_found["Property Address"],
                            cause_number=fields_found["Cause Number"],
                            source="auction",  # every row here has a scheduled AuctionDate - see docstring
                            harvester_source="tx_realauction",
                            # Phase 72: the sale-date preview page this loop fetched
                            # a few lines up - the page this row was read from, and
                            # the same URL template Florida stores as url_auction.
                            # It is the SALE EVENT for this county and date, not a
                            # per-property page, hence kind 'sale'.
                            auction_url=preview_url,
                            auction_url_kind="sale",
                        )
                    )
                    county_kept += 1

                    if limit is not None and len(rows) >= limit:
                        limited = True
                        break
                if limited:
                    break
                if len(blocks) < REALAUCTION_PAGE_SIZE:
                    break  # a short page is the list's last page
                if new_on_page == 0:
                    # A full page of items already read. Past the end the
                    # pager repeats the last page, so a list of exactly
                    # 10*N items ends this way too: ask the site's own status
                    # refresh how many pages the Waiting list has. Only when
                    # that count equals the pages already read is this the
                    # list's end; otherwise more items may exist unread.
                    ids = _realauction_rlist(txt)
                    max_pages = None
                    if ids:
                        refresh = _get(
                            f"https://{host}/index.cfm?zaction=AUCTION&ZMETHOD=UPDATE&FNC=UPDATE&ref={ids}",
                            {
                                "Accept": "application/json, text/javascript, */*; q=0.01",
                                "X-Requested-With": "XMLHttpRequest",
                                "Referer": preview_url,
                            },
                        )
                        max_pages = _realauction_waiting_pages(refresh)
                    if max_pages is None or max_pages != page:
                        truncations.append(f"{date} page {page} repeated a full page"
                                           + (f" (site reports {max_pages} page(s))" if max_pages is not None else ""))
                    break
                time.sleep(0.2)  # polite pacing between pages, same rationale as harvest_lgbs()
            else:
                truncations.append(f"{date}: page limit {REALAUCTION_MAX_PAGES} reached")
            if limited:
                break

        entry = {"source_id": "tx_realauction", "county": county_name, "row_count": county_kept,
                 "sale_dates": len(dates), "past_sale_dates": len(past_dates),
                 "transport_ok": not failures, "parse_ok": not parse_problems}
        if failures:
            entry.update(status="FAILED", error_category="TRANSPORT_REQUEST_FAILED",
                         reason=f"{len(failures)} request(s) failed")
        elif parse_problems or truncations or limited:
            entry.update(status="INCOMPLETE",
                         reason="; ".join((parse_problems + truncations)[:3]) or "walk cut short by a row limit")
        elif county_kept:
            entry.update(status="COMPLETE", reason="calendar and every sale date's waiting list read to the list's end")
        else:
            entry.update(status="EMPTY",
                         empty_signal=("calendar lists no upcoming sale day in the next 3 months" if not dates
                                       else f"waiting list empty on all {len(dates)} sale date(s)"),
                         reason="every request succeeded")
        county_entries.append(entry)

        if no_dates:
            # With the read status and its reason (audit 2026-10-28 B42: one
            # county read INCOMPLETE every run and no line said which).
            print(f"harvest_realauction: {county_name} - no upcoming auction days in the next 3 months"
                  + (f" ({len(past_dates)} earlier this month, not read)" if past_dates else "")
                  + f", read {entry['status']}"
                  + (f" ({entry.get('reason')})" if entry["status"] != "EMPTY" else ""), file=sys.stderr)
        if county_kept:
            counties_with_matches += 1
            print(f"harvest_realauction: {county_name} - {county_kept} properties across {len(dates)} sale date(s), "
                  f"read {entry['status']}", file=sys.stderr)
        elif dates:
            # CONFIRMED LIVE 2026-09-14 (first real workflow_dispatch run):
            # this branch was previously silent - a county whose calendar
            # DID have scheduled dates but whose AJAX pages produced zero
            # rows printed nothing at all. Every county gets exactly one
            # terminal line, now with its read status.
            print(
                f"harvest_realauction: {county_name} - {len(dates)} sale date(s) found but 0 properties "
                f"parsed, read {entry['status']} ({empty_dates} date(s) with an empty waiting list)",
                file=sys.stderr,
            )
        if limited:
            break

    if stats is not None:
        complete = bool(county_entries) and not limited and all(
            e["status"] in ("COMPLETE", "EMPTY") for e in county_entries)
        stats.update({
            "complete": complete,
            "limited": limited,
            "counties_read": len(county_entries),
            "county_entries": county_entries,
        })
    print(
        f"harvest_realauction: kept {len(rows)} TX rows across {counties_with_matches}/{len(counties)} counties with matches",
        file=sys.stderr,
    )
    return rows


def harvest_govease(county_slugs: list[str] | None = None, limit: int | None = None,
                    stats: dict | None = None) -> list[TexasSaleRow]:
    """GovEase's Texas online tax-deed auctions (liveauctions.govease.com):
    the county picker lists the Texas counties, each county's browse table
    (server-rendered, 50 a page) lists the parcels, each parcel page carries
    the cause, legal description and adjudged value. Implemented 2026-10-26
    under the owner's decision of that date (robots.txt 'Disallow: /' risk
    accepted). See harvesters/texas_vendors.py."""
    return _vendor_rows(_texas_vendors().harvest_govease(stats=stats, limit=limit, county_slugs=county_slugs))


# Vendors found during this session's research but not yet scoped into
# Step 1 - listed here so they're visible rather than silently dropped.
# Each would need the same live-reconnaissance pass as the three above
# before a harvest_*() stub is even worth writing.
UNSCOPED_CANDIDATE_VENDORS = {
    "ctsa": "countytaxsaleapp.org - County Tax Sale App, paywalled; stays BLOCKED (never logged into or bypassed)",
    "texascg": "texascg.com - Texas Capital Group property lists that PBFCM's resale page links to for some cities; not inspected",
}


SOURCES = {
    "tx_pbfcm": harvest_pbfcm,
    "tx_mvba": harvest_mvba,
    "tx_lgbs": harvest_lgbs,
    "tx_realauction": harvest_realauction,
    "tx_govease": harvest_govease,
}


def main() -> None:
    """Run every implemented harvest_*() function and write the combined
    result to out/harvest_texas.json, the file
    scripts/sync-texas-to-supabase.py and .github/workflows/harvest-and-sync.yml's
    `texas` job both expect.

    UPDATED 2026-09-14 (Phase 10A - Commercial Source Governance
    Infrastructure): before calling ANY harvest_*() function, this loop now
    checks harvesters/governance's ingestion gate for that vendor's
    source_id (the same string already used as `harvester_source`, e.g.
    'tx_pbfcm'). A source whose registry status is LEGAL_REVIEW_REQUIRED,
    BLOCKED, DISABLED, or TERMS_CHANGED is skipped WITHOUT calling its
    harvest_*() function at all - this is a strictly additive safety net,
    not a behavior change for any currently-working vendor:
      - tx_lgbs and tx_realauction are both registered APPROVED (reflecting
        their existing, already-shipped, already-verified production
        status - see harvesters/governance/registry.py's own notes on each
        entry), so the gate passes and both run exactly as before. Neither
        harvest_lgbs() nor harvest_realauction() was modified by this phase.
      - tx_pbfcm and tx_govease are both registered BLOCKED (per
        claude/pbfcm-source-reconnaissance-blocked.md and
        claude/govease-source-onboarding-blocked.md) - previously these
        were "called, then caught a NotImplementedError"; now they are
        skipped by the gate before ever being called. The net effect for
        this run's output is identical (both are skipped either way), but
        the gate is now the reason, and it would ALSO catch these two
        sources the moment someone fills in their still-stubbed bodies
        without separately re-reading the blocked-vendor docs - the
        NotImplementedError stub and the gate are two independent layers,
        deliberately redundant.
    Harris County (tx_hctax) is registered LEGAL_REVIEW_REQUIRED and has no
    entry in SOURCES below at all (no harvest_hctax() exists yet) - the
    gate has nothing to check it against in this loop; its registry entry
    exists so the source is representable, per Phase 10A Step 10.
    """
    import inspect
    import json
    from dataclasses import asdict
    from datetime import datetime, timezone

    from governance.gate import check_ingestion_gate
    # The permission decision is always loaded as harvesters.governance.permissions
    # (one module, one permission set per process, whichever way this file was run).
    _repo = str(Path(__file__).resolve().parents[1])
    if _repo not in sys.path:
        sys.path.insert(0, _repo)
    from harvesters.governance import permissions as PERM

    out_dir = HERE / "../out"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "harvest_texas.json"

    # Phase 12 (Production Provenance & Data Lineage Integration): one
    # retrieval timestamp for this entire run - every row harvested below
    # genuinely was retrieved within this one process invocation, so a
    # single shared retrieved_at is an accurate record of the actual
    # retrieval event, not an approximation. Provenance.retrieved_at is
    # documented as "set once, at RAW/NORMALIZED, never updated by
    # advance()/derive()" (docs/data-provenance.md) - this is that value.
    retrieved_at = datetime.now(timezone.utc).isoformat()

    all_rows: list[TexasSaleRow] = []
    rows_by_source: dict[str, int] = {}
    status_by_source: dict[str, dict] = {}
    county_entries: list[dict] = []
    for name, fn in SOURCES.items():
        decision = check_ingestion_gate(name)
        if not decision.allowed:
            print(f"main: skipping {name} - ingestion gate rejected it ({decision.reason})", file=sys.stderr)
            continue
        # 2026-10-12: a recorded per-operation permission is required as well
        # (data/source_permissions.csv). Denied -> the vendor is never called.
        permission = PERM.authorize(name, "fetch", state="TX")
        if not permission.allowed:
            print(f"main: skipping {name} - no fetch permission [{permission.reason_code}] {permission.reason}", file=sys.stderr)
            status_by_source[name] = {"status": "PERMISSION_DENIED", "reason_code": permission.reason_code}
            continue

        source_stats: dict = {}
        try:
            # Only harvest_lgbs() reports completeness today (Phase 57); the
            # others take no `stats` argument and are called unchanged. A
            # source that reports nothing is recorded as "unknown", never as
            # "complete" - absence of a signal is not a clean bill of health,
            # the same rule the FL deed/certificate status files already use.
            if "stats" in inspect.signature(fn).parameters:
                vendor_rows = fn(stats=source_stats)
            else:
                vendor_rows = fn()
        except NotImplementedError as exc:
            # Still possible even for a gate-approved source: a source can
            # be legally APPROVED while its harvester remains an
            # unfinished architectural stub. Kept as a second safety net,
            # unchanged from the pre-Phase-10A behavior.
            print(f"main: skipping {name} - {exc}", file=sys.stderr)
            continue
        except Exception as exc:  # noqa: BLE001 - deliberate, see Phase 14A note below
            # Phase 14A (Customer-Safety Hardening): harvest_lgbs()/
            # harvest_realauction() already catch every NETWORK failure
            # internally (urllib.error.URLError/HTTPError/TimeoutError, on
            # a per-page/per-request basis - see each function's own try/
            # except), so this branch is deliberately for everything else:
            # an unexpected response shape, a parsing bug, or any other
            # non-network exception a future vendor change could trigger.
            # Before this fix, an uncaught exception here would propagate
            # out of this loop entirely, meaning tx_lgbs failing would
            # silently prevent tx_realauction from ever running too (dict
            # insertion order runs lgbs before realauction - see SOURCES
            # above) AND prevent out/harvest_texas.json from being written
            # at all, since that write happens after this whole loop -
            # confirmed by tracing this function's control flow, not
            # assumed. This is exactly the vendor-failure-isolation gap
            # docs/phase-14a-customer-safety-hardening.md's freshness audit
            # names as a precondition for ever safely moving Texas off
            # workflow_dispatch-only scheduling: one vendor's future,
            # unanticipated breakage must never silently zero out the
            # other vendor's otherwise-healthy data for that run. Isolating
            # it here does not change today's behavior for either
            # currently-working vendor (both have run clean; this is
            # defense-in-depth for a failure mode that hasn't happened
            # yet, the same "additive, not a behavior change" discipline
            # Phase 10A's own gate check above used).
            print(f"main: {name} raised an unexpected (non-network) error - continuing with remaining sources: {exc}", file=sys.stderr)
            continue
        completeness = source_stats.get("complete")
        label = {True: "COMPLETE", False: "INCOMPLETE", None: "completeness-unknown"}[completeness]
        print(
            f"main: {name} produced {len(vendor_rows)} rows, walk {label} ({decision.reason})",
            file=sys.stderr,
        )
        all_rows.extend(vendor_rows)
        rows_by_source[name] = rows_by_source.get(name, 0) + len(vendor_rows)
        # 2026-10-26: one read status per (source, county) - what
        # scripts/texas_closeout.py may close against. LGBS is one statewide
        # feed (lgbs_county_entries); RealAuction reads each county itself.
        if name == "tx_lgbs":
            county_entries.extend(lgbs_county_entries(source_stats, texas_counties()))
        else:
            county_entries.extend(e for e in source_stats.get("county_entries") or [] if isinstance(e, dict))
        status_by_source[name] = {
            "rows": len(vendor_rows),
            "complete": completeness,
            **{k: v for k, v in source_stats.items() if k not in ("complete", "county_entries")},
        }

    out_path.write_text(json.dumps([asdict(r) for r in all_rows], indent=2))
    print(f"main: wrote {len(all_rows)} total TX rows to {out_path}", file=sys.stderr)

    # Phase 57. A sibling status file, deliberately NOT folded into
    # harvest_texas.json - that file's shape is the sync script's input
    # contract and is left untouched. This mirrors the status files the
    # Florida deed and certificate harvesters already write, and exists for
    # the same reason: a short harvest and a truncated harvest look
    # identical in the row file, and only one of them means "we do not know
    # what we missed".
    #
    # 2026-10-26: `counties` holds one entry per (source_id, county) read -
    # COMPLETE / EMPTY / INCOMPLETE / FAILED - and is what
    # scripts/texas_closeout.py reads (through harvesters/ledgers/health.py)
    # to close rows a COMPLETE / EMPTY read no longer lists. A source that
    # did not run (gate, permission, exception) has no entries: its rows are
    # never closed by this run.
    status_path = out_dir / "harvest_texas_status.json"
    status_path.write_text(
        json.dumps(
            {"retrieved_at": retrieved_at, "sources": status_by_source, "counties": county_entries},
            indent=2, sort_keys=True,
        )
    )
    by_status: dict[str, int] = {}
    for e in county_entries:
        key = f"{e.get('source_id')}:{e.get('status')}"
        by_status[key] = by_status.get(key, 0) + 1
    print(f"main: county read status {dict(sorted(by_status.items()))}", file=sys.stderr)
    incomplete = [n for n, st in status_by_source.items() if st.get("complete") is False]
    if incomplete:
        print(
            f"main: WARNING - {len(incomplete)} source(s) returned an INCOMPLETE walk: "
            f"{', '.join(incomplete)}. Row counts for those sources are a floor, not a total.",
            file=sys.stderr,
        )

    # Phase 12: log one Provenance summary line per source actually
    # harvested this run - not one object per row (see
    # build_row_provenance()'s own docstring for why per-row Provenance is
    # built downstream, in scripts/sync-texas-to-supabase.py, rather than
    # here: every row from the same source in the same run shares
    # identical lineage metadata, so a per-source summary here is a
    # complete, non-redundant audit record of this harvest event, without
    # constructing and immediately discarding thousands of duplicate
    # objects). Ephemeral - printed for audit purposes only, never written
    # to out/harvest_texas.json or Supabase (see Phase 12 Step 19/6 - no
    # schema/file-shape change).
    for name, count in rows_by_source.items():
        prov = build_row_provenance(name, retrieved_at=retrieved_at)
        print(
            f"main: provenance - {count} row(s) from '{name}' @ stage={prov.stage.value}, "
            f"source_url={prov.source_url!r}, restrictions={[r.value for r in prov.restrictions]}, "
            f"retrieved_at={prov.retrieved_at}",
            file=sys.stderr,
        )


if __name__ == "__main__":
    main()
