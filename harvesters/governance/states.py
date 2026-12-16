"""Supported states for the OTC / LAFT / struck-off framework.

Until 2026-09-29 the framework hard-coded "FL" and "TX" in four places
(`OtcRecord.validate()`, `county_source_registry.validate_row()`,
`scripts/laft_lifecycle.py`, `scripts/sanity_check_laft.ps1`). This module
is the one place a state is declared, so that a future, DIRECTLY VERIFIED
state is added by configuration rather than by editing each of those.

Registering a state here does NOT activate it. It makes the state
structurally acceptable to the model, the registry validator and the
lifecycle script - nothing more. A row for a registered state still needs
a PRODUCTION_VERIFIED registry entry, an approved governance status, a
named harvester and a source-of-record URL before `otc.gate.evaluate_source`
lets anything run, and the production `properties` table still has to be
able to hold the row's inventory type and amount kind (see
`DB_SUPPORTED_*` in county_source_registry / otc.model).

FL, TX and (2026-09-30) LA are the production states. AL (Alabama, 2026-09-29) is
registered as a NON-production state so the model, the registry and the
adapters can REPRESENT its inventory concept; it cannot run anywhere until
every ACTIVATION_REQUIREMENTS item is satisfied in a reviewed commit (see
`is_activated`). Tests register hypothetical states through `registered()`
and unregister them again. There is no environment-variable or file-based
override on purpose: a state enters this list through a reviewed commit.
"""
from __future__ import annotations

import re
from contextlib import contextmanager
from dataclasses import dataclass
from enum import Enum

STATE_CODE_RE = re.compile(r"^[A-Z]{2}$")


class PublishingUnit(str, Enum):
    """The kind of government unit a source row describes. FL and TX
    inventories are published per county; the 50-state audit found parish
    (LA), borough (AK), municipal (New England) and statewide (AR, MS, AL,
    WV) publishers."""
    COUNTY = "COUNTY"
    PARISH = "PARISH"
    BOROUGH = "BOROUGH"
    MUNICIPALITY = "MUNICIPALITY"
    STATE = "STATE"


# The `county` value a STATE-level registry row / harvester status entry
# carries: the whole state is the unit, so there is no county to name.
STATEWIDE_UNIT = "STATEWIDE"

# What must be established, each in a reviewed commit, before a state's rows
# may exist in production (the state activation gate). A production state
# satisfies all of them by definition; a registered non-production state
# lists what it has, and `activation_blockers()` names the rest.
ACTIVATION_REQUIREMENTS = (
    "source_of_record_identified",        # the authoritative publisher and its page/document
    "live_source_verified",               # fetched and read directly, not a search snippet
    "publishing_unit_coverage_established",  # which units (state / counties / ...) the source covers
    "identifier_format_established",      # the identifier's real shape, from the source itself
    "inventory_semantics_established",    # what "available" / "sold" / "redeemed" mean there
    "purchase_path_established",          # property link vs application page vs none
    "amount_semantics_established",       # what any published figure IS (or that none is)
    "parser_fixture_validated",           # a fixture taken from the real source parses deterministically
    "governance_approved",                # terms reviewed; registry governance_status APPROVED
    "production_registry_authorized",     # an explicit decision to add the PRODUCTION_VERIFIED row
)


@dataclass(frozen=True)
class StateConfig:
    code: str                                   # "FL"
    name: str                                   # "Florida"
    publishing_units: tuple[str, ...]           # PublishingUnit values this state's sources may use
    # Inventory types a PRODUCTION_VERIFIED registry row may carry ("" =
    # unclassified allowed). FL rows are always the statutory fixed-price
    # list; TX rows are struck-off / future-resale or unclassified.
    production_inventory_types: frozenset[str]
    # What scripts/laft_lifecycle.py stamps on observed rows (None = the
    # lifecycle never asserts an inventory type for this state).
    lifecycle_inventory_type: str | None
    production: bool                            # rows may exist in public.properties today
    # Why the lifecycle may assert that type - written into otc_provenance
    # so a row says where its classification came from. Required whenever
    # lifecycle_inventory_type is set.
    lifecycle_inventory_basis: str | None = None
    # ACTIVATION_REQUIREMENTS this state has satisfied. A production state
    # must satisfy all of them; a non-production state may satisfy some.
    activation: frozenset[str] = frozenset()

    def __post_init__(self) -> None:
        if not STATE_CODE_RE.match(self.code):
            raise ValueError(f"state code must be two capital letters: {self.code!r}")
        if not self.name.strip():
            raise ValueError("state name required")
        units = {u.value for u in PublishingUnit}
        for u in self.publishing_units:
            if u not in units:
                raise ValueError(f"unknown publishing unit {u!r}")
        if not self.publishing_units:
            raise ValueError("at least one publishing unit required")
        if (self.lifecycle_inventory_type is None) != (self.lifecycle_inventory_basis is None):
            raise ValueError("lifecycle_inventory_type and lifecycle_inventory_basis go together")
        unknown = set(self.activation) - set(ACTIVATION_REQUIREMENTS)
        if unknown:
            raise ValueError(f"unknown activation requirement(s): {sorted(unknown)}")
        if self.production and set(self.activation) != set(ACTIVATION_REQUIREMENTS):
            raise ValueError(f"{self.code}: a production state must satisfy every activation requirement")

    @property
    def activated(self) -> bool:
        return self.production and set(ACTIVATION_REQUIREMENTS) <= set(self.activation)


_STATES: dict[str, StateConfig] = {}


def _register(cfg: StateConfig) -> StateConfig:
    _STATES[cfg.code] = cfg
    return cfg


ALL_REQUIREMENTS = frozenset(ACTIVATION_REQUIREMENTS)

FL = _register(StateConfig(
    code="FL", name="Florida", publishing_units=(PublishingUnit.COUNTY.value,),
    production_inventory_types=frozenset({"POST_SALE_FIXED_PRICE"}),
    lifecycle_inventory_type="POST_SALE_FIXED_PRICE", production=True,
    lifecycle_inventory_basis="harvester constant (F.S. 197.502(7) Lands Available list)",
    activation=ALL_REQUIREMENTS))
TX = _register(StateConfig(
    code="TX", name="Texas", publishing_units=(PublishingUnit.COUNTY.value,),
    production_inventory_types=frozenset({"", "STRUCK_OFF_HELD_IN_TRUST", "FUTURE_RESALE"}),
    lifecycle_inventory_type=None, production=True, activation=ALL_REQUIREMENTS))
# Alabama: registered below with its evidence (activated 2026-12-07).

# Arkansas (2026-09-30): the Commissioner of State Lands' Post Auction
# Sales List - parcels certified to the State that did not sell at the
# initial public auction, offered per county, bid through the State's own
# online auction. Search-index evidence only (harvesters/otc/adapters/
# arkansas.py COSL_EVIDENCE); registered, NOT production, no requirement
# satisfied.
AR = _register(StateConfig(
    code="AR", name="Arkansas", publishing_units=(PublishingUnit.STATE.value, PublishingUnit.COUNTY.value),
    production_inventory_types=frozenset({"POST_SALE"}),
    lifecycle_inventory_type="POST_SALE",
    lifecycle_inventory_basis="COSL: 'Post Auction Sales List' - parcels not sold at the initial public auction, offered by "
                              "the State (search-index evidence 2026-09-30, harvesters/otc/adapters/arkansas.py COSL_EVIDENCE)",
    production=False, activation=frozenset()))
# Louisiana (2026-09-30): adjudicated property - property adjudicated to a
# parish or municipality after no one bought it at the tax sale. The source
# is East Baton Rouge's open-data dataset (harvesters/otc/adapters/
# louisiana.py EBR_EVIDENCE). ACTIVATED 2026-09-30 (state-expansion sprint):
# every requirement below was established from the LIVE source (manual
# evidence runs 36752875012 / 36753767965, docs/state-expansion.md) and the
# owner approved publication of the dated list. Coverage is ONE parish.
LA = _register(StateConfig(
    code="LA", name="Louisiana", publishing_units=(PublishingUnit.PARISH.value, PublishingUnit.MUNICIPALITY.value),
    # + POST_SALE (2026-12-16): the New Orleans Redevelopment Authority's own inventory (la_nora_uncommitted).
    production_inventory_types=frozenset({"ADJUDICATED_PROPERTY", "POST_SALE"}),
    lifecycle_inventory_type="ADJUDICATED_PROPERTY",
    lifecycle_inventory_basis="East Baton Rouge open data: 'If no one buys the property at the tax sale, the property will then be "
                              "adjudicated to the Parish of East Baton Rouge in compliance with the laws of the State of Louisiana' "
                              "(dataset a4h4-zi7e description, read live 2026-09-30)",
    production=True, activation=ALL_REQUIREMENTS))


# ---- Six-state expansion (2026-10-01) -------------------------------------
# Each source below was read LIVE by the manual evidence job (runs
# 36778382226, 36779189506, 36780071129 and pass 4, 2026-09-30) and approved
# for publication by the owner on 2026-09-30 knowing no explicit reuse
# licence is published (docs/six-state-expansion.md). The per-source
# configurations are harvesters/otc/adapters/expansion.py; the per-state
# requirement evidence is EXPANSION_EVIDENCE below. Their inventory is
# AUCTIONS (MI, WY, SC, WI) or LIENS & CERTIFICATES (CO) - no AVAILABLE
# inventory type is asserted for any of them.
EXPANSION_EVIDENCE: dict[str, dict[str, str]] = {}


def _expansion(code: str, name: str, source_of_record: str, coverage: str, identifier: str, semantics: str,
               purchase: str, amount: str) -> StateConfig:
    EXPANSION_EVIDENCE[code] = {
        "source_of_record_identified": source_of_record,
        "live_source_verified": "read by the manual evidence job (job=evidence, evidence_scope=expansion), runs 36778382226 / "
                                "36779189506 / 36780071129 / pass 4, 2026-09-30",
        "publishing_unit_coverage_established": coverage,
        "identifier_format_established": identifier,
        "inventory_semantics_established": semantics,
        "purchase_path_established": purchase,
        "amount_semantics_established": amount,
        "parser_fixture_validated": "tests/python/fixtures/expansion/ carries the LIVE column names verbatim with synthetic "
                                    "values in the live shapes; the shared adapter parses it deterministically",
        "governance_approved": "owner publication decision 2026-09-30 (no explicit reuse licence published by the source)",
        "production_registry_authorized": "owner decision 2026-09-30 (docs/six-state-expansion.md)",
    }
    # AVAILABLE implementation sprint (2026-10-02): MI (Detroit / Oceana land
    # banks) and SC (Horry / Georgetown Forfeited Land Commissions) also carry
    # AVAILABLE sources - government-held property offered without a fixed
    # price (POST_SALE, storable since migration 020).
    # WI: Sauk County tax-foreclosed land offered by Offer to Purchase (2026-12-01).
    types = frozenset({"", "POST_SALE"}) if code in ("MI", "SC", "WI") else frozenset({""})
    return _register(StateConfig(code=code, name=name, publishing_units=(PublishingUnit.COUNTY.value,),
                                 production_inventory_types=types, lifecycle_inventory_type=None,
                                 production=True, activation=ALL_REQUIREMENTS))


MI = _expansion("MI", "Michigan",
                "Eaton County Treasurer 'For Sale 2026' layer and Lenawee County '2026 Tax Sale' layer (county ArcGIS items)",
                "two counties (Eaton, Lenawee); the other 81 are not covered",
                "the layers' own parcel attributes: Eaton lparcel (shapes 999-999-999-999-99 / 99-99-99-99-999-999), Lenawee TAXID",
                "parcels offered at the county treasurer's foreclosure / tax sale auction; Eaton publishes its own 'Has Been Sold' flag",
                "no purchase link on the layer; the auction itself is the path",
                "MinBid / minbid = the published minimum bid (OPENING_BID)")
WY = _expansion("WY", "Wyoming",
                "Albany County Treasurer '2026 tax sale properties, 1st list' layer",
                "one county (Albany); the other 22 are not covered",
                "the layer's accountno (case) and pidn (parcel) attributes",
                "parcels on the Treasurer's 2026 tax sale list - a lien sale; no certificate exists before the sale (AUCTIONS)",
                "no purchase link on the layer",
                "TOTAL has no alias saying what it totals -> PUBLISHED_AMOUNT_KIND_UNSPECIFIED, never called a bid")
SC = _expansion("SC", "South Carolina",
                "York County 'Tax Sale Properties 2026 View' layer",
                "one county (York); the other 45 are not covered",
                "the layer's TAXMAPID ('Tax Parcel ID') attribute",
                "parcels on the county's tax sale property list (AUCTIONS)",
                "no purchase link on the layer",
                "no amount published -> NOT_PUBLISHED")
CO = _expansion("CO", "Colorado",
                "Morgan County Treasurer 'County Held Tax Lien Sale Certificates' page",
                "one county (Morgan); the other 63 are not covered",
                "CERT # (shape 9999-99999) is the record id; ACCT # (shape A999999) the county account",
                "county-held tax lien sale certificates, which 'may be purchased ... for the amount shown' (LIENS & CERTIFICATES)",
                "buy from the Morgan County Treasurer (the page's own words); no online purchase link",
                "'Purchase Amount to <date>' = the fixed purchase amount good to the date in the header (FIXED_PURCHASE_PRICE)")
WI = _expansion("WI", "Wisconsin",
                "Green County 'Current Tax Deed Sales' page (Current/Upcoming Sales and Previous Sales tables)",
                "one county (Green); the other 71 are not covered",
                "Tax Parcel Number (shapes 99999 9999 9999 / 99-999 9999.9999)",
                "county tax-deed sales by sealed bid; the Previous Sales table publishes completed sales with a Sale Price",
                "sealed bid form to the County Clerk (page); no online purchase link",
                "Minimum Bid Amount = the published minimum bid (OPENING_BID); Sale Price = a published result")

# ---- AVAILABLE expansion (2026-10-04): MO, OK, PA, MN ----------------------
# One county AVAILABLE source each, read value-free by the AVAILABLE-five
# evidence passes (harvesters/otc/adapters/expansion.py,
# docs/available-expansion-2026-10.md). Activation here makes the state
# COLLECTABLE; customer publication stays per source (scripts/source_publication.py):
# each was UNREVIEWED until the owner's 2026-10-26 decision published them, legal
# review pending (docs/publish-all-sources.md). Mississippi was evaluated
# and deferred (no deterministic public source of record).
def _available_expansion(code: str, name: str, source_of_record: str, coverage: str, identifier: str, semantics: str,
                         purchase: str, amount: str, units: tuple[str, ...] = (PublishingUnit.COUNTY.value,),
                         **evidence: str) -> StateConfig:
    EXPANSION_EVIDENCE[code] = {
        "source_of_record_identified": source_of_record,
        "live_source_verified": "read by the AVAILABLE-five evidence passes (capture_state_sources.py --available-five / -2 / "
                                "-3), runs 37203515518 / 37203652975 / 37203694092 / 37203843581, 2026-10-04, value-free",
        "publishing_unit_coverage_established": coverage,
        "identifier_format_established": identifier,
        "inventory_semantics_established": semantics,
        "purchase_path_established": purchase,
        "amount_semantics_established": amount,
        "parser_fixture_validated": "tests/python/fixtures/available_five/ carries the LIVE column names verbatim with synthetic "
                                    "values in the live shapes; the shared adapter parses it deterministically. Live parser "
                                    "validation (harvest only, no database): run 37204541253, every source COMPLETE",
        "governance_approved": "owner publication decision 2026-10-26: customer-published, legal review pending (no reuse "
                              "licence assumed or published; an internal risk acceptance, docs/publish-all-sources.md)",
        "production_registry_authorized": "owner instruction 2026-10-04 to build and register these AVAILABLE sources for admin "
                                          "collection; merging the PR is the decision",
    }
    EXPANSION_EVIDENCE[code].update(evidence)
    return _register(StateConfig(code=code, name=name, publishing_units=units,
                                 production_inventory_types=frozenset({"", "POST_SALE"}), lifecycle_inventory_type=None,
                                 production=True, activation=ALL_REQUIREMENTS))


MO = _available_expansion(
    "MO", "Missouri",
    "St. Louis Land Reutilization Authority inventory CSV (City of St. Louis open data, dataset 30)",
    "one unit (the independent City of St. Louis); the other 114 counties are not covered",
    "ParcelId: the City's 11-digit parcel number (10,345 distinct in 10,348 rows)",
    "the source's own Parcel_Status: 'Available' (offered) vs 'Unavailable'; only 'Available' is read",
    "no purchase link per row; the LRA's own offer process (not captured yet)",
    "no amount column -> NOT_PUBLISHED")
OK = _available_expansion(
    "OK", "Oklahoma",
    "Oklahoma County Treasurer 'County Owned Property' list (docs.oklahomacounty.org)",
    "one county (Oklahoma); the other 76 are not covered",
    "Parcel_No (shape 9999-99-999-9999)",
    "'Once the County owns these properties, they can be purchased by the public through a bidding process' - every row offered",
    "the Treasurer's bid form (PDF, offline)",
    "'Suggested Initial Bid Amount' -> PUBLISHED_AMOUNT_KIND_UNSPECIFIED (a suggestion, never a minimum or price)")
PA = _available_expansion(
    "PA", "Pennsylvania",
    "Fayette County Tax Claim Bureau repository list (PDF 'Repository Update 10-7-2025')",
    "one county (Fayette); the other 66 are not covered",
    "PARCEL (shape 99-99-9999 with optional -9999 segments)",
    "repository of unsold properties, bids opened monthly; a row with 'Bid Received' is pending and not read as offered",
    "sealed bid to the Tax Claim Bureau; no form URL verified",
    "'Min. Bid' -> OPENING_BID",
    # The City of Pittsburgh publishes its own city-owned property portal (2026-10-26): a municipal publisher.
    units=(PublishingUnit.COUNTY.value, PublishingUnit.MUNICIPALITY.value))
MN = _available_expansion(
    "MN", "Minnesota",
    "Ramsey County Tax Forfeited Land public layer (maps.co.ramsey.mn.us)",
    "one county (Ramsey); the other 86 are not covered",
    "PIN: the county's 12-digit parcel id",
    "the layer's own Status: only 'Available for purchase' (over the counter) is read",
    "over the counter at the county (no purchase link on the layer)",
    "MinimumBid -> OPENING_BID")

# Tennessee (2026-10-08): the Shelby County Land Bank's ePropertyPlus portal,
# read value-free by `job=evidence`, `evidence_scope=tn_shelby`
# (scripts/capture_tn_shelby.py). The statewide survey (docs/tennessee-survey.md)
# ranks the other counties' sources; only Shelby is built.
TN = _available_expansion(
    "TN", "Tennessee",
    "Shelby County Land Bank inventory on its ePropertyPlus portal (public-sctn.epropertyplus.com), linked from the "
    "Land Bank's own site",
    "one county (Shelby); the other 94 are not covered",
    "parcelNumber: the county's 14-character parcel id (12,884 distinct in 12,884 rows)",
    "the portal's own currentStatus 'FOR SALE' with available 'Y' (2,039 rows); sold, pending, donation, redemption and "
    "hold rows are not read",
    "the Land Bank's Offer to Purchase and Sales Agreement packet (offline); no per-parcel purchase link",
    "askingPrice ('Asking Price') -> PUBLISHED_AMOUNT_KIND_UNSPECIFIED (an asking price before an offer, never a fixed price)",
    live_source_verified="read by the tn_shelby evidence passes (scripts/capture_tn_shelby.py), runs 37855584514 / "
                         "37855783595 / 37856005485 / 37856189946 / 37856396525, 2026-10-08, value-free",
    parser_fixture_validated="tests/python/fixtures/tennessee/ carries the LIVE field names verbatim with synthetic values in "
                             "the live shapes; harvesters/otc/adapters/epropertyplus.py parses it deterministically",
    production_registry_authorized="owner instruction 2026-10-08 ('I want to add tennesee'; 'Start building Shelby County') "
                                   "to build and register Shelby for admin collection; merging the PR is the decision",
)

# West Virginia (2026-10-01): the State Auditor's statewide land-sale /
# certified-lands search (statuses CERTIFIED, SOLD, REDEEMED, NO BID,
# DEEDED...). Owner-approved for publication, but NOT activated: its county
# list loads through client script the evidence job could not reproduce
# deterministically, so no parser exists (docs/six-state-expansion.md).
WV = _register(StateConfig(
    code="WV", name="West Virginia", publishing_units=(PublishingUnit.STATE.value, PublishingUnit.COUNTY.value),
    production_inventory_types=frozenset({""}), lifecycle_inventory_type=None, production=False,
    activation=frozenset({"source_of_record_identified", "live_source_verified", "publishing_unit_coverage_established",
                          "inventory_semantics_established", "governance_approved"})))
# Utah (2026-10-01): UGRC's statewide parcels + LIR (CC BY 4.0) are approved
# for enrichment, but no current inventory source exists (Utah County: 'No
# properties are available for auction at this time'; next sale May 2027).
# NOT activated: a state without inventory would be an empty market.
UT = _register(StateConfig(
    code="UT", name="Utah", publishing_units=(PublishingUnit.COUNTY.value,),
    production_inventory_types=frozenset({""}), lifecycle_inventory_type=None, production=False,
    activation=frozenset({"governance_approved"})))

# States whose rows may exist in public.properties: exactly the activated ones.
# Arizona (2026-11-30, owner: "add arizona"; docs/arizona.md). Registered
# 2026-09-30 as a gated state on search-index evidence only (the Maricopa
# State CP adapter, harvesters/otc/adapters/arizona.py, whose CSV hosts no
# longer resolve). Activated with three sources read LIVE on 2026-11-30 and
# configured in harvesters/otc/adapters/expansion.py (AZ_*): Maricopa's
# available State CP list (LIENS & CERTIFICATES), Maricopa's unsold
# tax-deeded land (AVAILABLE, POST_SALE) and Navajo's back-tax land auction
# list (AUCTIONS).
EXPANSION_EVIDENCE["AZ"] = {
    "source_of_record_identified": "Maricopa County Treasurer (Tax Lien Information > Assignments Purchasing), Maricopa "
                                   "County Tax Deeded Land Sales page, Navajo County Back Tax Land page",
    "live_source_verified": "read live from a workstation 2026-11-30 (plain HTTPS, project User-Agent; the Maricopa list by "
                            "a headless click on the page's own CSV button)",
    "publishing_unit_coverage_established": "two counties (Maricopa, Navajo); the other 13 are not covered",
    "identifier_format_established": "Maricopa State CP: Certificate Number (7-8 digits) with the undashed APN; Maricopa "
                                     "tax-deeded and Navajo: dashed APN 999-99-999[A]",
    "inventory_semantics_established": "State CP = unsold tax liens struck to the State, sold by assignment; Maricopa "
                                       "tax-deeded = parcels held by the State after an unsuccessful auction, offered "
                                       "on the Parcel Offer Form; Navajo = parcels deeded to the State in 2026, sold at "
                                       "the January 25, 2027 online auction",
    "purchase_path_established": "Maricopa assignments need a bidder number; Maricopa tax-deeded land: Parcel Offer "
                                 "Form and Board approval; Navajo: publicsurplus.com online auction",
    "amount_semantics_established": "State CP Total Amount and Maricopa Total Due at Conveyance to State kept as "
                                    "PUBLISHED_AMOUNT_KIND_UNSPECIFIED; Navajo Minimum Due -> OPENING_BID ('The minimum "
                                    "bid is the total amount due')",
    "parser_fixture_validated": "tests/python/fixtures/arizona/ carries the LIVE column names and line shapes verbatim "
                                "with synthetic values; the shared adapter parses them deterministically",
    "governance_approved": "owner instruction 2026-11-30 ('add arizona'): published, legal review pending (no reuse "
                           "licence published; an internal risk acceptance)",
    "production_registry_authorized": "owner instruction 2026-11-30 ('add arizona'); merging the PR is the decision",
}
AZ = _register(StateConfig(
    code="AZ", name="Arizona", publishing_units=(PublishingUnit.COUNTY.value,),
    production_inventory_types=frozenset({"", "POST_SALE"}), lifecycle_inventory_type=None,
    production=True, activation=ALL_REQUIREMENTS))

# Alabama (2026-12-07, owner: "Do all"; docs/alabama.md). Registered 2026-09-29
# as a gated state on search-index evidence (the ADOR search page adapter,
# harvesters/otc/adapters/alabama.py; that search page answered 404 on
# 2026-12-07 and is not read). Activated with the Department of Revenue's
# county transcripts, every one of the 68 files read LIVE on 2026-12-07
# (harvesters/otc/adapters/alabama_transcripts.py, expansion.py SOURCES["AL"]).
EXPANSION_EVIDENCE["AL"] = {
    "source_of_record_identified": "Alabama Department of Revenue, Property Tax Division: 'Transcripts of Delinquent Property' on "
                                   "the Tax Delinquent Property and Land Sales page",
    "live_source_verified": "the page and all 68 transcript PDFs read live from a workstation 2026-12-07 (plain HTTPS, project "
                            "User-Agent); every file dated 11/25/2026",
    "publishing_unit_coverage_established": "all 67 counties (Jefferson has two files); 39 counties listed property and 28 files "
                                            "were empty on 2026-12-07",
    "identifier_format_established": "C/S# (certificate of sale number): eight digits = county code, two-digit year sold, serial "
                                     "number; 15,938 rows, 15,938 distinct",
    "inventory_semantics_established": "'a listing by county of tax delinquent properties currently in State inventory', 'updated "
                                       "weekly', each file headed 'Transcript of tax delinquent land available for sale'",
    "purchase_path_established": "an electronic application to the Department, a price quote by e-mail, payment within 10 calendar "
                                 "days; an assignment of the certificate under three years, a tax deed over three years",
    "amount_semantics_established": "no price is published (QUOTED_ON_APPLICATION); the amount bid at the county's tax sale is not a "
                                    "price and is never read",
    "parser_fixture_validated": "tests/python/test_alabama_transcripts.py builds a synthetic PDF with the live layout; all 68 live "
                                "files parsed with no rejected row on 2026-12-07",
    "governance_approved": "owner decision 2026-12-07 ('Do all'): published on an internal risk acceptance (no reuse licence is "
                           "published; not the State's permission, not a legal review)",
    "production_registry_authorized": "owner decision 2026-12-07 ('Do all'); merging the PR is the decision",
}
AL = _register(StateConfig(
    code="AL", name="Alabama", publishing_units=(PublishingUnit.STATE.value, PublishingUnit.COUNTY.value),
    production_inventory_types=frozenset({"STATE_HELD_TAX_LAND"}),
    lifecycle_inventory_type="STATE_HELD_TAX_LAND",
    lifecycle_inventory_basis="ADOR: 'a listing by county of tax delinquent properties currently in State inventory' "
                              "(read live 2026-12-07, harvesters/otc/adapters/alabama_transcripts.py)",
    production=True, activation=ALL_REQUIREMENTS))


PRODUCTION_STATES = frozenset(code for code, cfg in _STATES.items() if cfg.activated)


def get_state(code: str) -> StateConfig | None:
    return _STATES.get(code)


def is_supported(code: str) -> bool:
    return code in _STATES


def supported_states() -> frozenset[str]:
    return frozenset(_STATES)


def is_activated(code: str) -> bool:
    """May this state's sources run and its rows exist in production? Only
    a production state that satisfies every ACTIVATION_REQUIREMENTS item."""
    cfg = _STATES.get(code)
    return bool(cfg) and cfg.activated


def activation_blockers(code: str) -> list[str]:
    """The activation requirements a state has NOT satisfied (all of them
    for an unregistered code), in ACTIVATION_REQUIREMENTS order."""
    cfg = _STATES.get(code)
    if cfg is None:
        return ["not_registered", *ACTIVATION_REQUIREMENTS]
    missing = [r for r in ACTIVATION_REQUIREMENTS if r not in cfg.activation]
    if not cfg.production and "production_registry_authorized" not in missing:
        missing.append("production_registry_authorized")
    return missing


def state_problems(code: str) -> list[str]:
    """Why a state code is not acceptable, as strings. Empty = acceptable."""
    if not isinstance(code, str) or not STATE_CODE_RE.match(code or ""):
        return [f"state {code!r} is not a two-letter code"]
    if code not in _STATES:
        return [f"state {code!r} is not a registered state (harvesters/governance/states.py)"]
    return []


@contextmanager
def registered(cfg: StateConfig):
    """Temporarily register a state (tests only). Refuses to shadow a
    production state so FL/TX configuration can never be altered this way."""
    if cfg.code in PRODUCTION_STATES:
        raise ValueError(f"{cfg.code} is a production state and cannot be re-registered")
    previous = _STATES.get(cfg.code)
    _STATES[cfg.code] = cfg
    try:
        yield cfg
    finally:
        if previous is None:
            _STATES.pop(cfg.code, None)
        else:
            _STATES[cfg.code] = previous
