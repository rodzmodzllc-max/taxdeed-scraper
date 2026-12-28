"""Six-state expansion (2026-10-01): the live-verified source configurations
for MI, WY, SC, CO and WI - data, not parsers. Every source here runs through
the shared, state-agnostic adapters (arcgis.py for ArcGIS layers, tabular.py
for HTML tables); nothing below is a state-specific parser.

Evidence: every column name below was read from the LIVE source by the manual
evidence job (`job=evidence`, `evidence_scope=expansion`,
scripts/capture_state_sources.py), runs 36778382226 / 36779189506 /
36780071129 / pass 4 (2026-09-30), value-free. The owner approved each
source for publication on 2026-09-30 (docs/six-state-expansion.md) knowing
that none of them carries an explicit reuse licence.

Ledgers (harvesters/ledgers): a county's upcoming-sale list is an AUCTIONS
record (`record_source="auction"`) - including Wyoming's, whose sale sells
tax lien certificates: no certificate exists until the sale, so a pre-sale
parcel is not a LIENS & CERTIFICATES record. Morgan County (CO)'s
county-held certificates ARE certificates (LIENS & CERTIFICATES).
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from ..model import AmountKind, InventoryType, PurchaseUrlKind, SourceAuthority
from .arcgis import ArcGisFieldMap, ArcGisLayerConfig
from .epropertyplus import EppConfig
from .property_page import PropertyPage, RecordPage
from .sc_flc import GEORGETOWN as SC_GEORGETOWN_FLC   # Georgetown SC FLC list (PR #69)
from .sc_flc import GREENVILLE as SC_GREENVILLE_FLC   # Greenville SC FLC list (2026-12-10; empty statement only so far)
from .tabular import ColumnMap, TabularConfig
from . import alabama_transcripts as ALT, tax_sale_info as TSI
from .paged_table import PagedTableConfig

EVIDENCE_RUNS = ("36778382226", "36779189506", "36780071129", "pass-4 2026-09-30")
APPROVAL = "owner publication approval 2026-09-30 (no explicit reuse licence published by the source)"


def _item(item_id: str) -> str:
    return f"https://www.arcgis.com/home/item.html?id={item_id}"


MI_EATON = ArcGisLayerConfig(
    source_id="mi_eaton_treasurer_sale", state="MI", county="Eaton",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    layer_url="https://services2.arcgis.com/c9l1e4fKpsCnqD7H/arcgis/rest/services/For_Sale_2026_view/FeatureServer/0",
    fields=ArcGisFieldMap(case_no="lparcel", parcel="lparcel", address="SITEADDRESS", legal_desc="description",
                          amount="minbid", sold_flag="Sold", land_use="type", acreage="STATEDAREA",
                          taxable_value="CNTTXBLVAL", assessed="SEV_1"),
    amount_kind=AmountKind.OPENING_BID, list_url=_item("5b973732a9e84fdd94fa225f8160650d"), columns_verified=True, centroid=True,
    notes="'Tax parcels for sale in auction by the Eaton County Treasurer following forfeiture and foreclosure' "
          "(item snippet). minbid alias 'Minimum Bid'; Sold alias 'Has Been Sold' (the layer's own flag, kept verbatim); "
          "SEV_1 = State Equalized Value, CNTTXBLVAL = Current Taxable Value.")

MI_LENAWEE = ArcGisLayerConfig(
    source_id="mi_lenawee_tax_sale", state="MI", county="Lenawee",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    layer_url="https://services6.arcgis.com/mjEvhc9AE3ceAXtG/arcgis/rest/services/Tax_Sale_2026_view/FeatureServer/0",
    fields=ArcGisFieldMap(case_no="TAXID", parcel="TAXID", address="PropAdd", legal_desc="TaxDesc", amount="MinBid",
                          acreage="ACREREC"),
    amount_kind=AmountKind.OPENING_BID, list_url=_item("47baabcecf1a4f4e9c47ef15c7c4b7ef"), columns_verified=True, centroid=True,
    notes="'The 2026 Tax Sale Parcels for Lenawee County Michigan'; licence field: 'Public layer for denoting 2026 "
          "Lenawee County Tax Sale parcels.' MinBid = the published minimum bid.")

WY_ALBANY = ArcGisLayerConfig(
    source_id="wy_albany_tax_sale", state="WY", county="Albany",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    layer_url="https://services1.arcgis.com/EmwrhKkmuQhTATzU/arcgis/rest/services/2026TAXSALEPROP_1ST/FeatureServer/0",
    fields=ArcGisFieldMap(case_no="accountno", parcel="pidn", owner_name="name1", address="st_address",
                          legal_desc="LEGALDESCR", amount="TOTAL", acreage="grossacres", market="totalval", land_value="landval",
                          tax_year="taxyear"),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, list_url=_item("239e5314f25f4e9898f9201d36301af9"),
    columns_verified=True, centroid=True,
    # Five-state sprint (evidence 2026-10-01, run 36793062673): the Treasurer's
    # 'Tax Lien Sale' and 'Tax Sale Listings' pages now publish the NEXT sale -
    # "The 2027 Tax Sale will be held on Friday, August 13th, 2027" - and no
    # longer mention 2026; every row of this layer is tax year 2026 (probe,
    # run 36793611223). The 2026 sale is therefore over and no result is
    # published: rows read 'Not published', never 'Listed'.
    superseded="the county's own pages now name the next sale (August 13, 2027); this layer is the 2026 sale's 1st list and "
               "the county publishes no result for it",
    successor_service_pattern=r"^(?P<year>20\d\d)_?TAXSALEPROP",
    notes="'2026 TAX SALE PROPERTIES 1ST LIST FROM ALBANY COUNTY, WY TREASURER'S OFFICE.' The layer's TOTAL figure "
          "carries no alias saying what it totals, so it is kept as a published amount of UNSPECIFIED kind, never "
          "called a bid. totalval (Total value) is kept as the value on file.")

SC_YORK = ArcGisLayerConfig(
    source_id="sc_york_tax_sale", state="SC", county="York",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    layer_url="https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/Tax_Sale_Properties_2025_View/FeatureServer/0",
    # Field FILL rates read live (evidence_scope=field_fill, 2026-09-30): the view's older
    # attributes (OWNNAME, LOCDESC, TOTALACRES, Latitude/Longitude) are EMPTY; the filled
    # set is the CAMA block below. SOLD ("Hide On Public Site") is a web-display switch,
    # not a sale outcome, and is never read.
    fields=ArcGisFieldMap(case_no="TAXMAPID", parcel="TAXMAPID", owner_name="Owner1", address="PropertyAddress",
                          legal_desc="LegalDescription", land_use="LandUseDesc", acreage="deededacres",
                          market="AprTotVal", land_value="AprLandVal", improvement_value="AprBldgVal",
                          taxable_value="TaxTotVal", assessed="AsdTotVal", tax_year="TAX_YEAR", record_url="URL",
                          # Read live 2026-11-08 (layer metadata + counts only): YearBuilt (Integer) is
                          # filled > 0 on 338 of 853 features, FinishedSQFT (alias "Total Square Feet")
                          # on 509. YRBUILT is empty on every feature and is never mapped.
                          year_built="YearBuilt", living_area="FinishedSQFT"),
    list_url=_item("0bf91b9d18f14702873af5f3ad870429"), columns_verified=True, centroid=True,
    # Acquisition-path sprint (2026-10-25, read live, counts only): the layer's
    # own `URL` attribute is filled on 853 of 853 features, every one
    # https://maps.yorkcountygov.com/omlink/index.html?search=parcel&id=<the
    # row's own TAXMAPID> - York County's One Map link, whose script
    # (omlink/js/redirectmin.js) looks the id up in the county's Parcels layer
    # and opens that parcel's Parcel Report. Kept per row as url_auction kind
    # 'property'; the ArcGIS item stays the list page.
    record_url_host="maps.yorkcountygov.com",
    notes="Item 'Tax Sale Properties 2026 View' (layer named TaxSaleProperties2025_update, edited 2026-09-29). The "
          "layer publishes no bid amount. Values are the layer's own appraisal / taxable / assessed columns; the "
          "coordinates are the centroid of the layer's own parcel polygon.")

CO_MORGAN = TabularConfig(
    source_id="co_morgan_county_held_certificates", state="CO", county="Morgan",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("cert #",), certificate_no=("cert #",), parcel=("acct #",), owner_name=("name",),
                      legal_desc=("legal description",), amount=("purchase amount to*",),
                      eligible_date=("date eligible for auction",)),
    amount_kind=AmountKind.FIXED_PURCHASE_PRICE,
    list_url="https://morgancounty.colorado.gov/county-held-tax-lien-sale-certificates", columns_verified=True,
    notes="'The following Tax Lien Sale Certificates may be purchased* from Morgan County for the amount shown to the "
          "Morgan County Treasurer.' The amount column's header carries the date the amount is good to.")

WI_GREEN_CURRENT = TabularConfig(
    source_id="wi_green_tax_deed_sales", state="WI", county="Green",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("tax parcel number",), parcel=("tax parcel number",), address=("site address",),
                      amount=("minimum bid amount",), sale_date=("sale date",)),
    amount_kind=AmountKind.OPENING_BID, header_forbidden=("sale price",), empty_phrases=("no current sales",),
    list_url="https://www.greencountywi.org/492/Current-Tax-Deed-Sales", columns_verified=True,
    notes="'Current/Upcoming Sales' table; sealed bids to the County Clerk.")

WI_GREEN_PREVIOUS = TabularConfig(
    source_id="wi_green_tax_deed_sales", state="WI", county="Green",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("tax parcel number",), parcel=("tax parcel number",), address=("site address",),
                      amount=("minimum bid amount",), sale_date=("sale date",), result_amount=("sale price",)),
    amount_kind=AmountKind.OPENING_BID, header_required=("sale price",), past_listing=True,
    list_url="https://www.greencountywi.org/492/Current-Tax-Deed-Sales", columns_verified=True,
    notes="'Previous Sales' table: each row is a completed sale with its published Sale Price (a result, as published).")


# ---------------------------------------------------------------------------
# Five-state enrichment sprint (2026-10-01). Read LIVE by the manual
# evidence job, value-free: five_state run 36793062673, pass 2 run
# 36793611223, pass 3 run 36793980491 (docs/five-state-enrichment.md).
# ---------------------------------------------------------------------------
FIVE_STATE_EVIDENCE_RUNS = ("36793062673", "36793611223", "36793980491")
SIX_STATE_SOURCE_IDS = frozenset({"mi_eaton_treasurer_sale", "mi_lenawee_tax_sale", "wy_albany_tax_sale", "sc_york_tax_sale",
                                  "co_morgan_county_held_certificates", "wi_green_tax_deed_sales"})

# Douglas County (CO) Treasurer - "Tax Liens" open-data table: "Listing of all
# current Investor Held and County Held liens" (updated daily). Licence on
# the item itself: "This data is licensed by Creative Commons 4.0:
# https://creativecommons.org/licenses/by-sa/4.0/ You are free to: Share ...
# Adapt ... even commercially"; the county's Open Data Guidelines: "without
# any registration requirement, license requirement or restrictions on
# their use provided that the County may require ... to explicitly identify
# the source". ONLY county-held liens (type 'CHL', lien_type 'County Lien' -
# value counts, pass 3) are a LIENS & CERTIFICATES record: an investor-held
# lien ('L') belongs to its buyer and is not for sale. account_id (A9999999)
# is the assessor account the Colorado statewide parcel layer is matched on.
CO_DOUGLAS_COUNTY_HELD_LIENS = ArcGisLayerConfig(
    source_id="co_douglas_county_held_liens", state="CO", county="Douglas",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    layer_url="https://services.arcgis.com/seTexOicoRXDvRsJ/arcgis/rest/services/OpenData/FeatureServer/2",
    fields=ArcGisFieldMap(case_no="lien_id", certificate_no="lien_id", parcel="account_id", amount="lien_balance",
                          tax_year="lien_year", issued_date="sale_or_purchase_date"),
    where="type = 'CHL'", require=(("type", "CHL"),), amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED,
    list_url=_item("950fd2c3a9bf4e0e92fa4a64f1859fec"), columns_verified=True,
    notes="Item 'Tax Liens' (Douglas County CO open data): 'Principal balances unpaid on tax liens held by tax buyer and for "
          "liens held by the county ... For current payoff amount please call the Douglas County Treasurer's office.' "
          "lien_balance is that principal balance - shown as published, never as a price. Filtered to county-held (type CHL).")

# Douglas County (CO) - "Tax Sale List Locations": "Owner, account and tax
# information for the accounts in the required newspaper advertisement in
# preparation for the annual tax lien sale" (same CC BY-SA 4.0 licence). The
# rows carry Tax_Year; the Treasurer's page: "The 2026 Internet Tax Lien Sale
# will be held Nov 5th, 2026" - the sale of tax year 2025's unpaid taxes. On
# 2026-10-01 every row is Tax_Year 2024 (last year's list, probe): the cycle
# guard reads none of them; the 2026 list flows in once the county posts it
# ("Information regarding an upcoming tax certificate sale auction will be
# available in October"). Address1 / City are the OWNER'S mailing address -
# never mapped to the property address.
CO_DOUGLAS_TAX_SALE_LIST = ArcGisLayerConfig(
    source_id="co_douglas_tax_sale_list", state="CO", county="Douglas",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    layer_url="https://services.arcgis.com/seTexOicoRXDvRsJ/arcgis/rest/services/Tax_Sale_List_Locations/FeatureServer/0",
    fields=ArcGisFieldMap(case_no="Account_No", parcel="Account_No", owner_name="Owner_Name", legal_desc="Property_Description",
                          amount="Total_Due", tax_year="Tax_Year"),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, list_url=_item("87f9905d9faf4ae3a7a385c0707717b5"),
    columns_verified=True, cycle_field="Tax_Year", cycles=(("2025", "2026-11-05"),),
    notes="Total_Due ('Total Due') is the advertised amount; the sale's opening bid is not stated on the layer - kept as a "
          "published amount of unspecified kind. The internet sale is run by a vendor (the county names it); no purchase "
          "link is taken from it.")

# Morgan County (CO) Treasurer - "Treasurer's Deed Option Auctions": pending
# public auctions of Certificates of Option for a Treasurer's Deed (Tax Deed #,
# Auction Date, Property Tax Acct #, Tax Lien Sale Cert #, Property
# Description and Address; 105 rows read). No explicit reuse licence: the
# owner's 2026-09-30 approval covered the county-held certificate page only;
# published to customers since the owner's decision of 2026-10-26
# (OWNER_APPROVED_2026_10_26_SOURCE_IDS; legal review pending).
CO_MORGAN_DEED_AUCTIONS = TabularConfig(
    source_id="co_morgan_treasurer_deed_auctions", state="CO", county="Morgan",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("tax deed #",), parcel=("property tax acct #",), certificate_no=("tax lien sale cert #",),
                      sale_date=("auction date",), legal_desc=("property description and address",)),
    list_url="https://morgancounty.colorado.gov/treasurers-deed-option-auctions", columns_verified=True,
    notes="'If the Tax Lien Sale Certificate is not redeemed, an auction for an Option for a Treasurer's Deed will be held at "
          "9:30 a.m. on the Tax Deed Auction date' (the page). No minimum bid on the table.")

# Dane County (WI) Treasurer - "Dane County Tax Deed Auction": sealed-bid sale
# of tax-deeded parcels. Two tables with the same columns: tblAuction
# (available: Address, Parcel Number, Bid Due, Minimum Bid, and the row's own
# "Bid Form" link) and tblAuctionSold (the Minimum Bid cell reads
# "$<bid> SOLD - $<price>"). No explicit reuse licence ("Copyright (c) County
# of Dane") - published to customers since the owner's decision of 2026-10-26
# (OWNER_APPROVED_2026_10_26_SOURCE_IDS; legal review pending).
_DANE = dict(source_id="wi_dane_tax_deed_auction", state="WI", county="Dane",
             source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
             columns=ColumnMap(case_no=("parcel number",), parcel=("parcel number",), address=("address",),
                               sale_date=("bid due",), amount=("minimum bid",)),
             amount_kind=AmountKind.OPENING_BID, list_url="https://treasurer.danecounty.gov/taxdeedauction", columns_verified=True)
WI_DANE_AVAILABLE = TabularConfig(**_DANE, table_id="tblAuction", row_links=(("bid form", "bid_form"),),
                                  notes="'Available parcels are listed online ... in chronological order by Bid Due date'; "
                                        "'Bids are awarded ... Only bids at or exceeding the appraised value' (Minimum Bid). "
                                        "sale_date = the Bid Due date; the bid opening is the following day.")
WI_DANE_SOLD = TabularConfig(**_DANE, table_id="tblAuctionSold", amount_sold_pattern=r"^\$?(?P<bid>[\d,]+(?:\.\d+)?)\s+SOLD\s*-\s*\$?(?P<price>[\d,]+(?:\.\d+)?)$",
                             notes="'Once sold, the purchased parcels are shifted to the \"Sold Parcels\" tab': the county's own "
                                   "SOLD wording and price - a published result; no buyer is published or stored.")

# Oconee County (SC) Delinquent Tax - "Delinquent Tax Sale List" (HTML table:
# Item Number, Owner Name, Map Number, Description, Total Tax Due). On
# 2026-10-01 its only row is the county's statement "The 2026 Tax Sale is
# scheduled for Monday, November 9, 2026." (read as the list not yet being
# posted). Map Number is the identity (item numbers restart each year). No
# explicit reuse licence - published to customers since the owner's decision
# of 2026-10-26 (OWNER_APPROVED_2026_10_26_SOURCE_IDS; legal review pending).
SC_OCONEE = TabularConfig(
    source_id="sc_oconee_tax_sale_list", state="SC", county="Oconee",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("map number",), parcel=("map number",), owner_name=("owner name",), legal_desc=("description",),
                      amount=("total tax due",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, header_required=("map number",),
    empty_patterns=(r"tax sale is scheduled for",),
    # The county's statement once the sale is over (page read 2026-11-30):
    # "The 2026 Delinquent Tax Sale has concluded. The tax sale property list
    # is no longer available." -> EMPTY (signal sale_concluded), not FAILED.
    page_empty_patterns=(r"Delinquent Tax Sale has concluded\s*\.\s*The tax sale property list is no longer available",),
    list_url="https://oconeesc.com/delinquent-tax/sale-list", columns_verified=True, data_cells_expected=True,
    published_sale_date=("2026-11-09", "'The auction will be held at the Walhalla Performing Arts Center ... beginning at "
                                       "10:00 am on Monday, November 9, 2026' (the county's sale-list page, read 2026-10-29)"),
    notes="'If there are no bids, the property will be considered purchased by the county's Forfeited Land Commission for the "
          "amount of taxes, penalties, and costs owed' (Tax Sale Information page). Total Tax Due is kept as published.")

# Publication decision per source (the registry's publication_status +
# restrictions, generated into data/county_source_registry.csv). The six
# sources of PR #57 carry the owner's 2026-09-30 decision; a source added in
# this sprint is APPROVED only on an explicit licence the evidence quotes,
# otherwise UNREVIEWED (implemented and verified, never requested or written
# until an admin review approves it - scripts/source_publication.py).
OWNER_APPROVED_2026_09_30 = ("No explicit reuse licence is published by the source; approved for publication by the owner on "
                             "2026-09-30. Show only what the source publishes; no inferred results.")
DOUGLAS_CC_BY_SA = ("Creative Commons Attribution-ShareAlike 4.0 (stated on the dataset item) and the Douglas County Open Data "
                    "Guidelines (no restrictions on use; the source must be identified). Attribute 'Douglas County, Colorado' "
                    "and the licence wherever these rows are shown; adaptations of this data carry the same licence.")
UNREVIEWED_NO_LICENCE = ("Implemented and read live, but the source publishes no reuse licence and no owner decision exists: "
                         "not requested on a schedule and no row is written until an admin review approves it.")
# ---- AVAILABLE implementation sprint (2026-10-02) ---------------------------
# Government-held property the source itself offers for acquisition. Read
# value-free by the evidence job (`evidence_scope=available_sources`, run
# 37038385659; Georgetown: `sc_available`, runs 37033274319 /
# 37035908843 / 37036374756). Every one is UNREVIEWED for customer
# publication: it is collected and synced like any AVAILABLE source, its rows
# carry publication_status UNREVIEWED, admins (and customer preview) see them
# labelled, and customers do not until an admin review approves the source.
AVAILABLE_SPRINT_EVIDENCE_RUNS = ("37038385659",)

# Detroit Land Bank Authority (Wayne County, MI) - "Properties owned by the
# Detroit Land Bank Authority" (56,896 features, edited 2026-10-01). Its own
# inventory status names the lots it offers: "Neighborhood Lot For Sale",
# "Side Lot For Sale", "Oversized Lot For Sale", "Marketed Lot For Sale".
# "DLBA Owned Lot / Structure" (not offered) and marketed STRUCTURES (sold
# through the DLBA's programs, some by auction) are not read from this layer.
DLBA_LOT_STATUSES = ("Neighborhood Lot For Sale", "Side Lot For Sale", "Oversized Lot For Sale", "Marketed Lot For Sale")
# 2026-10-03 (owner decision): the layer's own OFFERED-structure status is also
# read, kept verbatim in inventory_status_raw. It is the only verified structure
# indicator the DLBA publishes, and it feeds the customer-facing Detroit subset
# (harvesters/otc/detroit_subset.py). "DLBA Owned Structure" is ownership, not
# an offer, and is still not read. The registry's notes text for this source is
# left unchanged on purpose (no registry change); docs/detroit-customer-subset.md.
DLBA_STRUCTURE_STATUSES = ("Marketed Structure For Sale",)
MI_DETROIT_LANDBANK_LOTS = ArcGisLayerConfig(
    source_id="mi_detroit_landbank_lots", state="MI", county="Wayne",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    layer_url="https://services2.arcgis.com/qvkbeam7Wirps6zC/arcgis/rest/services/DLBA_Owned_Properties/FeatureServer/0",
    keyset=True,   # object-id order, never offset pages (2026-10-26: run 374 FAILED on a page shift)
    fields=ArcGisFieldMap(case_no="parcel_id", parcel="parcel_id", address="name", status="inventory_status_socrata",
                          latitude="latitude", longitude="longitude"),
    where="inventory_status_socrata IN (" + ",".join(f"'{s}'" for s in DLBA_LOT_STATUSES + DLBA_STRUCTURE_STATUSES) + ")",
    list_url=_item("848bc665295f4ca9b1e25068ffa88ab0"), columns_verified=True,
    notes="'Properties owned by the Detroit Land Bank Authority' (item snippet). inventory_status_socrata alias 'DLBA "
          "Inventory Status' - only the four lot statuses ending 'For Sale' are read; the status is kept verbatim (a side "
          "lot is offered to an adjacent owner). parcel_id alias 'Parcel Number', name alias 'Address'. No price published.")

# The DLBA's own "Properties for sale ... through the Auction, Own It Now, and
# Renovation programs" layer: the Auction program is an AUCTION, never
# AVAILABLE, so only the other programs are read.
MI_DETROIT_LANDBANK_PROGRAMS = ArcGisLayerConfig(
    source_id="mi_detroit_landbank_programs", state="MI", county="Wayne",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    layer_url="https://services2.arcgis.com/qvkbeam7Wirps6zC/arcgis/rest/services/DLBA_For_Sale/FeatureServer/0",
    keyset=True,   # object-id order, never offset pages (2026-10-26: run 374 FAILED on a page shift)
    fields=ArcGisFieldMap(case_no="parcel_id", parcel="parcel_id", address="address", status="program",
                          latitude="latitude", longitude="longitude"),
    where="program <> 'Auction'",
    list_url=_item("e0c4f46a09b9405cb18837e66e85c622"), columns_verified=True,
    notes="'Properties for sale by the Detroit Land Bank Authority through the Auction, Own It Now, and Renovation "
          "programs' (item snippet). program alias 'DLBA Program' (Own It Now / Renovation Programs / Economic "
          "Development read; Auction excluded). No price published on the layer.")

# Oceana County (MI) Land Bank Authority - "Current Available Properties"
# table (Parcel ID Number | Property Address), purchase by the Land Bank's
# Application for Proposals form.
MI_OCEANA_LANDBANK = TabularConfig(
    source_id="mi_oceana_landbank", state="MI", county="Oceana",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Parcel ID Number",), parcel=("Parcel ID Number",), address=("Property Address",)),
    list_url="https://oceana.mi.us/departments/treasurer/land-bank-authority/",
    purchase_url="https://oceana.mi.us/wp-content/uploads/2022/12/Purchase-Application-Land-Bank.pdf",
    purchase_url_kind=PurchaseUrlKind.APPLICATION_FORM, columns_verified=True,
    header_required=("Parcel ID Number",),
    notes="'Current Available Properties ... owned by the Oceana County Land Bank Authority'; 'If you are interested in "
          "purchasing a property ... please download and complete the Application for Proposals form'. No price per row.")

# Horry County (SC) Forfeited Land Commission - yearly 'FLC List' workbooks
# (PIN | ITEM # | TAXPAYER | DESCRIPTION | ... | MINIMUM BID). The county:
# "Properties owned by the FLC can be sold and deeded after the end of their
# redemption period, and assignments of the bids for those properties can be
# sold during the redemption period ... one year and one day from the date of
# the tax sale". Only a list whose year's redemption period is over is
# AVAILABLE (sc_flc.list_year_past_redemption); the current year's list is an
# assignment list and is not read. TAXPAYER is never read.
SC_HORRY_FLC = TabularConfig(
    source_id="sc_horry_forfeited_land", state="SC", county="Horry",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PIN",), parcel=("PIN",), legal_desc=("DESCRIPTION",), amount=("MINIMUM BID",)),
    amount_kind=AmountKind.OPENING_BID,
    list_url="https://horrycountysc.gov/boards-and-commissions/forfeited-land-commission/",
    purchase_url="https://horrycountysc.gov/media/sinbmsz5/horrycountyflcguidelines.pdf",
    purchase_url_kind=PurchaseUrlKind.BID_FORM, columns_verified=True, header_required=("PIN",),
    id_pattern=r"\d{9,11}",
    notes="Yearly FLC List workbooks linked from the program page; PIN = the county's 11-digit parcel number. 'MINIMUM "
          "BID' is the commission's minimum bid. Lists still inside the redemption period are not read. A PIN cell that "
          "is not a 9-11 digit number (a note line, a section word - run 37039824035) is not a property.")


# ---- AVAILABLE expansion: MO / OK / PA / MN (2026-10-04) --------------------
# Read value-free by the AVAILABLE-five evidence passes (capture_state_sources
# --available-five / -2 / -3; runs 37203515518, 37203652975, 37203694092,
# 37203843581). Each source states availability itself; nothing is inferred
# from an auction, a passed date or an unsold outcome. Every one is
# UNREVIEWED: collected for admin use, never customer-published until an
# admin review approves it. Owner / taxpayer columns are never mapped.
AVAILABLE_FIVE_EVIDENCE_RUNS = ("37203515518", "37203652975", "37203694092", "37203843581", "37204541253")

# St. Louis (independent city), MO - Land Reutilization Authority inventory,
# the City's own open-data CSV (nightly; 10,348 rows on 2026-10-04). Its own
# Parcel_Status column: "Available" (9,761) / "Unavailable" (587). Only
# "Available" is read. ParcelId is the City's 11-digit parcel number. No price
# column. "St. Louis City" names the city apart from St. Louis County.
MO_STL_LRA = TabularConfig(
    source_id="mo_stl_lra_inventory", state="MO", county="St. Louis City",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("ParcelId",), parcel=("ParcelId",), address=("Address",), legal_desc=("LegalDescription",),
                      status=("Parcel_Status",), land_use=("PropertyType",)),
    status_include=("Available",), id_pattern=r"\d{11}", header_required=("ParcelId", "Parcel_Status"),
    list_url="https://www.stlouis-mo.gov/data/datasets/dataset.cfm?id=30",
    document_url="https://static.stlouis-mo.gov/open-data/SLDC/REAL-ESTATE/LRA_INVENTORY.csv", columns_verified=True,
    property_page=PropertyPage(
        template="https://www.stlouis-mo.gov/government/property/city-owned-property-search.cfm?action=detail&parcelId={id}",
        kind=PurchaseUrlKind.OFFER_FORM, id_pattern=r"\d{11}", verified_on="2026-10-26", action_label="Purchase Property",
        pattern_source="the City's Available City-Owned Property Search links each property as "
                       "'?action=detail&parcelId=<ParcelId>' (the 11-digit ParcelId of LRA_INVENTORY.csv)",
        verification="followed anonymously in a headless browser for 4 parcels sampled from the 'LRA Property For Sale' CSV "
                     "(each page showed its parcel number and the page's own 'Purchase Property' button, which links the "
                     "City's 'Purchase City-Owned Property' page); 2 Available parcels absent from that CSV read "
                     "'No records found', so only listed parcels are linked"),
    property_page_listed_url="https://static.stlouis-mo.gov/open-data/SLDC/REAL-ESTATE/LRA_INVENTORY_AVAILABLE.csv",
    property_page_listed_column="ParcelId",
    notes="LRA_INVENTORY.csv (St. Louis Development Corporation open data): Parcel_Status 'Available' rows only; "
          "PropertyType (Lot / Building / Other) kept verbatim as the land use. No price per row. A row on the City's own "
          "'LRA Property For Sale' CSV (LRA_INVENTORY_AVAILABLE.csv, the same dataset page) carries its property page on "
          "the City's search as its purchase URL; offers go to the LRA on its Offer Submission Form (evidence table).")

# Oklahoma County, OK Treasurer - "County Owned Property" list (table#mytable,
# 196 rows): "Once the County owns these properties, they can be purchased by
# the public through a bidding process". Every row is offered. The combined
# address / legal-description column is kept as the legal description (it is
# not reliably a street address). "Suggested Initial Bid Amount" is the
# county's suggestion, not a stated minimum: PUBLISHED_AMOUNT_KIND_UNSPECIFIED.
OK_OKLAHOMA_COUNTY_OWNED = TabularConfig(
    source_id="ok_oklahoma_county_owned", state="OK", county="Oklahoma",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Parcel_No",), parcel=("Parcel_No",),
                      legal_desc=("Physical Address Per Assessor/Legal Description",),
                      amount=("Suggested Initial Bid Amount",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, table_id="mytable", id_pattern=r"\d{4}-\d{2}-\d{3}-\d{4}",
    list_url="https://docs.oklahomacounty.org/treasurer/CountyOwnedList.asp",
    purchase_url="https://www.oklahomacounty.org/Portals/0/DNNGalleryPro/uploads/2021/4/28/BidForm.pdf",
    purchase_url_kind=PurchaseUrlKind.BID_FORM, columns_verified=True,
    notes="'Once the County owns these properties, they can be purchased by the public through a bidding process' and "
          "'BUYER BEWARE' (the list page). Bids on the Treasurer's bid form (PDF, offline). The suggested initial bid is "
          "kept as published, never called a minimum or a price.")

# Fayette County, PA Tax Claim Bureau - repository list. The Bureau's
# "Repository Sale" page links a new dated file for every update
# ("Repository Update M-D-YYYY", DocumentCenter): the harvester
# (`latest_dated_document`) reads the page, follows the link whose file name
# carries the NEWEST date, and reads that file - an XLSX workbook (its "Active"
# sheet only; the "Completed" sheet is never read) or a text PDF (the 2025
# files). list_as_of is that file name's own date.
# Columns PARCEL | Municipality | OWNER | DESCRIPTION | SALE | Min. Bid |
# Comments (below the workbook's title rows). OWNER is never mapped. A row
# whose Comments read "Bid Received" (any case / spacing) has a pending bid -
# repository sales need the taxing bodies' consent - and is not read as offered.
# History: pinned to the 10-7-2025 PDF (DocumentCenter 9761) from 2026-10-04 to
# 2026-10-26; the page read live 2026-10-26 linked eleven newer files, the
# newest "Repository-Update-10-7-2026" (DocumentCenter 16576, XLSX) - owner
# decision 2026-10-26 to always read the newest.
PA_FAYETTE_PAGE = "https://www.fayettecountypa.org/930/Repository-Sale"
PA_FAYETTE_LATEST_READ = ("2026-10-26", "https://www.fayettecountypa.org/DocumentCenter/View/16576/Repository-Update-10-7-2026")
PA_FAYETTE_REPOSITORY = TabularConfig(
    source_id="pa_fayette_repository", state="PA", county="Fayette",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PARCEL",), parcel=("PARCEL",), legal_desc=("DESCRIPTION",), amount=("Min. Bid",),
                      status=("Comments",)),
    amount_kind=AmountKind.OPENING_BID, status_exclude=("Bid Received",),
    # A segment may lead with one letter: the 10-7-2026 workbook lists two
    # parcels shaped 99-99-9999-A9-9 (live read 2026-10-26, shapes only).
    id_pattern=r"\d{2}-\d{2}-\d{4}(?:-[A-Z]?\d{1,4})*",
    list_as_of_pattern=r"Repository-Update-(\d{1,2}-\d{1,2}-\d{4})", list_as_of_formats=("%m-%d-%Y",),
    document_sheet="Active",
    list_url=PA_FAYETTE_PAGE, document_url=PA_FAYETTE_PAGE, columns_verified=True,
    notes="Repository of unsold properties (PA Real Estate Tax Sale Law): sealed bids opened monthly; 'Min. Bid' kept as "
          "the published minimum bid. The Repository Sale page's newest dated 'Repository Update' file is read on every run "
          "(its 'Active' sheet when it is a workbook; 'Completed' is never read); 'Bid Received' rows are pending, not offered. "
          "No purchase form URL verified - the path is the Tax Claim Bureau's bid process.")

# Minnesota customer pages (audit B8, 2026-10-29). Each ArcGIS layer is read from
# its REST endpoint (layer_url), but a REST service directory is a developer page,
# never a customer link: list_url (-> properties.list_url / url_auction and the
# registry canonical_url) is the publisher's own human page, each read live
# 2026-10-29 (HTTP 200, title / wording quoted in the config comments).
MN_RAMSEY_TFL_PAGE = ("https://www.ramseycountymn.gov/residents/property-home/taxes-values/productive-properties/"
                      "tax-forfeited-public-sales")
MN_WRIGHT_AUCTION_PAGE = "https://www.publicsurplus.com/sms/wrightcore,mn/browse/home"
MN_HUBBARD_TFL_PAGE = "https://www.hubbardcounty.gov/tfl"
MN_STPAUL_HRA_PAGE = ("https://www.stpaul.gov/departments/planning-and-economic-development/economic-development/"
                      "development-opportunity-sites")

# Ramsey County, MN - Tax Forfeited Land public layer (109 points). Its own
# Status: "Available for purchase" (over the counter), "Purchased from
# counter", "Sold at auction", "Approved for auction". Only "Available for
# purchase" is read (server where + local re-check). MinimumBid is kept as the
# published minimum bid. Coordinates are the layer's own point geometry.
MN_RAMSEY_TAX_FORFEIT = ArcGisLayerConfig(
    source_id="mn_ramsey_tax_forfeit", state="MN", county="Ramsey",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    layer_url="https://maps.co.ramsey.mn.us/arcgis/rest/services/PRR/TaxForfeitLand_PublicData/MapServer/0",
    fields=ArcGisFieldMap(case_no="PIN", parcel="PIN", address="Address", legal_desc="PropertyDescription",
                          amount="MinimumBid", status="Status"),
    where="Status = 'Available for purchase'", require=(("Status", "Available for purchase"),),
    amount_kind=AmountKind.OPENING_BID, centroid=True,
    # The customer link is the county's own "Tax-Forfeited Public Sales" page ("Parcels available for immediate
    # purchase"), never the REST layer (audit B8, 2026-10-29); layer_url stays the machine source.
    list_url=MN_RAMSEY_TFL_PAGE, columns_verified=True,
    notes="Ramsey County tax-forfeited land: 'Available for purchase' = offered over the counter; parcels sold at auction "
          "or purchased from the counter are not read. PIN = the 12-digit county parcel id.")


# ---- Tennessee (2026-10-08): Shelby County Land Bank -----------------------
# The Land Bank's own site (landbank.shelbycountytn.gov) sends buyers to its
# ePropertyPlus portal (public-sctn.epropertyplus.com); the portal's own code
# reads getPublishedProperties. Value-free evidence runs 37855584514,
# 37855783595, 37856005485, 37856189946, 37856396525 (2026-10-08): 12,884
# published parcels, all Shelby; the portal's own fields say which are
# offered - currentStatus 'FOR SALE' with available 'Y' (2,039). Sold,
# pending, donation, redemption, hold and evaluation rows are not read.
# parcelNumber is the county's 14-character parcel id. askingPrice is the
# portal's "Asking Price"; offers go through the Land Bank's Offer to Purchase
# packet, so it is kept as a published amount of UNSPECIFIED kind, never
# called a fixed price or a minimum.
TN_EVIDENCE_RUNS = ("37855584514", "37855783595", "37856005485", "37856189946", "37856396525")
# What the Shelby source IS, and why it is the AVAILABLE ledger (2026-10-10).
# Every answer is from the evidence runs above and docs/tennessee-survey.md;
# a test pins this record against the config, the ledger map and the registry.
TN_SHELBY_SEMANTICS = {
    "publisher": "Shelby County Land Bank (county government) - its own ePropertyPlus tenant, which the Land Bank's "
                 "site (landbank.shelbycountytn.gov) sends buyers to",
    "inventory": "county-owned parcels already taken through delinquent-tax sales (the portal's inventoryType "
                 "'County DTP' on 12,843 of 12,884 rows) - post-sale, government-held inventory",
    "for_sale_means": "the Land Bank currently offers the parcel: currentStatus 'FOR SALE' AND available 'Y' - "
                      "never the status string alone (SALE PENDING rows with available 'Y' are excluded)",
    "transaction": "an offer to the Land Bank on its Offer to Purchase and Sales Agreement packet; askingPrice is a "
                   "published amount of unspecified kind (financial basis OFFER_NEGOTIATED)",
    "auction": "none - the source publishes no sale date, auction or bid event; Shelby's tax-sale auctions are the "
               "Clerk & Master's, a different source (post-sale books only, not built)",
    "ledger": "AVAILABLE",
    "complete_for": "the Land Bank's published inventory: a read is COMPLETE only when every page is read and the "
                    "row count equals the portal's own size",
    "fields": ("currentStatus", "available", "inventoryType", "parcelNumber", "askingPrice"),
}
TN_SHELBY_LANDBANK = EppConfig(
    source_id="tn_shelby_landbank", state="TN", county="Shelby",
    portal="https://public-sctn.epropertyplus.com",
    list_url="https://public-sctn.epropertyplus.com/landmgmtpub/app/base/landing",
    offered=(("currentStatus", "FOR SALE"), ("available", "Y")),
    id_pattern=r"[A-Z0-9]{14}",
    amount_field="askingPrice", amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, amount_label="Asking Price",
    columns_verified=True,
    property_page=PropertyPage(
        template="https://public-sctn.epropertyplus.com/property/{id}",
        kind=PurchaseUrlKind.ONLINE_PURCHASE, id_pattern=r"[A-Z0-9]{14}", verified_on="2026-10-25",
        action_label="Apply For this Property", account_required=True,
        pattern_source="the portal's own code routes a property's details to `/property/${parcelNumber}` "
                       "(the parcelNumber field of getPublishedProperties) and serves that route without a login",
        verification="rendered anonymously in a headless browser for 3 offered parcels sampled from getPublishedProperties "
                     "(each page showed its parcel number and the portal's own 'Apply For this Property' button); the portal's "
                     "public getPublishedPropertyByParcelNumber returned the same parcel, portal id and FOR SALE / Y status "
                     "for 4 more sampled parcels"),
    notes="Shelby County Land Bank inventory (county-owned parcels from delinquent-tax sales, inventory type 'County "
          "DTP'). Offered = the portal's own currentStatus 'FOR SALE' and available 'Y'. Each offered row carries the "
          "portal's own property page (its 'Apply For this Property' action needs a portal account) as its purchase URL.")


# ---- New-sources sprint (2026-10-26): every property, every source ----------
# Owner decision 2026-10-26: "You need to find every fucking property and every
# source, and then we'll work on the legal shit." Terms-of-service / licensing
# risk is accepted by the owner; every source below carries owner-accepted
# INTERIM permission records (data/source_permissions.csv, expiring 2027-04-12)
# and stays UNREVIEWED for customer publication. Hard limits kept: no login, no
# CAPTCHA, no paywall, no IP evasion; honest User-Agent; a polite rate.
# Structure read live 2026-10-26 (field names, counts, status vocabularies -
# docs/new-sources-2026-10-26.md); evidence run ids in NEW_SOURCES_EVIDENCE_RUNS.
NEW_SOURCES_EVIDENCE_RUNS: tuple[str, ...] = ("live structure read 2026-10-26",)
# Sources added to NEW_TABLE_SOURCES after the 2026-10-26 sprint (same owner decision), each read live on its own day.
SOURCE_READ_DAYS: dict[str, str] = {"wi_sauk_tax_foreclosure_otp": "2026-12-01",
                                    "mn_hennepin_tax_forfeit": "2026-12-10", "sc_greenville_forfeited_land": "2026-12-10",
                                    "az_lapaz_tax_deeded_land": "2026-12-10",
                                    "pa_erie_repository": "2026-12-10",
                                    "pa_schuylkill_repository": "2026-12-10",
                                    "mn_stlouis_settlement_sale": "2026-12-10",
                                    "mn_itasca_tax_forfeited_otc": "2026-12-10",
                                    "mn_itasca_emv_auction": "2026-12-10",
                                    "mn_crowwing_otc": "2026-12-10"}
SOURCE_READ_EVIDENCE: dict[str, tuple[str, ...]] = {
    "wi_sauk_tax_foreclosure_otp": ("live structure read 2026-12-01: layer 0 fields, 2 parcels marked 'OFFER TO PURCHASE'; "
                                    "the Treasurer's Offer to Purchase page",),
    "mn_hennepin_tax_forfeit": ("live structure read 2026-12-10: getPublishedProperties 147 rows (currentStatus 'For Sale-Auction' "
                                "25, 'For Sale-Adjacent Owner' 14, sold / pending / forfeited 108); getCustomFieldConfigsV2 "
                                "labels; the county's tax-forfeited land page names the portal as its inventory site",),
    "sc_greenville_forfeited_land": ("live read 2026-12-10: FLCProperties.pdf, one page, the county's own statement 'Currently "
                                     "there are no Forfeited Land Properties available.'; linked from the Treasurer's page",),
    "az_lapaz_tax_deeded_land": ("live read 2026-12-10: 2026 Compiled Tax Deeded Property List (dated 4-06-2026), 22 'Parcel #' lines",),
    "pa_erie_repository": ("live read 2026-12-10: 2026-Repository-List-PUBLIC.xlsx linked as 'Repository List' on the Tax Sales page; 167 parcels, 7 'PENDING'",),
    "pa_schuylkill_repository": ("live read 2026-12-10: 'Repository Listing as of 7-13-26' linked on the Repository page; 378 parcels",),
    "mn_stlouis_settlement_sale": ("live read 2026-12-10: Winter 2026-27 Tax-Forfeited Settlement Sale Available book linked on the Tax-Forfeited Land Sales page; 275 tracts",),
    "mn_itasca_tax_forfeited_otc": ("live read 2026-12-10: 2026 OTC General Listing (revised 8/18/2026) linked on the Real Estate page; 6 parcels",),
    "mn_itasca_emv_auction": ("live read 2026-12-10: EMV Auction Listing 12-14-2026 linked on the Real Estate page; 21 parcels",),
    "mn_crowwing_otc": ("live read 2026-12-10: 2026 Over the Counter List 12/08/2026; 153 tracts",),
}
OWNER_INTERIM_2026_10_26 = ("Owner decision 2026-10-26 (collect every property from every source; terms / licensing risk "
                            "accepted, legal review to follow): collected and synced under INTERIM permission records expiring "
                            "2027-04-12, labelled UNREVIEWED; not customer-published until an admin review approves it.")

# ePropertyPlus land-bank tenants (the same public getPublishedProperties
# endpoint as Shelby TN). These tenants publish no currentStatus / available
# flags (every row null) - except Wayne County MI (`available` Y/N) and the
# City of Pittsburgh (custom field s_custom_0010: 'Available for Sale' /
# 'Sale Pending' / 'Not Available'). A tenant without a flag is read on list
# presence: the land bank's published inventory IS its offered list (each
# portal's public landing page is the land bank's "properties for sale").
_EPP_LIST = "/landmgmtpub/app/base/landing"
# Owner, 2026-11-11: "All available properties source link should be the same
# straight to the listing." Each tenant below was checked live that day, three
# sampled parcels per portal: <portal>/property/<parcelNumber> opened that
# parcel anonymously on all five. Kansas City, Pittsburgh, Wayne and Saginaw
# show the portal's own "Apply For this Property" button (a portal account is
# needed), so the page is the row's purchase URL as on Shelby. Calhoun shows the
# listing with no apply action, so there it is the listing link only.

# Kansas City (MO) Land Bank - 2,577 published rows (2026-10-26), state MO,
# county Jackson (1 row Clay, counted, never re-labelled); inventoryType
# 'Land Bank' / 'KCMHA' (the Homesteading Authority's lots the Land Bank
# sells) kept verbatim; one 'ePP TEST' row is the vendor's test record and is
# excluded. askingPrice filled on every row: a published amount of
# UNSPECIFIED kind (applications / offers to the Land Bank).
MO_KC_LANDBANK = EppConfig(
    source_id="mo_kc_landbank", state="MO", county="Jackson",
    portal="https://public-kclb.epropertyplus.com", list_url="https://public-kclb.epropertyplus.com" + _EPP_LIST,
    offered=(), excluded=(("inventoryType", "ePP TEST"),), county_field="county", county_values=("Jackson",),
    id_pattern=r"[A-Z]{2}\d{16,17}|\d{2}-\d{3}-\d{2}-\d{2}-\d{2}-\d-\d{2}-\d{3}",
    amount_field="askingPrice", amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, amount_label="Asking Price",
    columns_verified=True,
    # 2026-10-27: parcelSquareFootage filled (positive) on 500 of 500 sampled rows.
    lot_sqft_field="parcelSquareFootage",
    property_page=PropertyPage(
        template="https://public-kclb.epropertyplus.com/property/{id}",
        kind=PurchaseUrlKind.ONLINE_PURCHASE, id_pattern=r"JA\d{17}", verified_on="2026-11-11",
        action_label="Apply For this Property", account_required=True,
        pattern_source="the portal's own code routes a property's details to `/property/${parcelNumber}` (the parcelNumber field of getPublishedProperties) and serves that route without a login",
        verification="opened anonymously in a browser for 3 parcels sampled from the stored read (each page showed its "
                     "parcel number and the portal's own 'Apply For this Property' button); following that button on one "
                     "of them led to the portal's own login page (an account is needed to apply); only the 'JA' + 17-digit identifier shape was sampled, so the hyphenated shape gets no page"),
    notes="Land Bank of Kansas City, Missouri - its ePropertyPlus public portal (public-kclb). Every published row is read "
          "(no availability flag is published; the row's comments, never mapped, say e.g. 'Property available to apply for'). "
          "parcelNumber = the Jackson County parcel id ('JA' + 17 digits). askingPrice kept as published, never called a price.")

# City of Pittsburgh (PA) - city-owned property portal (public-pgh), the
# eProperty Plus database behind the City's 'City-Owned Properties' open data
# (WPRDC). 2,933 rows, all Allegheny; s_custom_0010 'Available for Sale'
# (1,590) is the only offered value read.
PA_PITTSBURGH_CITY_PROPERTY = EppConfig(
    source_id="pa_pittsburgh_city_property", state="PA", county="Allegheny",
    portal="https://public-pgh.epropertyplus.com", list_url="https://public-pgh.epropertyplus.com" + _EPP_LIST,
    offered=(("s_custom_0010", "Available for Sale"),), status_field="s_custom_0010",
    id_pattern=r"\d{4}[A-Z]\d{5}[0-9A-Z]{6}",
    amount_field="askingPrice", amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, amount_label="Asking Price",
    columns_verified=True,
    # 2026-10-27: parcelSquareFootage filled (positive) on 500 of 500 sampled rows.
    lot_sqft_field="parcelSquareFootage",
    property_page=PropertyPage(
        template="https://public-pgh.epropertyplus.com/property/{id}",
        kind=PurchaseUrlKind.ONLINE_PURCHASE, id_pattern=r"\d{4}[A-Z]\d{5}[0-9A-Z]{6}", verified_on="2026-11-11",
        action_label="Apply For this Property", account_required=True,
        pattern_source="the portal's own code routes a property's details to `/property/${parcelNumber}` (the parcelNumber field of getPublishedProperties) and serves that route without a login",
        verification="opened anonymously in a browser for 3 parcels sampled from the stored read (each page showed its "
                     "parcel number and the portal's own 'Apply For this Property' button); following that button on one "
                     "of them led to the portal's own login page (an account is needed to apply)"),
    notes="City of Pittsburgh city-owned property (eProperty Plus public portal public-pgh; inventoryType 'Public Sale' / "
          "'PLB Transfer' / 'URA Transfer' kept verbatim). Only rows whose s_custom_0010 reads 'Available for Sale' are read; "
          "'Sale Pending' and 'Not Available' are not. parcelNumber = the Allegheny County 16-character lot-and-block id.")

# Wayne County (MI) Land Bank - public-wclb: 841 rows, its own `available`
# flag Y (810) / N (31); county 'WAYNE'. Only available = 'Y' is read.
MI_WAYNE_COUNTY_LANDBANK = EppConfig(
    source_id="mi_wayne_county_landbank", state="MI", county="Wayne",
    portal="https://public-wclb.epropertyplus.com", list_url="https://public-wclb.epropertyplus.com" + _EPP_LIST,
    offered=(("available", "Y"),), county_field="county", county_values=("Wayne",),
    id_pattern=r"\d{8}(?:\d{6}|\.|-\d)?",
    amount_field="askingPrice", amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, amount_label="Asking Price",
    columns_verified=True,
    property_page=PropertyPage(
        template="https://public-wclb.epropertyplus.com/property/{id}",
        kind=PurchaseUrlKind.ONLINE_PURCHASE, id_pattern=r"\d{14}", verified_on="2026-11-11",
        action_label="Apply For this Property", account_required=True,
        pattern_source="the portal's own code routes a property's details to `/property/${parcelNumber}` (the parcelNumber field of getPublishedProperties) and serves that route without a login",
        verification="opened anonymously in a browser for 3 parcels sampled from the stored read (each page showed its "
                     "parcel number and the portal's own 'Apply For this Property' button); following that button on one "
                     "of them led to the portal's own login page (an account is needed to apply); only the 14-digit identifier shape was sampled"),
    notes="Wayne County Land Bank Corporation (Michigan) ePropertyPlus public portal (public-wclb); outside Detroit (Highland "
          "Park, Romulus, Redford, ...). Offered = the portal's own available 'Y'. askingPrice kept as published.")

# Saginaw County (MI) Land Bank Authority - public-sclb: 712 rows, all
# 'Residential Vacant', no availability flag, no price on any row.
MI_SAGINAW_LANDBANK = EppConfig(
    source_id="mi_saginaw_landbank", state="MI", county="Saginaw",
    portal="https://public-sclb.epropertyplus.com", list_url="https://public-sclb.epropertyplus.com" + _EPP_LIST,
    offered=(), county_field="county", county_values=("Saginaw",),
    id_pattern=r"\d{2}-\d{2}-\d-\d{1,2}-\d[0-9A-Z]\d{2}-\d{3}",
    columns_verified=True,
    # 2026-10-27, 500 sampled rows: parcelSquareFootage on 60, yearBuilt on 22
    # and structureSquareFootage on 20 (its structures); kept as published.
    lot_sqft_field="parcelSquareFootage", year_built_field="yearBuilt", living_area_field="structureSquareFootage",
    property_page=PropertyPage(
        template="https://public-sclb.epropertyplus.com/property/{id}",
        kind=PurchaseUrlKind.ONLINE_PURCHASE, id_pattern=r"\d{2}-\d{2}-\d-\d{1,2}-\d[0-9A-Z]\d{2}-\d{3}", verified_on="2026-11-11",
        action_label="Apply For this Property", account_required=True,
        pattern_source="the portal's own code routes a property's details to `/property/${parcelNumber}` (the parcelNumber field of getPublishedProperties) and serves that route without a login",
        verification="opened anonymously in a browser for 3 parcels sampled from the stored read (each page showed its "
                     "parcel number and the portal's own 'Apply For this Property' button); following that button on one "
                     "of them led to the portal's own login page (an account is needed to apply)"),
    notes="Saginaw County Land Bank Authority ePropertyPlus public portal (public-sclb): every published row read on list "
          "presence (no availability flag published). No price published.")

# Calhoun County (MI) Land Bank Authority - public-cclb: 219 rows (Battle
# Creek / Albion), no availability flag; askingPrice on 215.
MI_CALHOUN_LANDBANK = EppConfig(
    source_id="mi_calhoun_landbank", state="MI", county="Calhoun",
    portal="https://public-cclb.epropertyplus.com", list_url="https://public-cclb.epropertyplus.com" + _EPP_LIST,
    offered=(), county_field="county", county_values=("Calhoun",),
    id_pattern=r"\d{2,4}-\d{2,3}-\d{3}-\d{1,2}",
    amount_field="askingPrice", amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, amount_label="Asking Price",
    columns_verified=True,
    # 2026-10-27, all 219 rows: structureSquareFootage on 7 (its structures); kept as published.
    living_area_field="structureSquareFootage",
    record_page=RecordPage(
        template="https://public-cclb.epropertyplus.com/property/{id}",
        id_pattern=r"\d{2,4}-\d{2,3}-\d{3}-\d{1,2}", verified_on="2026-11-11",
        pattern_source="the portal's own code routes a property's details to `/property/${parcelNumber}` (the parcelNumber field of getPublishedProperties) and serves that route without a login",
        verification="opened anonymously in a browser for 3 parcels sampled from the stored read: each page showed its "
                     "parcel number and listing details, and no apply / purchase button"),
    notes="Calhoun County Land Bank Authority (Michigan) ePropertyPlus public portal (public-cclb): every published row read "
          "on list presence; the program (s_custom_0003, e.g. 'Develop This Lot', 'Side Lot') is not mapped.")

# Hennepin County (MN) - tax-forfeited land (public-hennepin, 2026-12-10, owner:
# "We need to get these properties on this site"). The county's Tax-forfeited
# land page (hennepincounty.gov/tfl): "Properties for sale are listed on our
# tax-forfeited land inventory site" = this portal; methods of sale: traditional
# real estate, online auction, over the counter. Read live 2026-12-10: 147 rows,
# all county 'Hennepin'; currentStatus 'For Sale-Auction' 25, 'For Sale-Adjacent
# Owner' 14 (offered to the adjoining owner only - not the public, not read),
# 'Sold' 62, 'Purchase in Process' 29, 'Sold-Pending Claims Review' 13,
# 'Forfeited' 4 (not yet offered). Only 'For Sale-Auction' is read, as AUCTIONS
# (the county sells these at its online auction; the portal publishes no sale
# date). The amount is the portal's own custom field d_custom_0007, labelled
# 'Opening Bid' by its getCustomFieldConfigsV2 (2 of 25 filled; minimumBid is 0
# or empty on every offered row, so it is never read). d_custom_0001 'Appraised
# Value', d_custom_0006 'EMV Value', s_custom_0049 'MLS Link' - not mapped.
# Owner names are not published by the portal.
MN_HENNEPIN_TFL_PAGE = "https://www.hennepincounty.gov/tfl"
MN_HENNEPIN_TAX_FORFEIT = EppConfig(
    source_id="mn_hennepin_tax_forfeit", state="MN", county="Hennepin",
    portal="https://public-hennepin.epropertyplus.com", list_url="https://public-hennepin.epropertyplus.com" + _EPP_LIST,
    offered=(("currentStatus", "For Sale-Auction"),), county_field="county", county_values=("Hennepin",),
    inventory_type=None, record_source="auction",
    id_pattern=r"\d{2}-\d{3}-\d{2}-\d{2}-\d{4}",
    amount_field="d_custom_0007", amount_kind=AmountKind.OPENING_BID, amount_label="Opening Bid",
    columns_verified=True,
    lot_sqft_field="parcelSquareFootage", year_built_field="yearBuilt", living_area_field="structureSquareFootage",
    notes="Hennepin County tax-forfeited land inventory site (ePropertyPlus public portal public-hennepin). Only rows whose "
          "currentStatus reads 'For Sale-Auction' are read (AUCTIONS; no sale date is published); 'For Sale-Adjacent Owner' "
          "(adjoining owners only), sold, pending and forfeited rows are not. The portal's 'Opening Bid' field kept as the opening bid.")

NEW_EPP_SOURCES = (MO_KC_LANDBANK, PA_PITTSBURGH_CITY_PROPERTY, MI_WAYNE_COUNTY_LANDBANK, MI_SAGINAW_LANDBANK,
                   MI_CALHOUN_LANDBANK, MN_HENNEPIN_TAX_FORFEIT)

# Tax-Sale.info (Title Check, LLC - the auction service Michigan county
# treasurers use for their tax-foreclosure auctions; harvesters/otc/adapters/
# tax_sale_info.py). One configuration per county Tax-Sale.info listed in its
# 2026 season, for each of its two lists:
#  * mi_tax_sale_info_auction - the UPCOMING auction catalogs (AUCTIONS):
#    2026-10-26 the 'No Reserve Auction' of October 30, 2026 listed 46
#    county catalogs, 755 lots; a county with no upcoming catalog reads EMPTY
#    (closed, never sold);
#  * mi_tax_sale_info_surplus - the counties' surplus offers (AVAILABLE):
#    "properties that have gone through the auction process already and failed
#    to sell ... sold on a first come first serve basis" (8 counties, 57 lots).
MI_TSI_AUCTIONS = tuple(TSI.TaxSaleInfoConfig(
    source_id="mi_tax_sale_info_auction", state="MI", county=c, kind="auction", list_url=TSI.AUCTIONS_URL,
    amount_kind=AmountKind.OPENING_BID, columns_verified=True,
    notes="Tax-Sale.info (Title Check, LLC) upcoming Michigan tax-foreclosure auction catalogs: each county catalog's own "
          "'Catalog Spreadsheet' (CSV). Minimum Bid kept as the published opening bid; sale date = the auction entry's date. "
          "Past auction catalogs are never read.") for c in TSI.SEASON_COUNTIES)
# Horry County (SC) Treasurer - Delinquent Tax: "2026 Real Estate Delinquent
# list <M.D.YY>" workbook linked from the Delinquent Tax page (updated as
# taxes are paid; the 2026-10-23 file read 2026-10-26: one sheet, title row
# "2026 REAL ESTATE DELINQUENT TAX SALE LIST AS OF 10/23/2026", columns Item
# Number | PIN | Owner Name | New Owner Name | Description | FLC Bid Amount,
# 2,343 rows). The county's own Tax Sale Information document: the sale is
# December 1, 2026; "The delinquent tax collector will present the opening
# bid, which is made on behalf of the Forfeited Land Commission" = the FLC
# Bid Amount (OPENING_BID). Owner names are never mapped. The mobile-home list
# (personal property) is never read. The harvester follows the newest dated
# 'real-estate-delinquent-list-<MMDDYY>' file on every run.
SC_HORRY_DELINQUENT_PAGE = "https://www.horrycountysc.gov/departments/treasurer/delinquent-tax/"
# No fixed document URL is recorded for this source: the workbook is replaced
# as taxes are paid (10-23 -> 11-03 within two weeks) and the harvester picks
# the newest one at run time, so a pinned file name in the registry went stale
# (data-accuracy pass 2026-11-08). The registry's canonical URL (the
# Delinquent Tax page) is the source link.
SC_HORRY_TAX_SALE = TabularConfig(
    source_id="sc_horry_tax_sale", state="SC", county="Horry",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("PIN",), parcel=("PIN",), legal_desc=("Description",), amount=("FLC Bid Amount",)),
    amount_kind=AmountKind.OPENING_BID, id_pattern=r"\d{9,11}", header_required=("PIN", "FLC Bid Amount"),
    list_as_of_pattern=r"real-estate-delinquent-list-(\d{6})", list_as_of_formats=("%m%d%y",),
    document_sheet="*", list_url=SC_HORRY_DELINQUENT_PAGE, document_url=SC_HORRY_DELINQUENT_PAGE, columns_verified=True,
    published_sale_date=("2026-12-01", "'DECEMBER 1, 2026, TAX SALE ... Day and Time: Tuesday, December 1, 2026, beginning at "
                                       "9:00 a.m.' (the Treasurer's 2026 Tax Sale Information document, read 2026-10-29)"),
    notes="Horry County delinquent real-estate tax sale list (the Treasurer's newest dated workbook). The sale is the "
          "county's December 1, 2026 open-bid tax sale (2026 Tax Sale Information document); 'Not all properties advertised "
          "will be sold' (redeemed parcels drop off the updated lists). FLC Bid Amount = the opening bid made for the "
          "Forfeited Land Commission (delinquent taxes, penalties, costs and the current year's taxes).")

# Saguache County (CO) - "2026 Tax Sale" layer (San Luis Valley GIS, item
# beee3cca0e0e4c2382cdcf56166531c7; 900 parcels, edited 2026-09-22): the
# county's 2026 tax lien sale list - TaxSale_Number, TaxSale_Parcel,
# TaxSale_Account, Legal_Description, Total_Due, Deeded_Acres. Owner columns
# and the owner's mailing address (City / State / Zip) are never mapped.
CO_SAGUACHE_TAX_SALE = ArcGisLayerConfig(
    source_id="co_saguache_tax_sale", state="CO", county="Saguache",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    layer_url="https://services1.arcgis.com/zH7gQ37AKcpvTX6d/arcgis/rest/services/2026_Tax_Sale/FeatureServer/204",
    fields=ArcGisFieldMap(case_no="TaxSale_Account", parcel="TaxSale_Parcel", legal_desc="Legal_Description",
                          amount="Total_Due", acreage="Deeded_Acres"),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, list_url=_item("beee3cca0e0e4c2382cdcf56166531c7"),
    columns_verified=True, centroid=True,
    # CO-1 (2026-11-08): the layer carries no date; the Treasurer's own page
    # dates the whole list (data/buyers_guide_answers.csv CO,Saguache,AUCTIONS,
    # schedule, VERIFIED, captured 2026-10-29). Without it all 900 rows read
    # as upcoming auctions after the sale was held.
    published_sale_date=("2026-11-02", "'Annual Tax Lien Auction will be held online, November 2-4, 2026' (the Saguache "
                                       "County Treasurer/Public Trustee page, read 2026-10-29)"),
    # 2026-12-07: the sale days are over and the layer was withdrawn - the
    # service and its ArcGIS item both answer "Item does not exist or is
    # inaccessible" (every run since 2026-12-01), and the publisher's services
    # listing names no later tax-sale layer. A finished, withdrawn list is not
    # a broken reader: it is not requested again; the next-list check looks for
    # a later year's service each run.
    superseded="the county's 2026 tax lien auction was scheduled for November 2-4, 2026 and its list layer has been "
               "withdrawn; the layer published no result",
    successor_service_pattern=r"^(?P<year>20\d\d)_?Tax_?Sale",
    notes="Saguache County 2026 tax lien sale list (layer '2026 Tax Sale'). Total_Due is the advertised amount; the opening "
          "bid is not stated on the layer - kept as a published amount of unspecified kind. No sale date on the layer.")

# Wright County (MN) - "Tax Forfeited Parcels" layer (80 parcels, edited
# 2026-07-08): Status 'Open' (38) / 'Closed' (42), 'Auction Starting Price',
# 'Public Surplus Page' (the county's online auctions on PublicSurplus). Only
# Status 'Open' is read; an AUCTIONS record (the county auctions the parcels
# online), amount = the auction starting price (OPENING_BID).
MN_WRIGHT_TAX_FORFEIT = ArcGisLayerConfig(
    source_id="mn_wright_tax_forfeit", state="MN", county="Wright",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    layer_url="https://services2.arcgis.com/CiQCvRGImIxsaFnM/arcgis/rest/services/Tax_Forfeited_Parcels/FeatureServer/0",
    fields=ArcGisFieldMap(case_no="PID", parcel="PID", legal_desc="LEGAL", amount="Auction_Starting_Price", status="Status",
                          market="EMV__Assessment_2025_", acreage="CalculatedArea"),
    where="Status = 'Open'", require=(("Status", "Open"),), amount_kind=AmountKind.OPENING_BID, centroid=True,
    # The layer's own Public_Surplus attribute (the same value on every Open row, read 2026-10-29) names the county's
    # online auction site - the customer link, never the REST layer (audit B8).
    list_url=MN_WRIGHT_AUCTION_PAGE,
    columns_verified=True,
    notes="Wright County tax-forfeited parcels: Status 'Open' rows only (the county's own status; 'Closed' is not read). "
          "Auction Starting Price kept as the opening bid; sales run on the county's PublicSurplus page. EMV = the 2025 "
          "estimated market value.")

# Hubbard County (MN) - "TFL Sales" (tax-forfeited land sales; 16 rows, all
# Sales_Status 'OTC' = over the counter). Notes (free text) never mapped.
MN_HUBBARD_TFL_OTC = ArcGisLayerConfig(
    source_id="mn_hubbard_tfl_otc", state="MN", county="Hubbard",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    layer_url="https://services.arcgis.com/auNjCUvKlkSqV04X/arcgis/rest/services/TFL_Sales_view/FeatureServer/0",
    fields=ArcGisFieldMap(case_no="Parcel_Number", parcel="Parcel_Number", amount="Minimum_Bid", status="Sales_Status"),
    where="Sales_Status = 'OTC'", require=(("Sales_Status", "OTC"),), amount_kind=AmountKind.OPENING_BID, centroid=True,
    # The county's Tax Forfeited Lands page ("Over the Counter Parcels for Sale"), never the REST layer (audit B8).
    list_url=MN_HUBBARD_TFL_PAGE,
    columns_verified=True,
    notes="Hubbard County tax-forfeited land offered over the counter (Sales_Status 'OTC'). Minimum_Bid when filled.")

# City of Saint Paul (MN) HRA - "HRA Properties" layer (HRA-owned parcels;
# 160 rows): Marketing Status '5 - Available on the open market, subject to
# disposition policy' (32) is read; 'Future marketing' and 'Under
# review/pending sale' are not. Ramsey County.
MN_STPAUL_HRA = ArcGisLayerConfig(
    source_id="mn_stpaul_hra_properties", state="MN", county="Ramsey",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    layer_url="https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services/HRA_Owned_Parcels_for_Sale/FeatureServer/0",
    fields=ArcGisFieldMap(case_no="ParcelID", parcel="ParcelID", address="SiteAddress", legal_desc="Legal_Description",
                          status="Marketing_Status", market="LandHeldForResale_ActVa_EMVTotal"),
    where="Marketing_Status LIKE '5 -%'",
    require=(("Marketing_Status", "5 - Available on the open market, subject to disposition policy"),), centroid=True,
    # The City's "Development Opportunity Sites" page (the HRA's inventory of its property), never the REST layer (audit B8).
    list_url=MN_STPAUL_HRA_PAGE,
    columns_verified=True,
    notes="Saint Paul Housing and Redevelopment Authority land held for resale: Marketing Status '5 - Available on the "
          "open market, subject to disposition policy' only. No price on the layer.")

# Genesee County (MI) Land Bank Authority (Flint) - "Search All Properties"
# (thelandbank.org/find_properties.asp): the Land Bank's inventory as one
# server-side paged table, 25 per page (427 pages, ~10,670 listings,
# 2026-10-26), columns Parcel ID | Address | City | ZIP | Class | Sale Type.
# Sale Type is the Land Bank's own word for how the parcel is sold ('Vacant
# Land', 'Commercial/Industrial', 'Featured Lot for Development', 'Listed with
# Realtor', ...) and is kept verbatim; 'Demolition Program' (a structure in the
# demolition program) is not read as offered.
MI_GENESEE_LANDBANK = PagedTableConfig(
    table=TabularConfig(
        source_id="mi_genesee_landbank", state="MI", county="Genesee",
        source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
        columns=ColumnMap(case_no=("Parcel ID",), parcel=("Parcel ID",), address=("Address",), land_use=("Class",),
                          status=("Sale Type",)),
        status_exclude=("Demolition Program",), id_pattern=r"\d{2}-\d{2}-\d{3}-\d{3}", header_required=("Parcel ID", "Sale Type"),
        list_url="https://www.thelandbank.org/find_properties.asp", columns_verified=True,
        notes="Genesee County Land Bank Authority inventory ('Search All Properties'), every page of the site's own paged "
              "table read in one session. Sale Type kept verbatim; 'Demolition Program' rows are not read. No price per row; "
              "buyers apply on the Land Bank's applications (Lots Available / Residential / Commercial interest forms)."),
    first_url="https://www.thelandbank.org/find_properties.asp?LRCsearch=do",
    next_url="https://www.thelandbank.org/find_properties.asp?LRCsearch=redo",
    # The search form's own Township / City filter (FindTWP), read 2026-10-26: every
    # township and city, with the City of Flint as its four quadrants ('4' = the
    # entire city would overlap them and is not used). The parts must add up to the
    # unfiltered search (checked on every run).
    partition_field="FindTWP",
    partition_values=("01", "02", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17",
                      "18", "40", "41", "46", "47", "51", "52", "53", "55", "56", "57", "58", "59", "60", "61"),
    # Thin-fields sprint (2026-10-27), read live from the sandbox: every result
    # page states the search's size ("10668 properties found."); the 31 parts
    # added up to exactly the unfiltered 10,668 (the six filters answering HTTP
    # 500 every time held none - the site errors on an empty filter, e.g. every
    # empty FindPropclass x quadrant combination). "LRCpage=" re-renders the
    # session's current page and "LRCpage=prev" steps back one, so a 500 on
    # "next" is recovered in place instead of restarting a 111-page part.
    total_pattern=r"(\d[\d,]*)\s+propert(?:y|ies)\s+found",
    stay_data=(("LRCpage", ""),), prev_data=(("LRCpage", "prev"),),
    # 2026-11-30: the site's own "search unavailable" page (HTTP 200, "Sorry, API
    # error 'Exceeded' (code 812)") fails the read at once - it is not an empty part.
    unavailable_pattern=r"property search is temporarily unavail|API error 'Exceeded'")

# Sauk County (WI) Treasurer - "Sauk County Properties for Sale by Offer to
# Purchase" (www.co.sauk.wi.us/treasurer/sauk-county-properties-sale-offer-purchase,
# read 2026-12-01): "Sauk County hereby offers for sale the following described
# parcels of property ... as acquired by Order of In Rem Judgement of Tax
# Foreclosure"; parcels not sold by sealed bid "are then sold by Offer to
# Purchase", and "An Offer to Purchase must meet or exceed the appraised value".
# The page's map (gis.co.sauk.wi.us/TaxDeedPropertiesForSale) draws the
# TaxParcelsForSale service: layer 0 is the county's whole parcel layer (50,916
# features) with the parcels offered marked by PSTLADDRESS = 'OFFER TO PURCHASE'
# (2 on 2026-12-01; layer 1 'Sealed Bid' marks 'SEALED BID': 0). LRSNOTES is
# the land-records system's free-text note (it begins with a dollar figure,
# unlabelled, followed by mailing-address notes) - never mapped: the appraised
# value is not labelled as such on the layer.
WI_SAUK_OFFER_PAGE = "https://www.co.sauk.wi.us/treasurer/sauk-county-properties-sale-offer-purchase"
WI_SAUK_OFFER_TO_PURCHASE = ArcGisLayerConfig(
    source_id="wi_sauk_tax_foreclosure_otp", state="WI", county="Sauk",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    layer_url="https://gis.co.sauk.wi.us/arcgis/rest/services/Sauk/TaxParcelsForSale/MapServer/0",
    fields=ArcGisFieldMap(case_no="PARCELID", parcel="PARCELID", address="SITEADDRESS", acreage="TOTALACREAGE",
                          status="PSTLADDRESS"),
    where="PSTLADDRESS = 'OFFER TO PURCHASE'", require=(("PSTLADDRESS", "OFFER TO PURCHASE"),),
    # No centroid: the map service answers returnGeometry=true with attributes only (read 2026-12-01).
    list_url=WI_SAUK_OFFER_PAGE, columns_verified=True,
    notes="Sauk County tax-foreclosed parcels offered by Offer to Purchase (the parcel layer's own 'OFFER TO PURCHASE' "
          "mark). An offer must meet or exceed the appraised value set by the Public Works & Infrastructure Committee; "
          "no price is published per parcel. The land-records note (LRSNOTES) and owner columns are never mapped.")

# ---------------------------------------------------------------------------
# County lists added 2026-12-10, second batch (owner: "We need to get these
# properties on this site... every county"; same decision as 2026-10-26:
# INTERIM records, APPROVED, legal review pending). Each list was opened live,
# read-only, that day; the comments quote the county's own wording. Owner /
# former-owner columns are never mapped (on the line-printed lists they sit
# inside the part of the line the pattern skips).
# ---------------------------------------------------------------------------

# La Paz County (AZ) - "2026 COMPILED TAX DEEDED PROPERTIES FOR SALE" (Board of
# Supervisors, a text PDF dated 4-06-2026; the 2025 list was dated 3/17/25):
# "Former Owner; Property Description; Total Taxes, Interest, Dues, Penalties &
# Costs". "Written bids must be submitted on a bid form supplied by the Board of
# Supervisors." Each entry's own line "Parcel # 307-02-013 $9,721.90" is read
# (a few such lines lead with the former owner's name, which is skipped).
AZ_LAPAZ_TAX_DEEDED = TabularConfig(
    source_id="az_lapaz_tax_deeded_land", state="AZ", county="La Paz",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Parcel #",), parcel=("Parcel #",),
                      amount=("Total Taxes, Interest, Dues, Penalties & Costs",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED,
    id_pattern=r"\d{3}-\d{2}-\d{3}[A-Z]?\d?",
    line_pattern=r"(?:.* )?Parcel #\s?(\d{3}-\d{2}-\d{3}[A-Z]?\d?) \$([\d,]+\.\d{2})",
    line_columns=("Parcel #", "Total Taxes, Interest, Dues, Penalties & Costs"),
    list_url="https://www.lapaz.gov/DocumentCenter/View/9667/2026-Compiled-Tax-Deeded-Property-List-40626",
    document_url="https://www.lapaz.gov/DocumentCenter/View/9667/2026-Compiled-Tax-Deeded-Property-List-40626",
    columns_verified=True,
    notes="La Paz County Board of Supervisors' 2026 compiled list of tax-deeded properties for sale (dated 4-06-2026). "
          "Written bids on the Board's bid form; cashier's check or cash; $30.00 recording fee per parcel; sold without "
          "warranty. The figure is the list's 'Total Taxes, Interest, Dues, Penalties & Costs' as published - not a "
          "minimum bid or a price.")

# Erie County (PA) Tax Claim Bureau - "2026 REPOSITORY LIST - Includes unsold
# from the January, 2026 Judicial Sale" (XLSX linked as "Repository List" on the
# Tax Sales page; the workbook's own date cell 2026-11-30). Columns PARCEL
# NUMBER, PROPERTY LOCATION/DESCRIPTION, Judical Sale Docket #, Current Status.
# "There is a minimum bid of $250.00" (one minimum for the whole list, not a
# per-parcel figure - not mapped). Current Status 'PENDING' = a bid is pending
# (7 of 167 on 2026-12-10) - not offered.
PA_ERIE_TAX_SALES_PAGE = "https://eriecountypa.gov/departments/tax-claim-and-revenue/tax-sales/"
PA_ERIE_REPOSITORY = TabularConfig(
    source_id="pa_erie_repository", state="PA", county="Erie",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PARCEL NUMBER",), parcel=("PARCEL NUMBER",),
                      legal_desc=("PROPERTY LOCATION/DESCRIPTION",), status=("Current Status",)),
    amount_kind=AmountKind.NOT_PUBLISHED, status_exclude=("PENDING",),
    header_required=("PARCEL NUMBER", "Current Status"),
    id_pattern=r"\d{2}-\d{3}-\d{3}\.\d-\d{3}\.\d{2}",
    document_sheet="*",
    list_url=PA_ERIE_TAX_SALES_PAGE,
    document_url="https://eriecountypa.gov/wp-content/uploads/2026/12/2026-Repository-List-PUBLIC.xlsx",
    columns_verified=True,
    notes="Erie County Tax Claim Bureau repository list (unsold from the January 2026 judicial sale), linked from the "
          "Tax Sales page. 'There is a minimum bid of $250.00 and this must be in the form of a MONEY ORDER at the time "
          "of bid.' Bids are accepted in person; the two outside taxing authorities and Erie County Council approve. "
          "Rows whose Current Status reads 'PENDING' (a bid pending) are not offered.")

# Schuylkill County (PA) Tax Claim Bureau - "Repository Listing as of 7-13-26"
# (the Repository page's current list; "Properties unsold at the Judicial Sale
# are placed in the Repository. Properties in the Repository may be sold without
# notice. Bids must be approved by all taxing districts"). A text PDF table:
# PARCEL, PROPERTY LOCATION, OWNER, OPENING BID - OWNER is never mapped.
PA_SCHUYLKILL_REPOSITORY_PAGE = "https://schuylkillcountytaxclaim.com/repository/"
PA_SCHUYLKILL_REPOSITORY = TabularConfig(
    source_id="pa_schuylkill_repository", state="PA", county="Schuylkill",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PARCEL",), parcel=("PARCEL",), address=("PROPERTY LOCATION",), amount=("OPENING BID",)),
    amount_kind=AmountKind.OPENING_BID,
    header_required=("PARCEL", "OPENING BID"),
    id_pattern=r"\d{2}-\d{2}-\d{4}\.\d{3}",
    list_url=PA_SCHUYLKILL_REPOSITORY_PAGE,
    document_url="https://schuylkillcountytaxclaim.com/wp-content/uploads/2026/07/Schuylkill-Repository-as-of-7-13-26.pdf",
    columns_verified=True,
    notes="Schuylkill County Tax Claim Bureau repository listing as of 7-13-26 (properties unsold at the judicial sale). "
          "Bids must be approved by all taxing districts; registration and affidavit forms on the Repository page. "
          "'OPENING BID' kept as published.")

# St. Louis County (MN) Land and Minerals - "Winter 2026-27 Tax-Forfeited
# Settlement Sale Available List" (a 104-page book, created 2026-11-20): "All of
# the properties listed in this booklet are now available for immediate
# purchase over the counter on a first come, first served basis for the total
# price listed on each tract. Offers to purchase for less than what is listed
# cannot be accepted." Each tract opens with one line "Tract N <TOWN> <PIN>
# $<price> <acres> acres <id>"; that line is read (the first PIN of a
# several-parcel tract).
MN_STLOUIS_TFL_PAGE = ("https://www.stlouiscountymn.gov/departments-a-z/land-minerals/sales-and-contracts/"
                       "tax-forfeited-land-sales")
MN_STLOUIS_SETTLEMENT_SALE = TabularConfig(
    source_id="mn_stlouis_settlement_sale", state="MN", county="St. Louis",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PIN",), parcel=("PIN",), amount=("Sale Price",)),
    amount_kind=AmountKind.FIXED_PURCHASE_PRICE,
    id_pattern=r"\d{3}-\d{4}-\d{5}",
    line_pattern=r"Tract \d+ .*? (\d{3}-\d{4}-\d{5})(?:, [0-9, ]+)? \$([\d,]+\.\d{2}) .*",
    line_columns=("PIN", "Sale Price"),
    list_url=MN_STLOUIS_TFL_PAGE,
    document_url="https://www.stlouiscountymn.gov/LinkClick.aspx?fileticket=J-9E_tSzb_U%3d&portalid=0",
    columns_verified=True,
    notes="St. Louis County Land and Minerals Department Winter 2026-27 tax-forfeited settlement sale available list: "
          "available over the counter, first come, first served, 'for the total price listed on each tract'; offers "
          "for less cannot be accepted. Buyers with delinquent St. Louis County taxes may not buy.")

# Itasca County (MN) Real Estate - "2026 - ITASCA COUNTY TAX-FORFEITED PROPERTY :
# AVAILABLE OVER-THE-COUNTER" (the "OTC General Listing", revised 8/18/2026):
# TRACT, ACRES, PID, PROPERTY ADDRESS - DESCRIPTION, LOCATION, SEC-TWP-RGE,
# APPRAISED VALUE. And the "2026 TAX-FORFEITED EMV AUCTION, December 14, 2026 -
# January 12, 2027" listing (TRACT, ACRES, PID #, ADDRESS / LOCATION,
# DESCRIPTION, SEC-TWP-RGE, EMV, SPECIALS). Each parcel's own line is read
# (PID and its dollar figure); description lines carry no PID.
MN_ITASCA_REAL_ESTATE_PAGE = "https://www.itascacountymn.gov/304/Real-Estate"
MN_ITASCA_OTC = TabularConfig(
    source_id="mn_itasca_tax_forfeited_otc", state="MN", county="Itasca",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PID",), parcel=("PID",), amount=("APPRAISED VALUE",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED,
    id_pattern=r"\d{2}-\d{3}-\d{4}",
    line_pattern=r"(?:\S+ )?\d*\.\d+ (\d{2}-\d{3}-\d{4}) .* \$ ?([\d,]+\.\d{2})",
    line_columns=("PID", "APPRAISED VALUE"),
    list_url=MN_ITASCA_REAL_ESTATE_PAGE,
    document_url="https://www.itascacountymn.gov/DocumentCenter/View/12921/2026-OTC-General-Listing---Revised-8182026",
    columns_verified=True,
    notes="Itasca County tax-forfeited property available over the counter (2026 OTC General Listing, revised "
          "8/18/2026). The figure is the list's 'APPRAISED VALUE' column as published.")
MN_ITASCA_EMV_AUCTION = TabularConfig(
    source_id="mn_itasca_emv_auction", state="MN", county="Itasca",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("PID #",), parcel=("PID #",), amount=("EMV",)),
    amount_kind=AmountKind.OPENING_BID,
    id_pattern=r"\d{2}-\d{3}-\d{4}",
    line_pattern=r"(?:\S+ )?\d*\.\d+ (\d{2}-\d{3}-\d{4})(?: \*)? .* \$ ?(\d[\d ,]*\.\d{2}) \$ ?(?:\d[\d ,]*\.\d{2}|-)",
    line_columns=("PID #", "EMV"),
    published_sale_date=("2026-12-14", "ITASCA COUNTY 2026 TAX-FORFEITED EMV AUCTION December 14, 2026 - January 12, 2027"),
    list_url=MN_ITASCA_REAL_ESTATE_PAGE,
    document_url="https://www.itascacountymn.gov/DocumentCenter/View/13162/EMV-Auction-Listing-12-14-2026",
    columns_verified=True,
    notes="Itasca County 2026 tax-forfeited EMV auction, December 14, 2026 - January 12, 2027. The EMV column is the "
          "auction's starting figure as published.")

# Crow Wing County (MN) - "2026 Over the Counter List 12/08/2026"
# (DocumentCenter 23837, 8 pages): a text PDF table - Tract, Description,
# Approx. Lot Size (acres), RE Code(s), Appraised Value, Specials, Sales Price,
# Remarks, Timber Value. 'Sales Price' (appraised value plus specials, as
# printed) is kept. A tract of several parcels carries all its RE codes in one
# cell; a cell that is not RE codes ("TRACT: ...", "PART OF ...") is not read.
MN_CROWWING_OTC = TabularConfig(
    source_id="mn_crowwing_otc", state="MN", county="Crow Wing",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("RE Code(s)",), parcel=("RE Code(s)",), legal_desc=("Description",),
                      amount=("Sales Price",)),
    amount_kind=AmountKind.FIXED_PURCHASE_PRICE,
    header_required=("RE Code(s)", "Sales Price"),
    id_pattern=r"\d{4}[0-9A-Z]\d{3}(?:(?: &|,) \d{4}[0-9A-Z]\d{3})*,?",
    list_url="https://www.crowwing.gov/DocumentCenter/View/23837",
    document_url="https://www.crowwing.gov/DocumentCenter/View/23837",
    columns_verified=True,
    notes="Crow Wing County 2026 over-the-counter list of tax-forfeited land (12/08/2026). 'Sales Price' kept as "
          "published (appraised value plus specials).")

NEW_TABLE_SOURCES_2026_12_10 = (AZ_LAPAZ_TAX_DEEDED, PA_ERIE_REPOSITORY, PA_SCHUYLKILL_REPOSITORY,
                                MN_STLOUIS_SETTLEMENT_SALE, MN_ITASCA_OTC, MN_ITASCA_EMV_AUCTION, MN_CROWWING_OTC)

NEW_TABLE_SOURCES = (SC_HORRY_TAX_SALE, CO_SAGUACHE_TAX_SALE, MN_HUBBARD_TFL_OTC, MN_STPAUL_HRA, MN_WRIGHT_TAX_FORFEIT,
                     WI_SAUK_OFFER_TO_PURCHASE, SC_GREENVILLE_FLC) + NEW_TABLE_SOURCES_2026_12_10
# Wright County (MN) was configured and read live (38 'Open' rows, 2026-10-26)
# but held until the Minnesota page's customer copy (app.js
# EXPANSION_LEDGER_COPY) named it - the state-rules engine fails a tracked
# ledger whose copy denies it. The copy was updated 2026-10-27 (owner
# approval), so it is scheduled with the other new sources.
# Genesee (MI) is configured and its reader tested, but HELD (not scheduled):
# read from the sandbox 2026-10-26, the site answers HTTP 500 at random about
# every 50-60 pages and on six township filters every time; a 500 mid-session
# moves its server-side page cursor, so the largest part (Flint quadrant 40,
# 123 pages) failed on all three attempts. Every failed read is FAILED (nothing
# written, nothing closed), but each try costs ~15 minutes of requests. Next
# step: split the big Flint quadrants further (FindPropclass within FindTWP),
# then add it to SOURCES["MI"], ledgers, permissions and the terms table.
# 2026-10-27 (thin-fields sprint): exact stated totals + in-place session
# recovery; a full live read from the sandbox was COMPLETE (10,668 listings =
# the stated total, 10,190 kept, two random 500s recovered in place, quadrant
# 40 read whole - docs/enrich-thin-fields-2026-10-27.md). Still not scheduled:
# adding it to SOURCES["MI"] lengthens the MI expansion leg by ~15-50 minutes
# of requests (runner vs sandbox latency) and needs the workflow change (owner / workflow
# session), plus ledgers, permissions and the terms table.
# 2026-11-30 (source audit, live from a workstation, plain HTTPS, project UA):
# STILL HELD - the site now enforces a backend usage quota. Run 1 read the
# unfiltered search (stated total 10,582), then the parts; after ~200
# requests (14 random HTTP 500s on the way) every search - unfiltered and
# filtered - answered HTTP 200 with "The property search is temporarily
# unavailible. Sorry, API error 'Exceeded' (code 812)". The parts summed to
# 4,131 of 10,582 and the read was FAILED (nothing would be written). Run 2,
# minutes later: the unfiltered search answered, then every township part got
# the quota page; a probe after that got it on the unfiltered search too. A
# full read needs ~450
# requests, so a daily read would exhaust the Land Bank's quota and take its
# public search offline for its own visitors. Do not schedule it until the
# Land Bank provides an export / bulk file or states a request budget a full
# read fits in. The reader now FAILS on that page (unavailable_pattern) instead
# of counting it as an empty part.
HELD_SERVER_ERRORS = (MI_GENESEE_LANDBANK,)

MI_TSI_SURPLUS = tuple(TSI.TaxSaleInfoConfig(
    source_id="mi_tax_sale_info_surplus", state="MI", county=c, kind="surplus", list_url=TSI.SURPLUS_URL,
    inventory_type=InventoryType.POST_SALE, amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, columns_verified=True,
    notes="Tax-Sale.info surplus property catalogs: lots that failed to sell at the county's tax-foreclosure auction, "
          "re-offered first come first served through the site's surplus lot request form. The catalog's 'Minimum Bid' is "
          "kept as a published amount of unspecified kind.") for c in TSI.SURPLUS_COUNTIES)
# ---------------------------------------------------------------------------
# Oklahoma county treasurers on oktaxrolls.com (2026-12-10). The site hosts the
# official Treasurer pages of 73 Oklahoma counties (https://oktaxrolls.com/
# links county/<Name>); a county's "County Owned" list - property the county
# bought in at its June resale and now offers by bid - is a file linked from the
# page's Menu. Pittsburg County's Treasurer pointed to its list there by e-mail
# on 2026-12-10. Survey of every county page (counts only):
# docs/review/ok-oktaxrolls-county-owned-2026-12-10.md. The file name changes
# with each upload, so the harvester reads the county page on every run and
# follows its one County Owned link (tabular.find_document_link); the PDF URL
# is never pinned. The site refuses curl's default User-Agent (403) and serves
# the browser headers harvest_expansion.py already sends; requests are spaced
# (OKTR_PAUSE_SECONDS). Only text PDFs are read: scanned lists (Grady, Hughes,
# Jefferson, Osage, Pushmataha, Sequoyah), Word files (Beckham, Comanche,
# Washington) and lists revised years ago (Logan 2021, Wagoner 2019) are not.
# A "Previous Owner" column (Caddo, Mayes) and Pittsburg's parenthesised name
# after the parcel number are never mapped. Same owner decision as the
# 2026-10-26 sprint: INTERIM permission records, publication APPROVED, legal
# review pending.
# ---------------------------------------------------------------------------
OKTR_HOME = "https://oktaxrolls.com/"
OKTR_LINK = r"county[\s_-]*owned|countyowned|co\.?\s*owned"
OKTR_LINK_EXCLUDE = r"instruction|\bbid\b|guideline|procedure|message|\bform\b|packet"
# An Oklahoma parcel number as the county prints it (0000-15-09N-17E-0-107-02).
# Kept exactly as printed, including the lists' own slips seen on 2026-12-10: a
# letter in a segment, a fifth segment of up to three characters, a last
# segment of one digit, a missing fifth segment.
OK_PARCEL_ID = r"[0-9A-Z]\d{3}-\d{2}-\d{2,3}[A-Z]?-\d{2,3}[A-Z]?(?:-[0-9A-Z]{1,3})?-\d{3}-\d{1,2}"
OKTR_READ = "2026-12-10"


def _oktr(county: str, page: str, *, columns: ColumnMap, notes: str, amount_kind: AmountKind = AmountKind.NOT_PUBLISHED,
          id_pattern: str = OK_PARCEL_ID, **kw) -> TabularConfig:
    slug = re.sub(r"[^a-z]", "", county.lower())
    return TabularConfig(
        source_id=f"ok_{slug}_county_owned", state="OK", county=county,
        source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
        columns=columns, amount_kind=amount_kind, id_pattern=id_pattern,
        # Every parcel number printed anywhere in the file must be a row read
        # (a table cell the PDF split never disappears silently).
        text_id_pattern=OK_PARCEL_ID if id_pattern == OK_PARCEL_ID else None,
        list_url=f"{OKTR_HOME}county/{page}", document_link_pattern=OKTR_LINK, document_link_exclude=OKTR_LINK_EXCLUDE,
        columns_verified=True, notes=notes, **kw)


OKTR_COUNTY_OWNED = (
    # "COUNTY OWNED PROPERTY LIST UPDATED: <date>", printed as text blocks:
    # resale month, account number, parcel number (sometimes followed by a
    # parenthesised name - never read), then the legal description lines.
    _oktr("Pittsburg", "Pittsburg", document_format="pdf_text_blocks",
          columns=ColumnMap(case_no=("PARCEL",), parcel=("PARCEL",), legal_desc=("LEGAL DESCRIPTION",)),
          block_start=r"\d{1,2}/\d{4}",
          line_pattern=r"\d{1,2}/\d{4}\n\d{3,7}\n(" + OK_PARCEL_ID + r")(?:[ ]*\([^()\n]*\))?(?:\n(.+))?",
          line_columns=("PARCEL", "LEGAL DESCRIPTION"),
          text_as_of_pattern=r"UPDATED:\s*(\d{1,2}/\d{1,2}/\d{4})",
          notes="Pittsburg County Treasurer 'County Owned Property List' (oktaxrolls.com Menu -> County Owned List; the "
                "Treasurer's e-mail of 2026-12-10 points to it). Property the county holds after its resale, offered by "
                "bid through the Treasurer. No price is printed per parcel."),
    _oktr("Garvin", "Garvin", columns=ColumnMap(case_no=("Parcel",), parcel=("Parcel",), legal_desc=("Legal Description",),
                                                amount=("Amount",)),
          amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, header_required=("Parcel", "Amount"),
          text_as_of_pattern=r"as of\s+(\d{1,2}/\d{1,2}/\d{2,4})",
          notes="Garvin County Treasurer 'COUNTY OWNED PROPERTY as of <date>' (table: Parcel, Legal Description, Town, Amount, "
                "Resale Date). The Amount column is kept as published - never called a price or a minimum bid."),
    _oktr("Le Flore", "LeFlore", columns=ColumnMap(case_no=("PARCEL NUMBER",), parcel=("PARCEL NUMBER",), amount=("TOTAL",)),
          amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, header_required=("PARCEL NUMBER", "TOTAL"),
          text_as_of_pattern=r"LAST UPDATED\s+(\d{1,2}/\d{1,2}/\d{4})",
          notes="Le Flore County Treasurer 'County Owned Property Information' (table: school district, parcel number, book / "
                "page, taxes, liens, total, map). The TOTAL column (taxes plus liens) is kept as published - not a price. "
                "Bids on the county's 'Proposed Bid on County Owned Property' form."),
    _oktr("Ottawa", "Ottawa", columns=ColumnMap(case_no=("Parcel",), parcel=("Parcel",), legal_desc=("Legal Description",)),
          header_required=("Parcel", "Legal Description"),
          list_as_of_pattern=r"(\d{1,2}-\d{1,2}-\d{4})", list_as_of_formats=("%m-%d-%Y",),
          notes="Ottawa County 'County-Owned Properties' list (table: Tax ID, Parcel, Address/Lot, size, Legal Description, "
                "Location, area, undivided-interest note), dated in its file name. Bids under the county's published "
                "County-Owned Properties Bid Process. No price is printed per parcel."),
    _oktr("Caddo", "Caddo", columns=ColumnMap(case_no=("ACCT #",), legal_desc=("Legal Description",), amount=("Beginning Bid",)),
          amount_kind=AmountKind.OPENING_BID, id_pattern=r"\d{1,6}", header_required=("ACCT #", "Beginning Bid"),
          notes="Caddo County Treasurer 'County Owned Property' (Commissioner's Sale procedures, O.S. 68 3135, then a table: "
                "account, previous owner - never read -, legal description, year acquired, beginning bid). Identified by the "
                "account number as printed; the beginning bid is the published opening bid."),
    _oktr("Mayes", "Mayes", columns=ColumnMap(case_no=("PARCEL ID",), parcel=("PARCEL ID",), legal_desc=("ACRES / LOTS",),
                                              amount=("AMT DUE AT SALE",)),
          amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, header_required=("PARCEL ID", "AMT DUE AT SALE"),
          notes="Mayes County Treasurer 'County Owned Property' (table: sale year, tax id, parcel id, school district, town, "
                "acres / lots, amount due at sale, expenses, liens, previous owner - never read). The amount due at sale is "
                "kept as published - not a price."),
    # "COUNTY OWNED PROPERTY - Currently, we do not have any county owned property."
    _oktr("Rogers", "Rogers", columns=ColumnMap(case_no=("PARCEL",), parcel=("PARCEL",)),
          document_empty_patterns=(r"do not have any county\s+owned property",),
          notes="Rogers County Treasurer 'County Owned Property' file. Read 2026-12-10 it states the county holds no county "
                "owned property (EMPTY); a list posted there later is read the same way as the other counties' tables."),
)
OKTR_SOURCE_IDS = frozenset(c.source_id for c in OKTR_COUNTY_OWNED)
SOURCE_READ_DAYS.update({sid: OKTR_READ for sid in OKTR_SOURCE_IDS})
SOURCE_READ_EVIDENCE.update({sid: (f"live read {OKTR_READ} of the county's oktaxrolls.com page and its County Owned file "
                                   "(docs/review/ok-oktaxrolls-county-owned-2026-12-10.md)",) for sid in OKTR_SOURCE_IDS})

# ---------------------------------------------------------------------------
# Big-county lists (2026-12-16, owner: "add everything missing";
# docs/new-sources-2026-10-26.md, section "2026-12-16"). Every page and file
# below was read LIVE from a workstation on 2026-12-16 as taxdeed-scraper/1.0
# (plain HTTPS; no form, login, acceptance page or challenge), and the
# harvester reads them with the same User-Agent (project_user_agent). Same
# owner decision as the 2026-10-26 sprint: INTERIM permission records expiring
# 2027-04-12, publication APPROVED, legal review pending. The one exception is
# New Orleans: NORA's dataset is published under CC0 1.0.
# ---------------------------------------------------------------------------
BIG_COUNTY_READ = "2026-12-16"

# New Orleans Redevelopment Authority - "Uncommitted Property Inventory" on the
# City's open-data portal: "This is a listing of all properties in NORA's
# inventory that are not under contract." 214 rows, updated 2026-11-10, CC0
# 1.0. No price. NORA sells through auctions, its Lot Next Door program and
# requests for applications; the page takes expressions of interest. (The
# City's own tax-adjudicated property is a different stock: its Treasury page
# says those sales are suspended while it changes vendor - nothing to read.)
LA_NORA_DATASET = "https://data.nola.gov/d/5ktx-e9wc"
LA_NORA_UNCOMMITTED = TabularConfig(
    source_id="la_nora_uncommitted", state="LA", county="Orleans",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("identifier",), parcel=("geopin_2",), address=("property_address",), land_use=("property_type",)),
    amount_kind=AmountKind.NOT_PUBLISHED,
    header_required=("identifier", "property_address", "geopin_2"), id_pattern=r"[A-Z]{2,4}\d{5,7}(?:[-_ ]?[0-9A-Z]{1,3})?",
    list_url=LA_NORA_DATASET, purchase_url="https://www.noraworks.org/opportunities",
    purchase_url_kind=PurchaseUrlKind.PURCHASE_INSTRUCTIONS, document_url="https://data.nola.gov/resource/5ktx-e9wc.csv?$limit=5000",
    columns_verified=True, project_user_agent=True,
    notes="New Orleans Redevelopment Authority properties not under contract (City of New Orleans open data, CC0 1.0). "
          "No price is published; NORA sells through auctions, Lot Next Door and requests for applications.")

# Philadelphia Land Bank - "Available Properties in Philadelphia". The Land
# Bank's own map (phillylandbank.org/view-properties-map/) draws the City's
# LAMAAssets layer with the four statuses below; every other status (On Hold,
# Not Available, Processing Applicant, Sale Pending, RFP Released, ...) is not
# read. First read 2026-10-25 (closed PR #184), re-read 2026-12-16: 1,767 rows,
# layer edited the same day. mapreg_1 (registry map number) is filled and
# unique; opabrt is the OPA account. `agency` is an owner column, never mapped.
PHL_AVAILABLE_STATUSES = ("Owned - Available", "Owned - Available (Garden Agreement)",
                          "Owned - Available (no construction permitted)", "Owned - Available (not for SY)")
PA_PHILADELPHIA_LAMA = ArcGisLayerConfig(
    source_id="pa_philadelphia_lama_available", state="PA", county="Philadelphia",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    layer_url="https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/LAMAAssets/FeatureServer/0",
    fields=ArcGisFieldMap(case_no="mapreg_1", parcel="opabrt", address="location", status="status_1"),
    where=" OR ".join(f"(STATUS_1 = '{s}')" for s in PHL_AVAILABLE_STATUSES),
    centroid=True,
    list_url="https://phillylandbank.org/view-properties-map/",
    purchase_url="https://phillylandbank.org/acquisition-and-disposition-policies-landing/",
    purchase_url_kind=PurchaseUrlKind.PURCHASE_INSTRUCTIONS, columns_verified=True,
    notes="City of Philadelphia surplus-property layer, filtered with the Philadelphia Land Bank's own 'Available "
          "Properties in Philadelphia' map definition. No price: the Land Bank sets a valuation price and takes an offer "
          "price with an application (Disposition Policies, Nov 2025).")

# Pennsylvania repositories ("repository for unsold properties": parcels left
# after a county's upset and judicial sales).

# Beaver County Tax Claim Bureau - "Repository List" (an Excel query printed to
# PDF, created 2026-09-01, 46 pages): PARID, Owner Name, PADDR1, PADDR3, Legal 1,
# COST_TOTAL at fixed positions, no ruling lines. The owner column is cut away
# by position. The page: "The minimum bid acceptable to the Tax Claim Bureau
# will be the record costs as they appear on the dockets".
PA_BEAVER_PAGE = "https://www.beavercountypa.gov/departments/assessment-office/sale-of-property-from-the-repository"
PA_BEAVER_REPOSITORY = TabularConfig(
    source_id="pa_beaver_repository", state="PA", county="Beaver",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PARID",), parcel=("PARID",), address=("PADDR1",), legal_desc=("Legal 1",),
                      amount=("COST_TOTAL",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED,
    header_required=("PARID", "COST_TOTAL"), id_pattern=r"\d{12}", text_id_pattern=r"\d{12}",
    pdf_columns=(("PARID", 52), (None, 106), ("PADDR1", 350), ("PADDR3", 457), ("Legal 1", 547), ("COST_TOTAL", 683)),
    exclude_rows=(("legal_desc", r"^LEASED LAND"),),  # a mobile home on leased land: no land is sold
    list_url=PA_BEAVER_PAGE, document_url="https://taxclaimvbx.beavercountypa.gov/repository/repository.pdf",
    columns_verified=True, project_user_agent=True,
    notes="Beaver County repository of unsold property (list created 2026-09-01). The figure is the list's COST_TOTAL; the "
          "county says the minimum bid is 'the record costs as they appear on the dockets'. A sale needs every taxing "
          "authority's written consent.")

# Blair County Tax Claim Bureau - "REPOSITORY LIST ... UPDATE 12/08/2026" (PDF
# table linked from Property Lists): CAMA #, Reputed Owner (never mapped),
# Property Desc./SITUS, Map Number, Land Use, Year. Land Use 'T' rows are the
# trailers - personal property, not read. No price.
PA_BLAIR_REPOSITORY = TabularConfig(
    source_id="pa_blair_repository", state="PA", county="Blair",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("CAMA #",), parcel=("Map Number",), address=("Property Desc./SITUS",), land_use=("Land Use",)),
    amount_kind=AmountKind.NOT_PUBLISHED, header_required=("CAMA #", "Map Number", "Land Use"),
    id_pattern=r"\d{8}", compact=("parcel",), exclude_rows=(("land_use", r"^T$"), ("address", r"\bTRAILER\b|MOBILE HOME")),
    list_url="https://www.blaircountypa.gov/departments/tax-claim/property-lists",
    document_link_pattern=r"^Repository List \|", text_as_of_pattern=r"UPDATE\s+(\d{1,2}/\d{1,2}/\d{4})",
    columns_verified=True, project_user_agent=True,
    notes="Blair County repository list. 'The posted Repository List is to be used as a guideline and may include "
          "properties that have recently been sold or are pending sale approval' - call the Bureau first. Bids on the "
          "county's form, by mail or in person; every taxing district must consent. No price is printed.")

# Delaware County Tax Claim Bureau - "REPOSITORY LIST OF UNSOLD PROPERTIES,
# UPDATED 9/25/2026" (PDF, one folio number and location per line, no owner).
# "All parcels on the Repository List are available for purchase. The bid
# starts at $1,000.00" - one figure for the whole list, not per parcel.
PA_DELAWARE_REPOSITORY = TabularConfig(
    source_id="pa_delaware_repository", state="PA", county="Delaware",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Folio",), parcel=("Folio",), address=("Location",)),
    amount_kind=AmountKind.NOT_PUBLISHED, id_pattern=r"\d{2}-\d{2}-\d{5}-\d{2}",
    document_format="pdf_text_lines", line_pattern=r"(\d{2}-\d{2}-\d{5}-\d{2}) (.+)", line_columns=("Folio", "Location"),
    list_url="https://www.delcopa.gov/treasurer/repositorysale",
    document_link_pattern=r"RepositorySaleList|^\W*Repository List\W* \|",
    text_as_of_pattern=r"UPDATED\s+(\d{1,2}/\d{1,2}/\d{4})", columns_verified=True, project_user_agent=True,
    notes="Delaware County repository list. 'The bid starts at $1,000.00'; a municipality's consent letter, the county's "
          "bid application and a notarized affidavit come first, and each parcel carries a $250.00 county fee. 'GRD' on "
          "the list means ground only, no structure.")

# Venango County Tax Claim Bureau - "REPOSITORY FOR UNSOLD PROPERTIES, Updated
# November 9, 2026" (27 pages of text blocks): owner, map number and location
# on one line, acreage and kind on the next. The owner opens the line and is
# matched, never captured. An asterisk = "we are no longer accepting bids";
# MOBILE HOME / IMP W/O LAND rows are buildings without land. Neither is read.
VENANGO_ID = r"\d{2},\d{3}\.-[0-9A-Z]{3,4}\.{1,2}-[0-9A-Z]{3}"
PA_VENANGO_REPOSITORY = TabularConfig(
    source_id="pa_venango_repository", state="PA", county="Venango",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Map Number",), parcel=("Map Number",), address=("Location",), legal_desc=("Description",),
                      status=("Bids",)),
    amount_kind=AmountKind.NOT_PUBLISHED, id_pattern=VENANGO_ID,
    document_format="pdf_text_blocks", block_start=r".*" + VENANGO_ID + r".*",
    line_pattern=r"(\*?)[^\n]*?(" + VENANGO_ID + r")[ ]?([^\n]*)(?:\n[^\n]*?((?:\d*\.?\d+ ACRES?|MOBILE HOME|IMP W/O|TRAILER)[^\n]*))?.*",
    line_columns=("Bids", "Map Number", "Location", "Description"),
    exclude_rows=(("status", r"^\*"), ("legal_desc", r"MOBILE HOME|W/O LAND|TRAILER")),
    list_url="https://www.venangocountypa.gov/departments/tax_claim_bureau.php",
    document_link_pattern=r"Reposit[ao]ry List", text_as_of_pattern=r"Updated\s+([A-Z][a-z]+ \d{1,2}, \d{4})",
    columns_verified=True, project_user_agent=True,
    notes="Venango County repository for unsold properties. 'It is the decision of the taxing authorities to accept or "
          "reject your bid'; up to 60 days. The list states one minimum bid of $1,000.00 for the properties added in 2026 "
          "and $500.00 for mobile homes, not a figure per parcel.")

# Elk County Tax Claim Bureau - "Repository Sale Properties": one post per
# property on the county's own site (86 on 2026-12-16), read once as the site's
# JSON listing. Owner is printed in every post and cut away before a row is
# built. 'BUILDING ONLY' and 'DEMOLITION ONLY' posts are not land sales and are
# not read; nor is a parcel number ending in a numeric suffix (.009), which the
# county uses for a building on someone else's land. Coal and mineral rights
# stay, and say so in their own description.
PA_ELK_REPOSITORY = TabularConfig(
    source_id="pa_elk_repository", state="PA", county="Elk",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Parcel Number",), parcel=("Parcel Number",), address=("Address",), legal_desc=("Title",)),
    amount_kind=AmountKind.NOT_PUBLISHED, id_pattern=r"\d{2}-[0-9A-Z.-]+(?:/\d{4,6})?", compact=("case_no", "parcel"),
    line_columns=("Ref", "Address", "Financial informations", "Details", "Parcel Number", "School District", "Owner",
                  "Deed Information", "Assessed Value", "Minimum Bid"),
    exclude_rows=(("legal_desc", r"BUILDING ONLY|DEMOLITION ONLY|\bBUILDING\b|MOBILE HOME|TRAILER"), ("case_no", r"\.\d{3}(?:/|$)")),
    list_url="https://countyofelkpa.gov/repository-sale-properties/", columns_verified=True, project_user_agent=True,
    notes="Elk County repository properties ('available at any time to bid on'). 'The minimum bid is $500.00'; bids on the "
          "county's purchase application; the county, municipality and school district have 30 days to approve or deny.")
PA_ELK_JSON = "https://countyofelkpa.gov/wp-json/wp/v2/repositorysaleproper?per_page=100&_fields=id,title,content"

# Weld County (CO) Treasurer - "<MONTH> <YEAR>, COUNTY HELD LIENS AVAILABLE FOR
# ASSIGNMENT (XLS)" on the Tax Lien Sale page, replaced monthly (the link is
# found on every run). Certificate #, Tax Account(s), Situs Address, Owners
# (never mapped), Lien Amount. The file's own key: "Mxxxxxxx=Manufactured Home,
# Rxxxxxxx=Real Property" - only real-property accounts are read.
CO_WELD_COUNTY_HELD = TabularConfig(
    source_id="co_weld_county_held_liens", state="CO", county="Weld",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("Certificate #",), certificate_no=("Certificate #",), parcel=("Tax Account(s)",),
                      address=("Situs Address",), amount=("Lien Amount",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED,
    header_required=("Certificate #", "Tax Account(s)", "Lien Amount"),
    id_pattern=r"\d{4}-\d{5}(?:-\d{1,2})?", exclude_rows=(("parcel", r"^M\d"),), document_format="xls",
    list_url="https://www.weld.gov/Government/Departments/Treasurer-Public-Trustee/Treasurer/Tax-Lien-Sale-Information",
    document_link_pattern=r"COUNTY HELD LIENS AVAILABLE", columns_verified=True, project_user_agent=True,
    notes="Weld County Treasurer's county-held liens available for assignment (monthly XLS). 'Contact our office prior to "
          "submitting certified funds and verify that the lien is still available and what the current total is'; a $5.00 "
          "assignment fee per lien. Lien Amount kept as published.")

# Clear Creek County (CO) Treasurer - "County held Tax Lien Certificates (PDF)",
# "available for purchase on a first come first served basis". A PDF table; the
# price column's own label names its month ("PURCHASE PRICE (DEC 2026)").
# ASSESSED OWNER is never mapped.
CO_CLEAR_CREEK_COUNTY_HELD = TabularConfig(
    source_id="co_clear_creek_county_held_liens", state="CO", county="Clear Creek",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("TAX CERT #",), certificate_no=("TAX CERT #",), parcel=("Parcel ID",), legal_desc=("LEGAL",),
                      amount=("PURCHASE PRICE*",)),
    amount_kind=AmountKind.FIXED_PURCHASE_PRICE, header_required=("TAX CERT #", "Parcel ID"),
    id_pattern=r"\d{4}-\d{5}", text_id_pattern=None,
    list_url="https://clearcreekcounty.us/329/County-held-Tax-Lien-Certificates",
    document_link_pattern=r"County held Tax Lien Certificates \(PDF\)", columns_verified=True, project_user_agent=True,
    notes="Clear Creek County Treasurer's county-held tax lien certificates, first come first served, by cashier's check at "
          "the Treasurer's office. The figure is the list's 'PURCHASE PRICE' for the month its own label names; it rises "
          "monthly. Most are undivided interests in mining claims.")

# Polk County (MN) - "Forfeited Property Currently for Sale": a page table
# (Parcel Number, City or Township, Purchase Price, Forfeited Year). On
# 2026-12-16 its one row reads "None available at this time." (EMPTY).
MN_POLK_FORFEITED = TabularConfig(
    source_id="mn_polk_tax_forfeited", state="MN", county="Polk",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Parcel Number",), parcel=("Parcel Number",), amount=("Purchase Price",)),
    amount_kind=AmountKind.FIXED_PURCHASE_PRICE, header_required=("Parcel Number", "Purchase Price"),
    empty_phrases=("None available at this time.", "None available at this time"),
    list_url="https://www.polkcountymn.gov/190/Forfeited-Property-Currently-for-Sale",
    columns_verified=True, project_user_agent=True,
    notes="Polk County tax-forfeited property for sale by the county at the listed purchase price. Read 2026-12-16 the page "
          "states none is available.")

# ---------------------------------------------------------------------------
# County sweep, 2026-12-16 (owner: "find every listing, every PDF ... by
# county"; same decision as 2026-10-26: INTERIM records, APPROVED, legal review
# pending). Found by reading each county's own website; opened live, read-only,
# that day. Owner names are never mapped.
# ---------------------------------------------------------------------------

# El Paso County (CO) Treasurer - "County Held Tax Lien List" (PDF, "updated as
# liens are assigned"): one line per certificate - certificate, account, date,
# rate, status, amount. The page says accounts beginning 99000 / 99001 are
# severed mineral interests: not land, not read.
CO_EL_PASO_COUNTY_HELD = TabularConfig(
    source_id="co_el_paso_county_held_liens", state="CO", county="El Paso",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("CERTIFICATE #",), certificate_no=("CERTIFICATE #",), parcel=("ACCOUNT #",), amount=("AMOUNT",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, id_pattern=r"\d{3,4}-\d+|20\d{8}",
    # A page header printed over a line garbles its amount: the certificate is kept without a figure.
    line_pattern=r"(\d{3,4}-\d+|\d{10})-? R?(\d{10}) \d\d/\d\d/\d\d [\d.]+% (?:Outstanding \$([\d,]+\.\d{2})|Ce\S+ .*?) .*",
    line_columns=("CERTIFICATE #", "ACCOUNT #", "AMOUNT"), exclude_rows=(("parcel", r"^9900[01]"),),
    list_url="https://treasurer.elpasoco.com/county-held-tax-liens/",
    document_url="https://epc-assets.elpasoco.com/wp-content/uploads/sites/16/County-Held-Tax-Liens.pdf",
    columns_verified=True, project_user_agent=True,
    notes="El Paso County Treasurer's county-held tax lien list. 'You can request to purchase one of these liens by submitting a "
          "written request to the El Paso County Treasurer's Office.' AMOUNT kept as published; the Treasurer gives the total due.")

# Arapahoe County (CO) Treasurer - "County Held Certificates available for
# purchase" (PDF, replaced weekly, its date in the file name). The PIN is
# printed on the first certificate of each property; certificates printed
# without a PIN of their own are not read (their property is not stated).
CO_ARAPAHOE_COUNTY_HELD = TabularConfig(
    source_id="co_arapahoe_county_held_liens", state="CO", county="Arapahoe",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("Tax Sale Cert Number",), certificate_no=("Tax Sale Cert Number",), parcel=("PIN",),
                      amount=("Orig Tax Sale Amt",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, id_pattern=r"\d{6,10}", document_format="pdf_text_lines",
    line_pattern=r"(\d{9}) / \d{4} (\d{6,10}) [\d,]+ \d{1,2}/\d{1,2}/\d{4} \$([\d,]+\.\d{2}) .*",
    line_columns=("PIN", "Tax Sale Cert Number", "Orig Tax Sale Amt"),
    list_url="https://www.arapahoeco.gov/Your-County/County-Departments/Treasurer/Tax-Lien-Sale/Tax-Lien-Sale-Files",
    document_link_pattern=r"County Held Certificates available for purchase",
    list_as_of_pattern=r"(\d{8})\.pdf", list_as_of_formats=("%m%d%Y",), columns_verified=True, project_user_agent=True,
    notes="Arapahoe County Treasurer's county-held certificates available for purchase. The figure is the certificate's original "
          "tax sale amount as published, not the amount due today; a property may carry more certificates than the one shown.")

# Alamosa County (CO) Treasurer - "Alamosa County Held Tax Lien List 10.30.26"
# (PDF table, quarterly): LIENCERTCODE, ACCOUNTNO, LIENISSUEDATE, OWNERNAME
# (never mapped). "This list does not have amounts due."
CO_ALAMOSA_COUNTY_HELD = TabularConfig(
    source_id="co_alamosa_county_held_liens", state="CO", county="Alamosa",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("LIENCERTCODE",), certificate_no=("LIENCERTCODE",), parcel=("ACCOUNTNO",)),
    amount_kind=AmountKind.NOT_PUBLISHED, header_required=("LIENCERTCODE", "ACCOUNTNO"), id_pattern=r"\d[\d-]{5,}",
    list_url="https://www.alamosacounty.org/324/County-Held-Tax-Liens",
    document_link_pattern=r"County Held Tax Lien List", list_as_of_pattern=r"(\d{1,2}\.\d{1,2}\.\d{2,4})",
    columns_verified=True, project_user_agent=True,
    notes="Alamosa County Treasurer's county-held tax lien list, updated quarterly. 'Investors can view the list and assign any "
          "county held lien to themselves' by paying the current lien amount, accrued interest and the Treasurer's fee. 'This "
          "list does not have amounts due' - call the office for the total.")

# Lake County (CO) Treasurer - "All Active County Held Liens" (PDF): certificate,
# account, date, address, original and current purchase price, one line each.
CO_LAKE_COUNTY_HELD = TabularConfig(
    source_id="co_lake_county_held_certificates", state="CO", county="Lake",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("Certificate Number",), certificate_no=("Certificate Number",), parcel=("Account ID",),
                      address=("Address",), amount=("Current Purchase Price",)),
    amount_kind=AmountKind.FIXED_PURCHASE_PRICE, id_pattern=r"\d{9}|\d{4}-\d{5}", document_format="pdf_text_lines",
    line_pattern=r"(\d{9}|\d{4}-\d{5})(?: -)? ([A-Z]\d{6}) \d\d/\d\d/\d\d (.*?) ?\$[\d,]+\.\d{2} \$([\d,]+\.\d{2})",
    line_columns=("Certificate Number", "Account ID", "Address", "Current Purchase Price"),
    exclude_rows=(("parcel", r"^M"),),      # M accounts are mobile homes
    list_url="https://www.lakecountyco.com/361/County-Held-Certificates",
    document_link_pattern=r"County Held Certificate Report", text_as_of_pattern=r"Public Trustee, (\d{1,2}/\d{1,2}/\d{2,4})",
    columns_verified=True, project_user_agent=True,
    notes="Lake County Treasurer's county-held certificates, 'available to anyone, other than county employees or their families'. "
          "The figure is the list's 'Current Purchase Price' on its own date; it rises with interest. The county warns they "
          "'tend to be on un-buildable strips or parcels of land of minimal value'.")

# Greenlee County (AZ) Treasurer - "Over The Counter - Tax Lien Listing" (PDF,
# "AS OF 12-1-2026"): parcel, owner, legal, amount on one line. The owner opens
# the text and is skipped; the legal is kept only from its own "Section:" label.
AZ_GREENLEE_OTC_LIENS = TabularConfig(
    source_id="az_greenlee_otc_liens", state="AZ", county="Greenlee",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("PARCEL",), parcel=("PARCEL",), legal_desc=("LEGAL DESCRIPTION",), amount=("AMOUNT",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, id_pattern=r"\d{8}[A-Z]?", document_format="pdf_text_lines",
    line_pattern=r"(\d{8}[A-Z]?) (?:.*?(Section: .*?)|.*?) ([\d,]+\.\d{1,2})(?: \*)?",
    line_columns=("PARCEL", "LEGAL DESCRIPTION", "AMOUNT"),
    list_url="https://greenlee.az.gov/team/treasurer/", document_link_pattern=r"Over The Counter - Tax Lien Listing",
    text_as_of_pattern=r"AS OF (\d{1,2}-\d{1,2}-\d{4})", columns_verified=True, project_user_agent=True,
    notes="Greenlee County Treasurer's over-the-counter tax lien listing. A * on the list means a prior-year tax, assessment or "
          "tax sale exists. AMOUNT kept as published.")

# Dauphin County (PA) Tax Claim Bureau - "Repository List" (PDF table): parcel,
# site address, municipality, Land / building, year entered, Bid ("Bid" = a bid
# is already in: not offered). "Minimum bid price - $2,000.00 PER PARCEL."
PA_DAUPHIN_REPOSITORY = TabularConfig(
    source_id="pa_dauphin_repository", state="PA", county="Dauphin",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Parcel",), parcel=("Parcel",), address=("Site",), status=("Bid",)),
    amount_kind=AmountKind.NOT_PUBLISHED, header_required=("Parcel", "Site", "Bid"), status_exclude=("Bid",),
    id_pattern=r"\d{2}-\d{3}-\d{3}(?:-\d{3}-\d{4})?",
    list_url="https://www.dauphincounty.gov/government/support-services/property-taxes/tax-claim/repository-sale",
    document_link_pattern=r"^Repository List \|", text_as_of_pattern=r"updated as of (\d{1,2}/\d{1,2}/\d{4})",
    columns_verified=True, project_user_agent=True,
    notes="Dauphin County repository list. 'Minimum bid price - $2,000.00 PER PARCEL' plus fees, in writing with payment; the "
          "county commissioners, school district and municipality approve. For a Harrisburg property the county asks bidders to "
          "check the city's own requirements first. Rows the list marks 'Bid' are not shown.")

# Monroe County (PA) Tax Claim Bureau - repository list (text PDF table: Parcel
# id, Owner, Legal Description, Map #). The owner column is never mapped. The
# county sells these only at its online auctions on the dates its page prints.
PA_MONROE_REPOSITORY = TabularConfig(
    source_id="pa_monroe_repository_auction", state="PA", county="Monroe",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    # 2026-12-27: the parcel number is the list's "Map #" - Monroe County's 14-digit PIN, the identifier
    # of the county's parcel map (PASDA MonroeCounty layer 1 MAPNUMBER) - so the row joins to it. The
    # tax code ("Parcel id") stays the row's identity (case_no), unchanged.
    columns=ColumnMap(case_no=("Parcel id",), parcel=("Map #",), legal_desc=("Legal Description",)),
    amount_kind=AmountKind.NOT_PUBLISHED, header_required=("Parcel id", "Owner", "Map #"),
    id_pattern=r"\d{2}[.\-][\dA-Z][\dA-Z.\-]*",
    list_url="https://www.monroecountypa.gov/departments/tax-claim/resources/repository-sale",
    document_link_pattern=r"^Repository Listing as of", text_as_of_pattern=r"as of (\d{1,2}/\d{1,2}/\d{2,4})",
    published_sale_date=("2027-02-10", "February - Wednesday 2/10/27"),
    columns_verified=True, project_user_agent=True,
    notes="Monroe County repository list: property left unsold by the upset and judicial sales, sold only at the county's online "
          "auctions ('All Repository Sales will be conducted through Bid4Assets'; next sale February 10, 2027). 'The minimum bid "
          "is $800.00 per parcel, plus filing fees.' Bidders register with the sale site and in person with the Tax Claim Bureau.")

# Mercer County (PA) Tax Claim Bureau - "Claim List by Status: REPOSITORY" (a
# fixed-pitch Courier report, Repository.List.pdf): DIST, CTL NO, NAME (never
# read - cut away by character position), PROPERTY DESC 1/SITUS, MAP NUMBER,
# CLM BAL (the delinquent claim, not a price), MO/YR. A map number with a ".00"
# unit suffix is a mobile home on a leased lot: no land is sold - not read.
PA_MERCER_REPOSITORY = TabularConfig(
    source_id="pa_mercer_repository", state="PA", county="Mercer",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("MAP NUMBER",), parcel=("MAP NUMBER",), address=("PROPERTY DESC 1/SITUS",)),
    amount_kind=AmountKind.NOT_PUBLISHED, header_required=("CTL NO", "PROPERTY DESC 1/SITUS", "MAP NUMBER"),
    id_pattern=r"\d{1,2} (?:\d{3} \d{3}(?: \d{3}(?: \.\d{2} \d{3})?)?|[A-Z] \d{1,3}[A-Z]?(?: \d{1,3})?)",
    exclude_rows=(("parcel", r"\s\.\d{2}\s"),),
    document_format="pdf_fixed_pitch",
    fixed_pitch_columns=(("DIST", 0), ("CTL NO", 4), (None, 12), ("PROPERTY DESC 1/SITUS", 43), ("MAP NUMBER", 69),
                         ("CLM BAL", 107), ("MO/YR", 118)),
    fixed_pitch_record=r" {0,3}\d{1,2} +\d{3,7} ",
    list_url="https://www.mercercountypa.gov/tax/Sales.htm",
    document_link_pattern=r"^Repository List \|", text_as_of_pattern=r"^\d{14} (\d{2}-\d{2}-\d{4})",
    columns_verified=True, project_user_agent=True,
    notes="Mercer County repository list: property offered at a judicial sale that did not sell, 'sold at any time with an "
          "approved bid'. 'All Repository Properties will be sold for no less than $1,200.00.' The first bidder is the "
          "primary bidder; each taxing district has 60 days to approve. The claim balance the list prints is not a price.")

# Jefferson County (MO) Delinquent Tax Trustee - "TRUSTEE MASTER LIST" (PDF
# table): PARCEL, YEAR, AMOUNT (taxes owed), SITUS, LEGAL. Rows with an approved
# bid waiting on payment are marked by a green or blue fill and are not read.
MO_JEFFERSON_TRUSTEE = TabularConfig(
    source_id="mo_jefferson_county_trustee", state="MO", county="Jefferson",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PARCEL",), parcel=("PARCEL",), address=("SITUS",), legal_desc=("LEGAL",), amount=("AMOUNT",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, header_required=("PARCEL", "AMOUNT", "SITUS"),
    id_pattern=r"\d{14,16}", compact=("amount",),
    offered_fills=((1.0, 1.0, 1.0), (0.0, 0.0, 0.0), (1.0, 1.0, 0.0)),      # white, rules, yellow = new this year
    list_url="https://www.jeffcomo.gov/213/Trustee-Property",
    document_link_pattern=r"^Trustee Property List", columns_verified=True, project_user_agent=True,
    notes="Jefferson County Delinquent Tax Trustee's master list. Trustee properties 'may be purchased from the County Trustee at "
          "anytime throughout the year'. AMOUNT is the taxes owed, before fees; a lower bid may be rejected or go to the County "
          "Council. Rows the list colours green or blue (an approved bid waiting on payment) are not shown.")

# Lake County (MI) Land Bank Authority - "2027 ... CATALOG" (PDF table): PID #,
# Township, Legal, buildable or not, Address, Price. "NFS" = not for sale. A
# lot "ONLY PARCEL <n> CAN BUY" is offered to one neighbour, and a row without
# a price is not offered at a figure: neither is read.
MI_LAKE_LANDBANK = TabularConfig(
    source_id="mi_lake_county_landbank", state="MI", county="Lake",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PID #",), parcel=("PID #",), legal_desc=("Legal",), address=("Address",), amount=("Price",)),
    amount_kind=AmountKind.FIXED_PURCHASE_PRICE, header_required=("PID #", "Legal", "Price"),
    id_pattern=r"\d{2}-\d{3}-\d{3}-\d{2}", exclude_rows=(("amount", r"NFS|SOLD|^\s*-?\s*$"), ("legal_desc", r"ONLY PARCELS? .*CAN BUY")), compact=("amount",),
    list_url="https://lakecountymi.gov/land-bank-authority/", document_link_pattern=r"Land Bank Authority Catalog",
    columns_verified=True, project_user_agent=True,
    notes="Lake County Land Bank Authority catalog; buyers apply on the Land Bank's own application. Price kept as published. Rows "
          "marked NFS (not for sale), lots only one named neighbouring parcel can buy, and rows with no price are not shown. The "
          "catalog marks most lots NB, non-buildable.")

# Waukesha County (WI) Treasurer - "County-owned property available for
# purchase" (PDF): one line per tax key with the appraisal year and value.
WI_WAUKESHA_COUNTY_OWNED = TabularConfig(
    source_id="wi_waukesha_county_owned", state="WI", county="Waukesha",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("TAX KEY",), parcel=("TAX KEY",), amount=("APPRAISED VALUE",)),
    amount_kind=AmountKind.MINIMUM_PURCHASE_AMOUNT, id_pattern=r"[A-Z ]{2,6} ?\d{4}\.[\d.]+", document_format="pdf_text_lines",
    line_pattern=r"TAX KEY: ([A-Z ]{2,6} ?\d{4}\.[\d.]+) Map Link \d{4} \$([\d,]+)", line_columns=("TAX KEY", "APPRAISED VALUE"),
    list_url="https://www.waukeshacounty.gov/Treasurer/", document_link_pattern=r"County Owned Property for Sale",
    list_as_of_pattern=r"as-of-(\d{6})", list_as_of_formats=("%m%d%y",), columns_verified=True, project_user_agent=True,
    notes="Waukesha County Treasurer's county-owned property for sale: 'can be purchased for no less than the appraised value "
          "listed', by a letter of offer; the Tax Deed Committee approves. Quit claim deed, sold as is. An appraisal more than "
          "three years old may be redone.")

COUNTY_SWEEP_SOURCES = (CO_EL_PASO_COUNTY_HELD, CO_ARAPAHOE_COUNTY_HELD, CO_ALAMOSA_COUNTY_HELD, CO_LAKE_COUNTY_HELD,
                        AZ_GREENLEE_OTC_LIENS, PA_DAUPHIN_REPOSITORY, MO_JEFFERSON_TRUSTEE, MI_LAKE_LANDBANK,
                        WI_WAUKESHA_COUNTY_OWNED, PA_MONROE_REPOSITORY)

BIG_COUNTY_SOURCES = (LA_NORA_UNCOMMITTED, PA_PHILADELPHIA_LAMA, PA_BEAVER_REPOSITORY, PA_BLAIR_REPOSITORY,
                      PA_DELAWARE_REPOSITORY, PA_VENANGO_REPOSITORY, PA_ELK_REPOSITORY, CO_WELD_COUNTY_HELD,
                      CO_CLEAR_CREEK_COUNTY_HELD, MN_POLK_FORFEITED) + COUNTY_SWEEP_SOURCES
BIG_COUNTY_SOURCE_IDS = frozenset(c.source_id for c in BIG_COUNTY_SOURCES)
SOURCE_READ_DAYS.update({sid: BIG_COUNTY_READ for sid in BIG_COUNTY_SOURCE_IDS})
SOURCE_READ_EVIDENCE.update({sid: (f"live read {BIG_COUNTY_READ} of the publisher's own page and file "
                                   "(docs/new-sources-2026-10-26.md, section 2026-12-16)",) for sid in BIG_COUNTY_SOURCE_IDS})

# County list retry (2026-12-22): lists found earlier and read live on 2026-12-22.
LIST_RETRY_READ = "2026-12-22"
LIST_RETRY_SOURCES = (PA_MERCER_REPOSITORY,)
SOURCE_READ_DAYS.update({c.source_id: LIST_RETRY_READ for c in LIST_RETRY_SOURCES})
SOURCE_READ_EVIDENCE.update({c.source_id: (f"live read {LIST_RETRY_READ} of the publisher's own page and file "
                                           "(docs/new-sources-2026-10-26.md, section 2026-12-22)",) for c in LIST_RETRY_SOURCES})

# New sources round (2026-12-27): lists read live, read-only, that day from the
# county / parish's own site as taxdeed-scraper/1.0 (counts only; robots.txt
# read). Owner columns are never mapped; on the line-printed lists the owner
# sits inside the part of the line the pattern skips.

# Caddo Parish (LA) Public Works - adjudicated property sealed-bid sales. The
# "Adjudicated Property Details" page links one event page per sale; each links
# one "Public Notice <n> for <date>" PDF: "Property <n>: - COSTS - $<x>, <legal
# description> (<Assessor's geographic number>) (<n> day notice)". "No minimum
# bid is set, and the property shall be sold to the highest bidder"; COSTS are
# the sale's costs added to a bid, never a price - not mapped. Each notice
# prints its own bid-opening date (the row's sale date).
LA_CADDO_ADJUDICATED_BIDS = TabularConfig(
    source_id="la_caddo_adjudicated_bids", state="LA", county="Caddo",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("GEOGRAPHIC NUMBER",), parcel=("GEOGRAPHIC NUMBER",), legal_desc=("DESCRIPTION",)),
    amount_kind=AmountKind.NOT_PUBLISHED, id_pattern=r"\d{6}-\d{3}-\d{4}-\d{2}",
    document_format="pdf_text_blocks", block_start=r"Property \d+:.*",
    line_pattern=r"Property \d+: - COSTS - \$[\d,]+\.\d{2}, (.+?) \((\d{6}-\s*\d{3}-\s*\d{4}-\s*\d{2})\)\s*\(\d+\s+day\s+notice\)(?:\n.*)?",
    line_columns=("DESCRIPTION", "GEOGRAPHIC NUMBER"), compact=("case_no", "parcel"),
    text_id_pattern=r"\d{6}-\d{3}-\d{4}-\d{2}",
    text_sale_date_pattern=r"sealed bids for the purchase of these properties will begin at [\d:]+\s+[ap]\.?m\.?\s+on\s+\w+,\s+(\w+\s+\d{1,2},\s+\d{4})",
    list_url="https://caddo.gov/public-works/adjudicated-property-information/",
    hop_link_pattern=r"/event/adjudicated-property-sealed-bid-sale", document_link_pattern=r"Public-Notice",
    columns_verified=True, project_user_agent=True,
    notes="Parish of Caddo adjudicated property: 'it has received a request to sell its tax title interest in certain properties "
          "due to unpaid taxes' - an opening of sealed bids, 'No minimum bid is set, and the property shall be sold to the "
          "highest bidder'. Bids in a sealed envelope with the parish's bid form and certified funds for the bid plus the costs "
          "the notice lists. The parish keeps no master list: a notice covers only parcels someone applied to buy.")

# Greene County (MO) Collector of Revenue - "Properties Available for Sale under
# RSMo 140.250" (Post-Third Offer), PDF linked as "Post-third List and
# Application": Owner (never read), Parcel, Location, Description, Tax. Each
# parcel line prints parcel, location and the tax; the owner's name, when it
# shares that line, sits before the parcel number and is skipped.
MO_GREENE_POST_THIRD = TabularConfig(
    source_id="mo_greene_post_third", state="MO", county="Greene",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("Parcel",), parcel=("Parcel",), address=("Location",), amount=("Tax",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, id_pattern=r"\d{2}-\d{2}-\d{2}-\d{3}-\d{3}",
    document_format="pdf_text_lines",
    line_pattern=r"(?:.*? )?(\d{2}-\d{2}-\d{2}-\d{3}-\d{3})(?: (.+?))? \$([\d,]+\.\d{2})(?: \*)?",
    line_columns=("Parcel", "Location", "Tax"),
    text_id_pattern=r"\d{2}-\d{2}-\d{2}-\d{3}-\d{3}",
    text_as_of_pattern=r"Updated:\s*(\d{1,2}/\d{1,2}/\d{4})",
    list_url="https://greenecountymo.gov/collector/tax_sale/", document_link_pattern=r"Post-third List",
    columns_verified=True, project_user_agent=True,
    notes="Greene County Collector: 'Properties that have been offered at three consecutive tax sales without bid qualify for "
          "Post-Third Offer Sales. The Collector may accept bids and sell these properties at any time without public auction.' "
          "Bids on the Collector's form; the Collector 'will favor bids encompassing the full amount of delinquent taxes owed'. "
          "Tax = the delinquent taxes the list prints, not a price. Bidder must be a Missouri resident owing no property taxes.")

# Manitowoc County (WI) Public Works - "FOR SALE BY MANITOWOC COUNTY, Class One
# Notice ... TAX FORECLOSED REAL ESTATE" (s. 75.69), linked from the Foreclosed
# Property page; the file name changes with each round. Two lines per parcel:
# "<City|Town|Village> of <name> <parcel> Appraised Value $<x>", then
# "Parcel <in rem no.> <address>". Sealed bids at no less than the appraised
# value, due on the date the notice prints.
WI_MANITOWOC_FORECLOSED = TabularConfig(
    source_id="wi_manitowoc_tax_foreclosed", state="WI", county="Manitowoc",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("PARCEL",), parcel=("PARCEL",), address=("ADDRESS",), amount=("APPRAISED VALUE",)),
    amount_kind=AmountKind.MINIMUM_PURCHASE_AMOUNT, id_pattern=r"\d{3}-\d{3}-\d{3}-\d{3}\.\d{2}",
    document_format="pdf_text_blocks",
    block_start=r"(?:City|Town|Village) of .+ \d{3}-\d{3}-\d{3}-\d{3}\.\d{2} Appraised Value \$[\d,]+\.\d{2}",
    line_pattern=r"(?:City|Town|Village) of .+? (\d{3}-\d{3}-\d{3}-\d{3}\.\d{2}) Appraised Value \$([\d,]+\.\d{2})"
                 r"\nParcel \S+ ([^\n]+)(?:\n.*)?",
    line_columns=("PARCEL", "APPRAISED VALUE", "ADDRESS"),
    text_id_pattern=r"\d{3}-\d{3}-\d{3}-\d{3}\.\d{2}",
    text_sale_date_pattern=r"until\s+\S+\s+on\s+\w+,\s+(\d{2}\.\d{2}\.\d{4})",
    list_url="https://manitowoccountywi.gov/foreclosedproperty", document_link_pattern=r"Foreclosed Properties for Sale",
    columns_verified=True, project_user_agent=True,
    notes="Manitowoc County: tax-deeded lands 'offered for sale ... at a price not less than the appraised value' (s. 75.69). "
          "Sealed bids at the County Clerk's office, one parcel per bid form, with a 10% good-faith deposit; the balance within "
          "14 days of approval. Sale date = the bid deadline the notice prints.")

# St. Croix County (WI) Clerk - "Tax Deed Property" page, section "Properties -
# No Bid Deadline": under a town heading, "PIN# <pin>:", "Description:", the
# legal description, "Minimum Bid Required:", the figure. Bids with a 10%
# deposit to the County Clerk; the Tax Deed Committee opens them.
WI_STCROIX_TAX_DEED = TabularConfig(
    source_id="wi_stcroix_tax_deed", state="WI", county="St. Croix",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PIN",), parcel=("PIN",), legal_desc=("DESCRIPTION",), amount=("MINIMUM BID REQUIRED",)),
    amount_kind=AmountKind.MINIMUM_PURCHASE_AMOUNT, id_pattern=r"\d{3}-\d{4}-\d{2}-\d{3}",
    text_after=r"Properties\W+No Bid Deadline", block_start=r"PIN# [\d-]+:",
    line_pattern=r"PIN# ([\d-]+):\nDescription:\n(.+?)\nMinimum Bid Required:\n\$([\d,]+(?:\.\d{2})?)(?:\n.*)?",
    line_columns=("PIN", "DESCRIPTION", "MINIMUM BID REQUIRED"),
    list_url="https://sccwi.gov/708/Tax-Deed-Property", columns_verified=True, project_user_agent=True,
    notes="St. Croix County tax deed property with no bid deadline: a bid on the county's form with a 10% deposit to the County "
          "Clerk, at or above the minimum bid the page lists; the Tax Deed Committee opens bids at a public hearing. Quit claim "
          "deed; full payment within 30 days of the award.")

# Wood County (WI) Treasurer - "Tax Deed" page, section "Over the Counter
# Sales": per parcel its number, "-", the municipality, "Street Address:",
# "Description:", "Minimum Bid:". Offers on the Treasurer's form at any time;
# the Executive Committee accepts or rejects them.
WI_WOOD_TAX_DEED_OTC = TabularConfig(
    source_id="wi_wood_tax_deed_otc", state="WI", county="Wood",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("PARCEL",), parcel=("PARCEL",), address=("STREET ADDRESS",), legal_desc=("DESCRIPTION",),
                      amount=("MINIMUM BID",)),
    amount_kind=AmountKind.MINIMUM_PURCHASE_AMOUNT, id_pattern=r"\d{5,8}[A-Z]?",
    text_after=r"Over the Counter Sales", block_start=r"\d{5,8}[A-Z]?",
    line_pattern=r"(\d{5,8}[A-Z]?)\n-\n[^\n]+\nStreet Address:\n([^\n]+)\nDescription:\n(.+?)\nMinimum Bid:\n"
                 r"\$([\d,]+\.\d{2})(?:\n.*)?",
    line_columns=("PARCEL", "STREET ADDRESS", "DESCRIPTION", "MINIMUM BID"),
    list_url="https://woodcountywi.gov/Departments/Treasurer/TaxDeed.aspx", columns_verified=True, project_user_agent=True,
    notes="Wood County tax-deeded property sold over the counter: 'The Executive Committee of the Wood County Board will accept "
          "offers to purchase' on the Treasurer's sale form, 'at any time'; the minimum bid is the page's own figure.")

ROUND_1227_READ = "2026-12-27"
ROUND_1227_SOURCES = (LA_CADDO_ADJUDICATED_BIDS, MO_GREENE_POST_THIRD, WI_MANITOWOC_FORECLOSED, WI_STCROIX_TAX_DEED,
                      WI_WOOD_TAX_DEED_OTC)
SOURCE_READ_DAYS.update({c.source_id: ROUND_1227_READ for c in ROUND_1227_SOURCES})
SOURCE_READ_EVIDENCE.update({c.source_id: (f"live read {ROUND_1227_READ} of the publisher's own page and file "
                                           "(docs/new-sources-2026-10-26.md, section 2026-12-27)",) for c in ROUND_1227_SOURCES})

# Owner decision 2026-10-26: every new source of the new-sources sprint (collected and customer-published).
NEW_SOURCE_IDS = frozenset(c.source_id for c in NEW_EPP_SOURCES + NEW_TABLE_SOURCES + MI_TSI_AUCTIONS + MI_TSI_SURPLUS + OKTR_COUNTY_OWNED
                           + BIG_COUNTY_SOURCES + LIST_RETRY_SOURCES + ROUND_1227_SOURCES)



# ---------------------------------------------------------------------------
# Arizona (2026-11-30, owner: "add arizona"; docs/arizona.md). Every source
# below was read LIVE from a workstation on 2026-11-30 (plain HTTPS, UA
# taxdeed-scraper/1.0; no form submitted, no login, no challenge). No page
# states a reuse licence: published on the owner's internal risk acceptance,
# INTERIM permission records, legal review pending. The counties' February
# lien sales run on RealAuction (*.arizonataxsale.com), which has refused
# automated collection - never read.
# ---------------------------------------------------------------------------
AZ_EVIDENCE_RUNS: tuple[str, ...] = ("live read 2026-11-30 (workstation, docs/arizona.md)",)
OWNER_APPROVED_2026_11_30_AZ = ("Owner approved customer publication 2026-11-30 ('add arizona'); legal review "
                                "pending. The source publishes no explicit reuse licence; this is the owner's internal "
                                "risk acceptance, not the source's permission. Show only what the source publishes.")

# Maricopa County Treasurer - the available State CP list ("assignments"):
# "Review available assignments for purchase (updated daily): Click here to
# download the available State CP as a CSV file or PDF file" (Tax Lien
# Information > Assignments Purchasing > Assignment Purchasing Instructions).
# The page is a Blazor app that builds the file in the browser, so the
# harvester opens the page headless and clicks that button (no form, no
# login). Read 2026-11-30: 5,731 rows, 5,719 distinct certificate numbers,
# 1,595 parcels. Columns NA1-NA5 / City / State / Zip Code are the owner's
# name and mailing address and are never mapped. "Total Amount" = Tax +
# Interest + Fee as published; the page does not say it is the assignment
# price, so its kind stays unspecified.
AZ_MARICOPA_LIEN_PAGE = "https://treasurer.maricopa.gov/TaxLienInformation/"
AZ_MARICOPA_STATE_CP = TabularConfig(
    source_id="az_maricopa_state_cp_list", state="AZ", county="Maricopa",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="certificate",
    columns=ColumnMap(case_no=("Certificate Number",), certificate_no=("Certificate Number",), parcel=("Parcel Number",),
                      address=("Situs Address",), amount=("Total Amount",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED,
    header_required=("Parcel Number", "Certificate Number", "Total Amount", "Situs Address"),
    id_pattern=r"\d{6,10}",
    list_url=AZ_MARICOPA_LIEN_PAGE, columns_verified=True,
    browser_clicks=("Assignment Purchasing Instructions",), browser_button="CSV file",
    browser_button_context="available State CP",
    notes="Maricopa County Treasurer's available State CP (assignments) list, 'updated daily'. 'Assignments are unsold "
          "tax liens that are struck to the State of Arizona, and available for purchase by bidders through an "
          "assignment. The interest earned on an assignment is the 16% statutory maximum.' 'Assignment purchasers must "
          "have a bidder number.' Total Amount = Tax + Interest + Fee as published. Owner / mailing columns never read "
          "into a record.")

# Maricopa County - "Tax Deeded Land Sales": parcels offered at a past
# tax-deeded land auction and not sold, held by the State ("Listing of
# Previously Offered Tax Deeded Land - NOT SOLD", a text PDF; 38 parcels on
# the list dated 10-05-2026). Offers on the Parcel Offer Form; the Board of
# Supervisors decides. "TOTAL DUE AT CONVEYANCE TO STATE" is the back tax and
# cost total as published - no minimum bid is stated, so its kind stays
# unspecified. PREVIOUS OWNER is never mapped.
AZ_MARICOPA_TAX_DEEDED = TabularConfig(
    source_id="az_maricopa_tax_deeded_land", state="AZ", county="Maricopa",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=InventoryType.POST_SALE, record_source="laft",
    columns=ColumnMap(case_no=("parcel number",), parcel=("parcel number",), legal_desc=("property description",),
                      amount=("total due at conveyance to",)),
    amount_kind=AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED,
    header_required=("parcel number", "total due at conveyance to"),
    id_pattern=r"\d{3}-\d{2}-\d{3}[A-Z]?\d?",
    list_url="https://www.maricopa.gov/780/Tax-Deeded-Land-Sales",
    document_url="https://www.maricopa.gov/DocumentCenter/View/2241/Listing-of-Previously-Offered-Tax-Deeded-Land---NOT-SOLD-PDF",
    purchase_url="https://www.maricopa.gov/DocumentCenter/View/57822/Parcel-Offer-Form---Tax-Deeded-Land-Previously-Offered-Parcel-Sale",
    purchase_url_kind=PurchaseUrlKind.OFFER_FORM, columns_verified=True,
    notes="Maricopa County 'Unsold Previously Offered Parcel List' (tax-deeded land held by the State after an "
          "unsuccessful auction). Offers on the county's Parcel Offer Form; the Board of Supervisors approves a sale. "
          "The amount is the list's 'Total Due at Conveyance to State', kept as published - not a minimum bid or price.")

# Navajo County - "Back Tax Land": "29-Oct. 26 Parcels Deeded to the State in
# 2026" (a text PDF printed as lines, not a table; about 170 parcels).
# "The Back Tax Land On-Line Auction will begin on January 25, 2027 at 9:00
# a.m. and can be viewed at www.publicsurplus.com ... The minimum bid is the
# total amount due." Each line is APN, previous owner, legal description and
# the Minimum Due; owner and legal description run together on the line, so
# only the APN and the Minimum Due are read.
AZ_NAVAJO_BACK_TAX = TabularConfig(
    source_id="az_navajo_back_tax_auction", state="AZ", county="Navajo",
    source_authority=SourceAuthority.GOVERNMENT_DIRECT, inventory_type=None, record_source="auction",
    columns=ColumnMap(case_no=("PARCEL #",), parcel=("PARCEL #",), amount=("Minimum Due",)),
    amount_kind=AmountKind.OPENING_BID,
    id_pattern=r"\d{3}-\d{2}-\d{3}[A-Z]?\d?",
    line_pattern=r"(\d{3}-\d{2}-\d{3}[A-Z]?\d?)\s.*\s\$([\d,]+\.\d{2})",
    line_columns=("PARCEL #", "Minimum Due"),
    published_sale_date=("2027-01-25", "The Back Tax Land On-Line Auction will begin on January 25, 2027 at 9:00 a.m."),
    list_url="https://www.navajocountyaz.gov/197/Back-Tax-Land",
    document_url="https://www.navajocountyaz.gov/DocumentCenter/View/10859/2026-Back-Tax-Parcels",
    columns_verified=True,
    notes="Navajo County Board of Supervisors back-tax land online auction (publicsurplus.com, Arizona region, Navajo "
          "County), beginning January 25, 2027. 'The minimum bid is the total amount due.' 'All sales are final. The "
          "title conveyed by Treasurer's deed may or may not be marketable.'")
AZ_SOURCE_IDS = frozenset({"az_maricopa_state_cp_list", "az_maricopa_tax_deeded_land", "az_navajo_back_tax_auction"})

# ---------------------------------------------------------------------------
# Alabama (2026-12-07, owner: "Do all"; docs/alabama.md). The Department of
# Revenue's 68 county transcripts of tax-delinquent property held by the State
# (adapter alabama_transcripts.py), every file read LIVE from a workstation on
# 2026-12-07 (plain HTTPS, UA taxdeed-scraper/1.0; no form, login or
# challenge). One source, one registry row per county; Jefferson has two files.
# ADOR states no reuse licence: the owner's internal risk acceptance, INTERIM
# permission records - never the State's permission, never a legal review.
# ---------------------------------------------------------------------------
AL_EVIDENCE_RUNS: tuple[str, ...] = ("live read 2026-12-07 (workstation, docs/alabama.md)",)
OWNER_APPROVED_2026_12_07_AL = ("Owner approved customer publication 2026-12-07 ('Do all', after being told there is no written "
                                "reuse licence). The State publishes no explicit reuse licence; this is the owner's internal "
                                "risk acceptance, not the State's permission and not a legal review. Show only what the source "
                                "publishes: never the assessed person's name or the amount bid at the county tax sale.")
AL_SOURCE_IDS = frozenset({ALT.SOURCE_ID})


HELD_AVAILABLE = ("AVAILABLE source read live; no reuse licence or owner decision yet: collected and synced for "
                  "development, labelled UNREVIEWED; not customer-published until an admin review approves it.")
# Owner decision, 2026-10-26 (quoted in docs/publish-all-sources.md): every
# collected source is published to customers now; the legal review follows.
# It is the owner's internal risk acceptance, recorded as such everywhere
# (registry restrictions; data/source_permissions.csv INTERIM display / link
# records expiring 2027-04-12) - never as the source's own permission.
OWNER_APPROVED_2026_10_26 = ("Owner approved customer publication 2026-10-26; legal review pending. The source publishes no "
                             "explicit reuse licence; this is the owner's internal risk acceptance, not the source's "
                             "permission. Show only what the source publishes; no inferred results.")
OWNER_APPROVED_2026_10_26_SOURCE_IDS = frozenset({
    "co_morgan_treasurer_deed_auctions", "wi_dane_tax_deed_auction", "sc_oconee_tax_sale_list",
    "mi_detroit_landbank_lots", "mi_detroit_landbank_programs", "mi_oceana_landbank",
    "sc_horry_forfeited_land", "sc_georgetown_forfeited_land", "mo_stl_lra_inventory",
    "ok_oklahoma_county_owned", "pa_fayette_repository", "mn_ramsey_tax_forfeit", "tn_shelby_landbank",
})
NORA_CC0 = ("CC0 1.0 (the dataset's own licence on data.nola.gov, read 2026-12-16): New Orleans Redevelopment Authority, "
            "'Uncommitted Property Inventory'. Collected on the owner's instruction of 2026-12-16; legal review pending.")
PUBLICATION = {
    "mi_eaton_treasurer_sale": ("APPROVED", OWNER_APPROVED_2026_09_30),
    "mi_lenawee_tax_sale": ("APPROVED", OWNER_APPROVED_2026_09_30),
    "wy_albany_tax_sale": ("APPROVED", OWNER_APPROVED_2026_09_30),
    "sc_york_tax_sale": ("APPROVED", OWNER_APPROVED_2026_09_30),
    "co_morgan_county_held_certificates": ("APPROVED", OWNER_APPROVED_2026_09_30),
    "wi_green_tax_deed_sales": ("APPROVED", OWNER_APPROVED_2026_09_30),
    "co_douglas_county_held_liens": ("APPROVED", DOUGLAS_CC_BY_SA),
    "co_douglas_tax_sale_list": ("APPROVED", DOUGLAS_CC_BY_SA),
} | {sid: ("APPROVED", OWNER_APPROVED_2026_10_26) for sid in sorted(OWNER_APPROVED_2026_10_26_SOURCE_IDS)
     # New-sources sprint (owner decision 2026-10-26, "Do not block vendors. Post their shit"): published to
     # customers on the same internal risk acceptance - INTERIM display / link records, legal review pending.
     } | {sid: ("APPROVED", OWNER_APPROVED_2026_10_26) for sid in sorted(NEW_SOURCE_IDS)} | {sid: ("APPROVED", OWNER_APPROVED_2026_11_30_AZ) for sid in sorted(AZ_SOURCE_IDS)} | {sid: ("APPROVED", OWNER_APPROVED_2026_12_07_AL) for sid in sorted(AL_SOURCE_IDS)} | {"la_nora_uncommitted": ("APPROVED", NORA_CC0)}


@dataclass(frozen=True)
class ExpansionSource:
    kind: str                     # "arcgis" | "html_table" | "csv" | "pdf_table" | "xlsx_flc_lists" | "sc_flc_pdf" | "epropertyplus"
                                  # | "latest_dated_document"
                                  # | "browser_csv" | "pdf_text_lines" (Arizona 2026-11-30)
                                  # | "al_transcript" (Alabama 2026-12-07)
                                  # | "linked_document" (Oklahoma oktaxrolls.com 2026-12-10)
                                  # | "pdf_columns" (Beaver PA) | "wp_posts" (Elk PA) - 2026-12-16
                                  # | "html_text_blocks" (St. Croix / Wood WI) - 2026-12-27
    config: object
    url: str                      # what is fetched


SOURCES: dict[str, tuple[ExpansionSource, ...]] = {
    "MI": (ExpansionSource("arcgis", MI_EATON, MI_EATON.layer_url), ExpansionSource("arcgis", MI_LENAWEE, MI_LENAWEE.layer_url),
           ExpansionSource("arcgis", MI_DETROIT_LANDBANK_LOTS, MI_DETROIT_LANDBANK_LOTS.layer_url),
           ExpansionSource("arcgis", MI_DETROIT_LANDBANK_PROGRAMS, MI_DETROIT_LANDBANK_PROGRAMS.layer_url),
           ExpansionSource("html_table", MI_OCEANA_LANDBANK, MI_OCEANA_LANDBANK.list_url),
           ExpansionSource("epropertyplus", MI_WAYNE_COUNTY_LANDBANK, MI_WAYNE_COUNTY_LANDBANK.portal),
           ExpansionSource("epropertyplus", MI_SAGINAW_LANDBANK, MI_SAGINAW_LANDBANK.portal),
           ExpansionSource("epropertyplus", MI_CALHOUN_LANDBANK, MI_CALHOUN_LANDBANK.portal),
           ExpansionSource("linked_document", MI_LAKE_LANDBANK, MI_LAKE_LANDBANK.list_url),
           *(ExpansionSource("tax_sale_info", c, c.list_url) for c in MI_TSI_AUCTIONS + MI_TSI_SURPLUS)),
    "WY": (ExpansionSource("arcgis", WY_ALBANY, WY_ALBANY.layer_url),),
    "SC": (ExpansionSource("arcgis", SC_YORK, SC_YORK.layer_url),
           ExpansionSource("html_table", SC_OCONEE, SC_OCONEE.list_url),
           ExpansionSource("xlsx_flc_lists", SC_HORRY_FLC, SC_HORRY_FLC.list_url),
           ExpansionSource("sc_flc_pdf", SC_GEORGETOWN_FLC, SC_GEORGETOWN_FLC.document_url),
           ExpansionSource("sc_flc_pdf", SC_GREENVILLE_FLC, SC_GREENVILLE_FLC.document_url),
           ExpansionSource("latest_dated_document", SC_HORRY_TAX_SALE, SC_HORRY_DELINQUENT_PAGE)),
    "CO": (ExpansionSource("html_table", CO_MORGAN, CO_MORGAN.list_url),
           ExpansionSource("arcgis", CO_DOUGLAS_COUNTY_HELD_LIENS, CO_DOUGLAS_COUNTY_HELD_LIENS.layer_url),
           ExpansionSource("arcgis", CO_DOUGLAS_TAX_SALE_LIST, CO_DOUGLAS_TAX_SALE_LIST.layer_url),
           ExpansionSource("html_table", CO_MORGAN_DEED_AUCTIONS, CO_MORGAN_DEED_AUCTIONS.list_url),
           ExpansionSource("arcgis", CO_SAGUACHE_TAX_SALE, CO_SAGUACHE_TAX_SALE.layer_url),
           ExpansionSource("linked_document", CO_WELD_COUNTY_HELD, CO_WELD_COUNTY_HELD.list_url),
           ExpansionSource("linked_document", CO_CLEAR_CREEK_COUNTY_HELD, CO_CLEAR_CREEK_COUNTY_HELD.list_url),
           ExpansionSource("pdf_text_lines", CO_EL_PASO_COUNTY_HELD, CO_EL_PASO_COUNTY_HELD.document_url),
           ExpansionSource("linked_document", CO_ARAPAHOE_COUNTY_HELD, CO_ARAPAHOE_COUNTY_HELD.list_url),
           ExpansionSource("linked_document", CO_ALAMOSA_COUNTY_HELD, CO_ALAMOSA_COUNTY_HELD.list_url),
           ExpansionSource("linked_document", CO_LAKE_COUNTY_HELD, CO_LAKE_COUNTY_HELD.list_url)),
    "WI": (ExpansionSource("html_table", WI_GREEN_CURRENT, WI_GREEN_CURRENT.list_url),
           ExpansionSource("html_table", WI_GREEN_PREVIOUS, WI_GREEN_PREVIOUS.list_url),
           ExpansionSource("html_table", WI_DANE_AVAILABLE, WI_DANE_AVAILABLE.list_url),
           ExpansionSource("html_table", WI_DANE_SOLD, WI_DANE_SOLD.list_url),
           ExpansionSource("arcgis", WI_SAUK_OFFER_TO_PURCHASE, WI_SAUK_OFFER_TO_PURCHASE.layer_url),
           ExpansionSource("linked_document", WI_WAUKESHA_COUNTY_OWNED, WI_WAUKESHA_COUNTY_OWNED.list_url),
           ExpansionSource("linked_document", WI_MANITOWOC_FORECLOSED, WI_MANITOWOC_FORECLOSED.list_url),
           ExpansionSource("html_text_blocks", WI_STCROIX_TAX_DEED, WI_STCROIX_TAX_DEED.list_url),
           ExpansionSource("html_text_blocks", WI_WOOD_TAX_DEED_OTC, WI_WOOD_TAX_DEED_OTC.list_url)),
    "MO": (ExpansionSource("csv", MO_STL_LRA, MO_STL_LRA.document_url),
           ExpansionSource("epropertyplus", MO_KC_LANDBANK, MO_KC_LANDBANK.portal),
           ExpansionSource("linked_document", MO_JEFFERSON_TRUSTEE, MO_JEFFERSON_TRUSTEE.list_url),
           ExpansionSource("linked_document", MO_GREENE_POST_THIRD, MO_GREENE_POST_THIRD.list_url)),
    "OK": (ExpansionSource("html_table", OK_OKLAHOMA_COUNTY_OWNED, OK_OKLAHOMA_COUNTY_OWNED.list_url),
           # url = the county page every run reads; the County Owned file link comes from that page.
           *(ExpansionSource("linked_document", c, c.list_url) for c in OKTR_COUNTY_OWNED)),
    "PA": (ExpansionSource("latest_dated_document", PA_FAYETTE_REPOSITORY, PA_FAYETTE_PAGE),
           ExpansionSource("epropertyplus", PA_PITTSBURGH_CITY_PROPERTY, PA_PITTSBURGH_CITY_PROPERTY.portal),
           ExpansionSource("xlsx", PA_ERIE_REPOSITORY, PA_ERIE_REPOSITORY.document_url),
           ExpansionSource("pdf_table", PA_SCHUYLKILL_REPOSITORY, PA_SCHUYLKILL_REPOSITORY.document_url),
           ExpansionSource("arcgis", PA_PHILADELPHIA_LAMA, PA_PHILADELPHIA_LAMA.layer_url),
           ExpansionSource("pdf_columns", PA_BEAVER_REPOSITORY, PA_BEAVER_REPOSITORY.document_url),
           ExpansionSource("linked_document", PA_BLAIR_REPOSITORY, PA_BLAIR_REPOSITORY.list_url),
           ExpansionSource("linked_document", PA_DELAWARE_REPOSITORY, PA_DELAWARE_REPOSITORY.list_url),
           ExpansionSource("linked_document", PA_VENANGO_REPOSITORY, PA_VENANGO_REPOSITORY.list_url),
           ExpansionSource("wp_posts", PA_ELK_REPOSITORY, PA_ELK_JSON),
           ExpansionSource("linked_document", PA_DAUPHIN_REPOSITORY, PA_DAUPHIN_REPOSITORY.list_url),
           ExpansionSource("linked_document", PA_MONROE_REPOSITORY, PA_MONROE_REPOSITORY.list_url),
           ExpansionSource("linked_document", PA_MERCER_REPOSITORY, PA_MERCER_REPOSITORY.list_url)),
    "MN": (ExpansionSource("arcgis", MN_RAMSEY_TAX_FORFEIT, MN_RAMSEY_TAX_FORFEIT.layer_url),
           ExpansionSource("arcgis", MN_HUBBARD_TFL_OTC, MN_HUBBARD_TFL_OTC.layer_url),
           ExpansionSource("arcgis", MN_STPAUL_HRA, MN_STPAUL_HRA.layer_url),
           ExpansionSource("arcgis", MN_WRIGHT_TAX_FORFEIT, MN_WRIGHT_TAX_FORFEIT.layer_url),
           ExpansionSource("epropertyplus", MN_HENNEPIN_TAX_FORFEIT, MN_HENNEPIN_TAX_FORFEIT.portal),
           ExpansionSource("pdf_text_lines", MN_STLOUIS_SETTLEMENT_SALE, MN_STLOUIS_SETTLEMENT_SALE.document_url),
           ExpansionSource("pdf_text_lines", MN_ITASCA_OTC, MN_ITASCA_OTC.document_url),
           ExpansionSource("pdf_text_lines", MN_ITASCA_EMV_AUCTION, MN_ITASCA_EMV_AUCTION.document_url),
           ExpansionSource("pdf_table", MN_CROWWING_OTC, MN_CROWWING_OTC.document_url),
           ExpansionSource("html_table", MN_POLK_FORFEITED, MN_POLK_FORFEITED.list_url)),
    # New Orleans (2026-12-16). East Baton Rouge keeps its own reader (harvest_state_inventory.py, laft job).
    "LA": (ExpansionSource("csv", LA_NORA_UNCOMMITTED, LA_NORA_UNCOMMITTED.document_url),
           # url = the "Adjudicated Property Details" page; each sale's event page links its notice.
           ExpansionSource("linked_document", LA_CADDO_ADJUDICATED_BIDS, LA_CADDO_ADJUDICATED_BIDS.list_url)),
    "TN": (ExpansionSource("epropertyplus", TN_SHELBY_LANDBANK, TN_SHELBY_LANDBANK.portal),),
    "AZ": (ExpansionSource("browser_csv", AZ_MARICOPA_STATE_CP, AZ_MARICOPA_STATE_CP.list_url),
           ExpansionSource("pdf_table", AZ_MARICOPA_TAX_DEEDED, AZ_MARICOPA_TAX_DEEDED.document_url),
           ExpansionSource("pdf_text_lines", AZ_NAVAJO_BACK_TAX, AZ_NAVAJO_BACK_TAX.document_url),
           ExpansionSource("pdf_text_lines", AZ_LAPAZ_TAX_DEEDED, AZ_LAPAZ_TAX_DEEDED.document_url),
           ExpansionSource("linked_document", AZ_GREENLEE_OTC_LIENS, AZ_GREENLEE_OTC_LIENS.list_url)),
    # url = the page every run reads once; each county's file link comes from that page.
    "AL": tuple(ExpansionSource("al_transcript", c, c.list_url) for c in ALT.TRANSCRIPTS),
}


AVAILABLE_SPRINT_SOURCE_IDS = frozenset({"mi_detroit_landbank_lots", "mi_detroit_landbank_programs", "mi_oceana_landbank",
                                         "sc_horry_forfeited_land", "sc_georgetown_forfeited_land"})
AVAILABLE_FIVE_SOURCE_IDS = frozenset({"mo_stl_lra_inventory", "ok_oklahoma_county_owned", "pa_fayette_repository",
                                       "mn_ramsey_tax_forfeit"})
TN_SOURCE_IDS = frozenset({"tn_shelby_landbank"})

