"""The statewide parcel / assessment sources the enrichment factory may use,
one ParcelSourceConfig per state (six-state expansion sprint).

A config here is a description of a live layer, not permission: the
factory's `enrichment_allowed()` still refuses any source whose columns
were not verified live or whose publication decision is not APPROVED.
Evidence for every value below is the manual evidence run named in each
config's `notes` (docs/six-state-expansion.md).
"""
from __future__ import annotations

from .parcels import ParcelSourceConfig

# The state's STATEWIDE layer (at most one per state).
PARCEL_SOURCES: dict[str, ParcelSourceConfig] = {}
# Every registered layer, statewide and county-scoped, in registration order.
_ALL: list[ParcelSourceConfig] = []


OWNER_2026_10_25 = ("Owner's decision 2026-10-25: a public-record parcel layer collected to fill gaps on records the "
                    "product already holds; nothing is sold until legal review.")


def register(cfg: ParcelSourceConfig) -> ParcelSourceConfig:
    if any(c.source_id == cfg.source_id for c in _ALL):
        raise ValueError(f"{cfg.source_id} is already registered")
    if not cfg.counties:
        if cfg.state in PARCEL_SOURCES:
            raise ValueError(f"{cfg.state} already has a statewide parcel source")
        PARCEL_SOURCES[cfg.state] = cfg
    else:
        for other in _ALL:
            # Two county layers may serve one county only when they write
            # DIFFERENT columns (2026-10-27: Horry's assessor layer, its address
            # points and its open-data parcels): one column, one county source -
            # or when one of them is fill-blank only (TX enrichment 2026-10-27:
            # it never replaces what the other wrote).
            shared = other.written_columns() & cfg.written_columns()
            if other.state == cfg.state and other.counties and set(other.counties) & set(cfg.counties) and shared \
                    and not (cfg.fill_blank_only or other.fill_blank_only):
                raise ValueError(f"{cfg.source_id}: county scope overlaps {other.source_id} on {sorted(shared)}")
    _ALL.append(cfg)
    return cfg


def for_state(state: str) -> ParcelSourceConfig | None:
    return PARCEL_SOURCES.get(state)


def all_sources() -> list[ParcelSourceConfig]:
    return list(_ALL)


def for_county(state: str, county: str) -> list[ParcelSourceConfig]:
    """Every layer covering (state, county): county-scoped layers first (the
    county's own assessor is the closer source), then the statewide one."""
    scoped = [c for c in _ALL if c.state == state and c.counties and county in c.counties]
    statewide = [c for c in _ALL if c.state == state and not c.counties]
    return scoped + statewide


# ---------------------------------------------------------------------------
# Colorado - Governor's Office of Information Technology (OIT) GIS
# "Colorado_Public_Parcel_Composite": 2,599,744 parcels aggregated from county
# assessors, with account, owner, situs, legal description, acreage, land
# use, zoning and values. Fields read live (evidence pass 4, 2026-09-30).
# Terms: the item states the data "has been modified for use from its
# original source, which is the State of Colorado" and disclaims all
# warranties; the dataset description also says resale of the data is
# forbidden. PUBLICATION: approved by the owner on 2026-09-30 for display
# alongside the product's own county-sourced rows (not for resale of the
# dataset) - recorded here and in docs/six-state-expansion.md.
# Matched on (countyName, account) - Morgan County's certificate list
# publishes the assessor ACCOUNT number ("ACCT #"), which is this layer's
# `account` attribute; never on owner or address.
# ---------------------------------------------------------------------------
CO_OIT_PARCELS = register(ParcelSourceConfig(
    source_id="co_oit_public_parcels", state="CO",
    agency="Colorado Governor's Office of Information Technology (OIT) GIS",
    dataset="Colorado Public Parcels (Colorado_Public_Parcel_Composite)",
    landing_url="https://gis.colorado.gov/public/rest/services/Address_and_Parcel/Colorado_Public_Parcels/FeatureServer",
    layer_url="https://gis.colorado.gov/public/rest/services/Address_and_Parcel/Colorado_Public_Parcels/FeatureServer/0",
    id_field="account", id_rule="alnum",
    # Thin-fields sprint (2026-10-27): Saguache's 2026 Tax Sale list keeps the
    # assessor ACCOUNT in case_no and the 12-digit PARCEL number in parcel (the
    # column this layer is matched on), so the account-only match found none of
    # its 900 rows - the "64 of 994" the 2026-10-27 run reported were Morgan and
    # Douglas only. The layer publishes that parcel number as `parcel_id`
    # (Saguache, read live: 200 of 200 sampled list parcels equal exactly one
    # parcel_id, 0 ambiguous). An account (a letter + digits) and a parcel_id
    # (12 digits) can never normalize to the same key, and a key reaching two
    # different features is AMBIGUOUS (nothing written).
    alt_id_fields=("parcel_id",),
    field_map={"owner_name": "owner", "address": "situsAdd", "legal_desc": "legalDesc", "acreage": "landAcres",
               "land_use": "landUseDsc", "market": "apprValTot", "taxable_value": "asedValTot"},
    licence="State of Colorado (OIT GIS): data modified from its original source; no warranty; resale of the data "
            "is forbidden by the source. Displayed per the owner's publication decision of 2026-09-30.",
    publication_status="APPROVED", county_field="countyName", centroid=True, columns_verified=True,
    batch_size=25,   # 2026-10-27: two identifier attributes double the where clause; a GET past ~2 KB answers 404
    notes="evidence pass 4 (2026-09-30): layer 0 fields and count read live; apprValTot alias 'Parcel Total Value', "
          "asedValTot alias 'Taxable Value'.",
))


# ---------------------------------------------------------------------------
# Utah - Utah Geospatial Resource Center (UGRC), SGID "LIR" (Land Information
# Records) parcels: county year-end tax-roll attributes on parcel polygons.
# Licence: CC BY 4.0 (UGRC data license page, read live) - attribution to
# UGRC, a link to the licence and a note of changes are required. Only the
# Salt Lake County LIR layer's fields were read (evidence pass 3); Utah is
# NOT activated (no current tax-sale inventory until the May 2027 sale), so
# the runner refuses before any request. Registered so activation is data.
# ---------------------------------------------------------------------------
UT_UGRC_LIR = register(ParcelSourceConfig(
    source_id="ut_ugrc_lir_saltlake", state="UT",
    agency="Utah Geospatial Resource Center (UGRC)",
    dataset="SGID Parcels - Salt Lake County LIR (Parcels_SaltLake_LIR)",
    landing_url="https://gis.utah.gov/products/sgid/cadastre/parcels/",
    layer_url="https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/Parcels_SaltLake_LIR/FeatureServer/0",
    id_field="PARCEL_ID", id_rule="alnum",
    field_map={"address": "PARCEL_ADD", "market": "TOTAL_MKT_VALUE", "land_value": "LAND_MKT_VALUE",
               "acreage": "PARCEL_ACRES", "prop_type": "PROP_CLASS", "land_use": "PROP_TYPE",
               "year_built": "BUILT_YR", "living_area": "BLDG_SQFT"},
    licence="CC BY 4.0 (UGRC data license and disclaimer policy): credit UGRC, link the licence, note changes.",
    publication_status="APPROVED", county_field="COUNTY_NAME", centroid=True, columns_verified=True,
    notes="evidence pass 3 (2026-09-30): Salt Lake LIR fields read live; statewide LIR is published per county.",
))


# ---------------------------------------------------------------------------
# Wisconsin - Statewide Parcel Map Initiative, V12 (State Cartographer's
# Office / Wisconsin Land Information Program, DOA): 3,574,646 parcels with
# county assessed values (CNTASSDVALUE, LNDVALUE, IMPVALUE), estimated fair
# market value, assessed acres, owner and site address. Fields, counts and
# identifier shapes read LIVE (five-state sprint, runs 36793062673 /
# 36793611223 / 36793980491): Green County PARCELID is 13 digits and Dane
# County's 12 - exactly the digits of the counties' own published Tax
# Parcel Numbers (99-999 9999.9999 / 9999-999-9999-9), so the match is the
# 'digits' rule on (CONAME, PARCELID). TAXROLLYEAR is mostly 2025.
# LICENCE: the item says only "This data free for public consumption as of:
# 06/30/2026" and the SCO page "This data is provided free of charge" - no
# explicit grant covering commercial reuse or redistribution was read. So
# the source is UNREVIEWED: implemented and verified, refused by
# enrichment_allowed() until a publication decision approves it.
# ---------------------------------------------------------------------------
WI_SCO_V12 = register(ParcelSourceConfig(
    source_id="wi_sco_v12_parcels", state="WI",
    agency="Wisconsin State Cartographer's Office / Wisconsin Land Information Program (DOA)",
    dataset="V12 Statewide Parcel Map Database (V1200_WisconsinParcels_2026)",
    landing_url="https://www.sco.wisc.edu/parcels/data/",
    layer_url="https://services3.arcgis.com/n6uYoouQZW75n5WI/arcgis/rest/services/Wisconsin_Statewide_Parcels_DB/FeatureServer/0",
    id_field="PARCELID", id_rule="digits",
    field_map={"owner_name": "OWNERNME1", "address": "SITEADRESS", "assessed": "CNTASSDVALUE", "land_value": "LNDVALUE",
               "improvement_value": "IMPVALUE", "market": "ESTFMKVALUE", "acreage": "ASSDACRES"},
    licence="'This data free for public consumption as of: 06/30/2026' (item); 'This data is provided free of charge' (SCO "
            "data page). No explicit commercial reuse / redistribution grant read - UNREVIEWED.",
    publication_status="UNREVIEWED", county_field="CONAME",
    county_values={"Green": "GREEN", "Dane": "DANE", "Sauk": "SAUK"},
    value_year_field="TAXROLLYEAR", centroid=True, columns_verified=True, batch_size=50,
    # 2026-12-09 (outlines in all states, read live): Green and Dane write
    # PARCELID as digits only, Sauk as NNN-NNNN-NNNNN - so the query asks for
    # the digits key, spelled with Sauk's dashes there.
    id_query="normalized", county_query_spellings={"Sauk": "dash_3_4_5"},
    notes="five-state sprint evidence (2026-10-01): layer fields, count 3,574,646, Green / Dane PARCELID shapes. "
          "2026-12-09: PARCELID shapes read live per county (Green 13 digits, Dane 12 digits, Sauk NNN-NNNN-NNNNN); "
          "all 16 Dane and 2 Sauk listings matched exactly one polygon each. Publication stays UNREVIEWED for its "
          "attributes; its OUTLINES are owner-approved (harvesters/boundary/sources.py OWNER_DISPLAY_APPROVED).",
))


# ---------------------------------------------------------------------------
# Louisiana - East Baton Rouge Parish Assessor "Tax Parcel" dataset on Open
# Data BR (data.brla.gov, view ei2c-krsr): one record per tax parcel with the
# assessor's land, fair-market and assessed sums. LICENCE: the dataset's own
# metadata reads licenseId PUBLIC_DOMAIN ("Public Domain"), attribution "EBR
# Parish Assessor" - read live (enrichment-sprint evidence run 36832227666,
# 2026-10-01), the same basis the approved adjudicated list rests on. The
# ArcGIS service carrying the same parcels states "Access Constraints:
# copyright", so the Socrata publication is the one used.
# MATCH: the parish rows' parcel is the adjudicated list's PROPERTY NUMBER,
# shape 999-9999-9; this dataset's assessment_num has the same shape (194 of
# 200 sampled, run 36835470121) - 'exact' rule, no county attribute (the
# dataset is parish-wide). Two records for one number -> AMBIGUOUS. Only the
# attributes seen populated in the live sample are mapped.
# ---------------------------------------------------------------------------
LA_EBR_TAX_PARCELS = register(ParcelSourceConfig(
    source_id="la_ebr_tax_parcels", state="LA",
    agency="East Baton Rouge Parish Assessor (Open Data BR)",
    dataset="Tax Parcel (data.brla.gov ei2c-krsr)",
    landing_url="https://data.brla.gov/d/ei2c-krsr",
    layer_url="https://data.brla.gov/resource/ei2c-krsr.json",
    transport="socrata", id_field="assessment_num", id_rule="exact",
    field_map={"land_value": "sum_land_value", "market": "sum_fair_market_value", "assessed": "sum_assessed_value",
               "legal_desc": "legal_description",
               # Thin-states sprint (2026-10-27), from the dataset's own column
               # definitions (data.brla.gov/api/views/ei2c-krsr.json, read live):
               # physical_address "Physical address of the tax parcel" (never the
               # owner_address columns); sum_improvement_value "Improvement value
               # sum of the tax parcel".
               "address": "physical_address", "improvement_value": "sum_improvement_value"},
    no_value_patterns={"address": (r"[^0-9]*$",)},
    # 2026-10-27: no EBR dataset publishes a parcel area (the Lot / Lot Profile
    # / Property Information datasets' area_meas_acres is keyed on a planning
    # lot_id, never the assessment number; the roll's `units` counts
    # structures). This dataset's the_geom is "Shape geometry of the tax
    # parcel" (column definition, read live): the lot size is that polygon's
    # own area, labelled as derived (parcels.DERIVED_AREA_NOTE).
    derived_lot_area=True, geometry_field="the_geom",
    # 2026-10-28: the same matched polygon also gives the record its point -
    # the area-weighted centroid of the_geom (PARCEL_GIS / PARCEL_CENTROID,
    # coordinates.PROVENANCE_COORDINATES["statewide_parcel"]). 404 active
    # adjudicated rows had no coordinates; 400 of them already match here
    # (they carry this layer's derived lot area). A point outside Louisiana
    # is refused; two records for one number stay AMBIGUOUS and get no point.
    licence="Public Domain (Open Data BR dataset metadata, licenseId PUBLIC_DOMAIN); attribution: EBR Parish Assessor.",
    publication_status="APPROVED", county_field=None, centroid=True, columns_verified=True, batch_size=100,
    notes="enrichment sprint evidence (2026-10-01): licence run 36832227666; field names and assessment_num shape run 36835470121. "
          "All-sources engine deep probe (run 36922621158, 2026-10-01): 10,157 of 10,334 AVAILABLE rows match exactly on "
          "assessment_num; legal_description is populated on about 60% of the matched records, so it is now mapped "
          "(fill-blank only - the adjudicated list's own legal description keeps precedence).",
))


# ---------------------------------------------------------------------------
# Louisiana - East Baton Rouge Parish Assessor "EBRP Tax Roll" (Open Data BR,
# myfc-nh6n). One record per parcel per TAX YEAR (2015-2025). Licence read
# live: Public Domain - the same publisher and basis as the approved Tax
# Parcel dataset above. Column meanings are the dataset's OWN definitions
# (discover_sources.py --metadata, run 36940907360):
#   structure_use  "Type of use of the structure including commercial,
#                  residential or not determined"  -> land_use (raw value;
#                  NOT DETERMINED is no classification and is never stored;
#                  blank from tax year 2024 on, so taken from 2023 - see
#                  column_year_floor)
#   taxpayer_val   "TAXABLE PARISH - the taxable amount for determining Parish
#                  taxes derived from the sum of land/acreage value and any
#                  improvement value minus any applicable homestead
#                  exemption"                       -> taxable_value
#   legal_description "Full description of the tax parcel which serves as the
#                  legal record"                    -> legal_desc (fill-blank)
#   units          "Total number of structures attached to the tax parcel" -
#                  NOT acreage, so NOT mapped: no EBR dataset publishes acreage.
# Match (deep probe, run 36937077351): assessment_no equals the adjudicated
# list's parcel for 10,318 of 10,334 rows; the roll repeats each parcel once
# per year, so only the LATEST published year (and no year before 2024) is a
# candidate - two different records in that year stay AMBIGUOUS.
# ---------------------------------------------------------------------------
LA_EBR_TAX_ROLL = register(ParcelSourceConfig(
    source_id="la_ebr_tax_roll", state="LA",
    agency="East Baton Rouge Parish Assessor (Open Data BR)",
    dataset="EBRP Tax Roll (data.brla.gov myfc-nh6n)",
    landing_url="https://data.brla.gov/d/myfc-nh6n",
    layer_url="https://data.brla.gov/resource/myfc-nh6n.json",
    transport="socrata", id_field="assessment_no", id_rule="exact",
    field_map={"land_use": "structure_use", "taxable_value": "taxpayer_val", "legal_desc": "legal_description",
               # 2026-10-27: parcel_address "The physical or situs address of the
               # tax parcel" (column definition read live); fill-blank, after the
               # Tax Parcel dataset's physical_address. The taxpayer_addr_*
               # columns are the MAILING address and are never mapped.
               "address": "parcel_address"},
    no_value={"land_use": ("NOT DETERMINED",)},
    # A situs with no house number at all ("<street> RD") is not an address.
    no_value_patterns={"address": (r"[^0-9]*$",)},
    provenance_attrs=("tax_year", "vacant_lot_yn", "assessment_status"),
    latest_field="tax_year", latest_min=2024, value_year_field="tax_year",
    # STRUCTURE USE is filled on every matched record 2015-2023 and blank on
    # every 2024 / 2025 record (per-year fill, run 36942777361): land use comes
    # from tax year 2023, dated as such in its provenance.
    # PARCEL ADDRESS likewise (2026-10-27, per-year counts read live): 370,144
    # of 370,144 roll records carry it in tax year 2023, 3 of 373,713 in 2024
    # and 3 of 375,635 in 2025; among adjudicated records of 2023, 3,930 read
    # "N/A" (no value - SENTINEL_TEXT) and the rest a situs address.
    column_year_floor={"land_use": 2023, "address": 2023},
    licence="Public Domain (Open Data BR dataset metadata, licence read live in runs 36921157970 / 36940907360); attribution: EBR Parish Assessor.",
    publication_status="APPROVED", counties=("East Baton Rouge",), centroid=False, columns_verified=True, batch_size=100,
    notes="AVAILABLE sprint 2026-10-01: column definitions run 36940907360; identifier match run 36937077351 (10,318 of 10,334).",
))


# ---------------------------------------------------------------------------
# Texas - Jim Wells Central Appraisal District parcel web service (hosted by
# the district's GIS vendor, BIS Consultants). DEEP PROBE (all-sources engine,
# run 36922621158): all 11 Jim Wells AVAILABLE rows match exactly - the row's
# case_no (the LGBS account number) equals the layer's geoID (13 digits both
# sides); legalDescr is populated on 11 and legalAcrea on 9.
# LICENCE: the layer carries no licenseInfo / copyrightText and no terms of
# use were found. Appraisal records are public under the Texas Public
# Information Act, but public is not permission to republish: UNREVIEWED,
# so enrichment_allowed() refuses it until a publication review approves.
# ---------------------------------------------------------------------------
TX_JIM_WELLS_CAD = register(ParcelSourceConfig(
    source_id="tx_jim_wells_cad_parcels", state="TX",
    agency="Jim Wells Central Appraisal District (GIS hosted by BIS Consultants)",
    dataset="JimWellsCADWebService - Parcels",
    landing_url="https://services8.arcgis.com/36tOt5wOeEMz3tyS/arcgis/rest/services/JimWellsCADWebService/FeatureServer",
    layer_url="https://services8.arcgis.com/36tOt5wOeEMz3tyS/arcgis/rest/services/JimWellsCADWebService/FeatureServer/0",
    id_field="geoID", id_rule="alnum", row_id_column="case_no",
    field_map={"legal_desc": "legalDescr", "acreage": "legalAcrea"},
    licence="None stated on the layer (no licenseInfo / copyrightText) and no terms of use found - reuse not reviewed.",
    publication_status="UNREVIEWED", counties=("Jim Wells",), centroid=True, columns_verified=True, batch_size=50,
    notes="all-sources engine deep probe run 36922621158: 11 of 11 rows match on geoID = case_no; legalDescr 11, legalAcrea 9.",
))


# ---------------------------------------------------------------------------
# Owner's decision of 2026-10-25 (data-enrichment sprint): the five county
# parcel layers below are public records, collected to fill gaps on records
# the product already holds and to demonstrate coverage; nothing is sold
# until legal review. None publishes a licence, so each runs on an
# INTERNAL_RISK_ACCEPTANCE in data/source_permissions.csv (never permission),
# the same footing as co_oit_public_parcels. Every layer's fields were read
# live from the development sandbox on 2026-10-25, and a sample of the
# held records' own parcel numbers was matched exactly (counts in `notes`).
# Matching is the factory's deterministic rule: one feature for the row's own
# identifier, or nothing; a zero / blank value is never stored.
# ---------------------------------------------------------------------------

# Missouri - City of St. Louis Assessor "Assessor_Public_Parcels" layer 11
# ("Parcels", 134,336 features). ParcelId is the same 11-digit number the LRA
# inventory CSV publishes (20 of 20 sampled LRA parcels matched exactly).
# Supersedes the earlier, never-verified GIS.ASR.PARCELS configuration.
MO_STL_PARCELS = register(ParcelSourceConfig(
    source_id="mo_stl_parcels_coordinates", state="MO",
    agency="City of St. Louis Assessor (parcel GIS)",
    dataset="Assessor_Public_Parcels MapServer layer 11 (Parcels)",
    landing_url="https://www.stlouis-mo.gov/data/parcels.cfm",
    layer_url="https://maps8.stlouis-mo.gov/arcgis/rest/services/ASSESSOR/Assessor_Public_Parcels/MapServer/11",
    id_field="ParcelId", id_rule="exact",
    field_map={"assessed": "AsdTotal", "land_value": "AprLand", "year_built": "FirstYearBuilt"},
    licence="No licence or terms published on the layer (copyright and description blank). " + OWNER_2026_10_25,
    publication_status="APPROVED", centroid=True, columns_verified=True, batch_size=100,
    # 2026-10-27: LandArea / SQFT carry no published definition (layer
    # description blank; the Parcels.shp.xml metadata of the city's own
    # PARCELS.zip has empty attribute definitions for both - read live), so no
    # area attribute is mapped. The lot size is the matched parcel polygon's own
    # area, labelled as derived (parcels.DERIVED_AREA_NOTE).
    derived_lot_area=True,
    counties=("St. Louis City",),
    notes="Fields read live 2026-10-25 (maxRecordCount 2,000). Sample of 20 LRA parcels: 20 matched exactly on ParcelId; "
          "AsdTotal / AprLand filled on 16, FirstYearBuilt on 6. Coordinates are the area-weighted centroid of the matched "
          "parcel polygon (outSR 4326). The land-use code (AsrLandUse1) is not mapped: its decode table is not read yet.",
))

# Michigan - City of Detroit Office of the Assessor "Parcels (Current)"
# (parcel_file_current, 377,940 features, updated daily). parcel_id is the
# same string the Detroit Land Bank layers publish, trailing dot included
# (20 of 20 sampled DLBA parcels matched exactly). Land-bank parcels are
# tax-exempt, so their assessed and taxable values are 0 and are never stored.
MI_DETROIT_PARCELS = register(ParcelSourceConfig(
    source_id="mi_detroit_assessor_parcels", state="MI",
    agency="City of Detroit, Office of the Assessor",
    dataset="Parcels (Current) - parcel_file_current FeatureServer layer 0",
    landing_url="https://data.detroitmi.gov/",
    layer_url="https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/parcel_file_current/FeatureServer/0",
    id_field="parcel_id", id_rule="exact",
    field_map={"land_value": "amt_land_value", "prop_type": "property_class_description", "land_use": "use_code_description",
               "acreage": "total_acreage", "year_built": "year_built", "living_area": "total_floor_area",
               "legal_desc": "legal_description"},
    licence="Item licenseInfo blank; copyright 'Office of the Assessor, City of Detroit'. " + OWNER_2026_10_25,
    publication_status="APPROVED", centroid=False, columns_verified=True, batch_size=100,
    counties=("Wayne",),
    notes="Fields read live 2026-10-25 (maxRecordCount 1,000). Sample of 20 DLBA parcels: 20 matched exactly; land value, "
          "class, acreage and legal description filled on 20, use code on 18, year built / floor area on 1 (vacant lots). "
          "Assessed / taxable are 0 on land-bank parcels (exempt) and are not mapped.",
))

# Oklahoma - Oklahoma County GIS Hub "Tax Parcels Public" (TaxParcelsPublics_view).
# `pin` is written dddd-dd-ddd-dddd, the same form as the county-owned list's
# parcel (20 of 20 sampled matched; one pin returned two features, which the
# factory treats as AMBIGUOUS). County-owned parcels carry no value (exempt).
OK_OKLAHOMA_COUNTY_PARCELS = register(ParcelSourceConfig(
    source_id="ok_oklahoma_county_parcels", state="OK",
    agency="Oklahoma County (GIS Hub, Assessor tax parcels)",
    dataset="Tax Parcels Public - TaxParcelsPublics_view FeatureServer layer 0",
    landing_url="https://services8.arcgis.com/euhkr1dAJeQBIjV0/arcgis/rest/services/TaxParcelsPublics_view/FeatureServer",
    layer_url="https://services8.arcgis.com/euhkr1dAJeQBIjV0/arcgis/rest/services/TaxParcelsPublics_view/FeatureServer/0",
    id_field="pin", id_rule="exact",
    field_map={"acreage": "acres", "legal_desc": "legal",
               # 2026-10-27: `location` is the parcel's situs (the layer keeps
               # the owner's mailing address in mailingaddress1 / city / state,
               # never mapped). Among county-owned parcels the layer writes
               # "0 UNKNOWN <city>" where no street address exists (value-free
               # shape count: 349 of 586 sampled) - that is no address.
               "address": "location"},
    no_value_patterns={"address": (r"0+\s+UNKNOWN\b",)},
    licence="Hub catalog licence field blank; no terms found. " + OWNER_2026_10_25,
    publication_status="APPROVED", centroid=True, columns_verified=True, batch_size=25,
    counties=("Oklahoma",),
    notes="Fields read live 2026-10-25. Sample of 20 county-owned parcels: 20 matched on pin (21 features: one pin twice); "
          "acres filled on 20, legal on 21; market / assessed / taxable are 0 on county-owned parcels and are not mapped.",
))

# Arizona - Maricopa County Assessor "Parcels" (the Assessor's own ArcGIS
# server, MapServer layer 0, polygons, maxRecordCount 1,000). `APN` is the
# parcel number without dashes, the same form Maricopa's State CP list
# publishes (one listing writes it with dashes; the alnum rule removes them on
# both sides). Coordinates only: the centroid of the matched parcel's own
# polygon. The partial list address is left as the list published it.
AZ_MARICOPA_PARCELS = register(ParcelSourceConfig(
    source_id="az_maricopa_assessor_parcels", state="AZ",
    agency="Maricopa County Assessor's Office",
    dataset="Parcels - Assessor ArcGIS MapServer layer 0",
    landing_url="https://mcassessor.maricopa.gov/page/data_sales/",
    layer_url="https://gis.mcassessor.maricopa.gov/arcgis/rest/services/Parcels/MapServer/0",
    id_field="APN", id_rule="alnum", id_query="normalized", field_map={},
    licence=("Service copyright / licence fields blank; accessInformation 'Maricopa County Assessor's Office'. Assessor "
             "Data Downloads FAQ: selling or building products is allowed 'subject to applicable laws and disclosure "
             "requirements'; commercial users must comply with Arizona law on the commercial use of public records, and "
             "'Incorporating parcel data into a paid property platform may be commercial.' Owner's decision 2026-12-09: "
             "approved for locating listings while the product is free; revisit the Assessor's commercial-purpose form "
             "before any paid feature."),
    publication_status="APPROVED", centroid=True, columns_verified=True, batch_size=100,
    counties=("Maricopa",),
    notes="Fields read live 2026-12-09 (APN, APN_DASH, LATITUDE, LONGITUDE, PHYSICAL_* , polygon). Sample of 20 Maricopa "
          "State CP listings without coordinates: 20 matched exactly one feature each, all with polygon geometry.",
))

# ---------------------------------------------------------------------------
# Alabama locations (2026-12-09). The owner's decision of 2026-12-09 ("Yes
# outlines on all properties / And map locations"): place the Alabama listings
# with the counties' own parcel maps while the product is free. Every Alabama
# listing is an ADOR tax-sale transcript row whose `parcel` is the two-digit
# ADOR county code followed by the county's 16-digit parcel number (and 0, 1,
# 2 or 4 trailing digits); the `al_ador_ppin` row rule keeps exactly those 16
# digits, which each layer below publishes as its own parcel-number attribute.
# Coordinates only (the centroid of the matched parcel's own polygon); the
# list's address field is left as the list published it. Fields read live and
# about 20 listings per county sample-matched on 2026-12-09 (counts, never
# values, in each config's notes). Layers marked "KCS" are the county Revenue
# Commission's own public parcel service (its "Internet Spatial Viewer"),
# hosted for the county by its GIS contractor KCS on kcsgis.com; no login,
# key or payment, and the REST service itself has no click-through.
# ---------------------------------------------------------------------------
OWNER_2026_12_09_AL = ("Owner's decision 2026-12-09 ('Yes outlines on all properties / And map locations'): approved for "
                       "locating Alabama listings while the product is free; revisit before any paid feature.")
AL_ROWS = ("al_ador_transcripts",)


def _al_layer(source_id: str, county: str, agency: str, dataset: str, landing_url: str, layer_url: str, id_field: str,
              licence: str, notes: str, row_id_rule: str = "al_ador_ppin", field_map: dict | None = None,
              **extra) -> ParcelSourceConfig:
    return register(ParcelSourceConfig(
        source_id=source_id, state="AL", agency=agency, dataset=dataset, landing_url=landing_url, layer_url=layer_url,
        id_field=id_field, id_rule="digits", row_id_rule=row_id_rule, id_query="normalized", field_map=field_map or {},
        licence=licence + " " + OWNER_2026_12_09_AL, publication_status="APPROVED", centroid=True,
        columns_verified=True, batch_size=100, counties=(county,), row_source_ids=AL_ROWS, notes=notes, **extra))


AL_JEFFERSON_PARCELS = _al_layer(
    "al_jefferson_county_parcels", "Jefferson",
    agency="Jefferson County Commission, Alabama (Information Technology Services - GIS Division)",
    dataset="Parcels - Basemap/Parcels MapServer layer 0 (rebuilt nightly from the Tax Assessor's boundaries)",
    landing_url="https://jccgis.jccal.org/server/rest/services/Basemap/Parcels/MapServer",
    layer_url="https://jccgis.jccal.org/server/rest/services/Basemap/Parcels/MapServer/0", id_field="PID",
    licence="Service copyright 'Jefferson County Commission; Information Technology Services - GIS Division'; no "
            "licence or use terms published on the service.",
    notes="Fields read live 2026-12-09 (PID = the 16-digit parcel number, polygon; 410,194 features). Samples of 24 and "
          "200 Jefferson listings (Birmingham and Bessemer divisions): 22 of 24 and 189 of 200 matched exactly one "
          "feature; 3 of 200 hit two features (AMBIGUOUS, nothing written); 2 of 200 carry a placeholder number (no key). "
          "2026-12-27 (gap list item 6): also the Tax Assessor's situs address (ADDR_APR), assessed value (AssdValue) and "
          "acreage (ACRES_APR); an address without a house number is not stored.",
    field_map={"address": "ADDR_APR", "assessed": "AssdValue", "acreage": "ACRES_APR"},
    no_value_patterns={"address": (r"[^0-9]*$", r"0+\s.*")})

AL_MONTGOMERY_PARCELS = _al_layer(
    "al_montgomery_county_parcels", "Montgomery",
    agency="City of Montgomery, Alabama GIS (county-wide tax parcels, every municipality code)",
    dataset="Parcels - DBO.Parcels MapServer layer 0",
    landing_url="https://mgmgis.montgomeryal.gov/arcgis/rest/services/Parcels/MapServer",
    layer_url="https://mgmgis.montgomeryal.gov/arcgis/rest/services/Parcels/MapServer/0", id_field="PID",
    licence="Service copyright and description blank; no licence or use terms published.",
    notes="Fields read live 2026-12-09 (PID = the 16-digit parcel number, ParcelNo the spaced form, polygon; 106,251 "
          "features across the county's municipality codes). Sample of 22 Montgomery listings: 21 matched exactly one "
          "feature; 1 carries a 17-digit number (no key). 2026-12-27 (gap list item 6): also the situs address "
          "(PropertyAddr1) and the land, improvement and total values; an address without a house number is not stored.",
    field_map={"address": "PropertyAddr1", "land_value": "TotalLandValue", "improvement_value": "TotalImpValue",
               "market": "TotalValue"},
    no_value_patterns={"address": (r"[^0-9]*$", r"0+\s.*")})

AL_MOBILE_PARCELS = _al_layer(
    "al_mobile_revenue_parcels", "Mobile",
    agency="Mobile County Revenue Commission, Alabama (Mapping Department)",
    dataset="Mobile County Alabama Tax Parcels - MCRC_Public_Parcels FeatureServer layer 0",
    landing_url="https://www.arcgis.com/home/item.html?id=07c93ca64bbf4fb8a8d49b7ea80ef067",
    layer_url="https://services8.arcgis.com/HND1NcQt6vgOGn1z/arcgis/rest/services/MCRC_Public_Parcels/FeatureServer/0",
    id_field="Parcel_Number",
    licence="Item licence field: a disclaimer only ('for informational purposes only ... not suitable for legal, "
            "engineering, or surveying purposes ... This data is for tax purposes only'); accessInformation 'Mapping "
            "Department, Mobile County Revenue Commission'. Used only to place tax-sale listings.",
    notes="Fields read live 2026-12-09 (Parcel_Number = the 16-digit number written NNNNNNNNNNNNN.NNN, polygon; "
          "214,100 features). Sample of 22 Mobile listings: 14 of the 15 with a 16-digit number matched exactly one "
          "feature; 7 carry a 13- or 15-digit Mobile number with no sub-parcel digits (no key - never padded).",
    row_id_rule="al_mobile_ppin", query_spelling="mobile_dot")

AL_CALHOUN_PARCELS = _al_layer(
    "al_calhoun_county_parcels", "Calhoun",
    agency="Calhoun County, Alabama (county mapping office, Parcel Viewer)",
    # 2026-12-30: the county renamed the service (Parcel_Viewer_IPV is gone); the same
    # 'Owner Parcels' layer with the same fields is layer 67 of ParcelViewer (75,194 features).
    dataset="ParcelViewer MapServer layer 67 'Owner Parcels'",
    landing_url="https://gis.calhouncounty.org/arcgis/rest/services/ParcelViewer/MapServer",
    layer_url="https://gis.calhouncounty.org/arcgis/rest/services/ParcelViewer/MapServer/67", id_field="PARCEL_NUMBER",
    licence="Service description: 'considered reliable but is not guaranteed ... not to be used for conveyance it is "
            "for reference only.' No licence published.",
    notes="Fields read live 2026-12-09 (PARCEL_NUMBER = the 16-digit number, polygon; 75,679 features). Sample of 22 "
          "Calhoun listings: 21 matched exactly one feature; 1 carries a placeholder number (no key).")

_KCS = ("Hosted for the county by its GIS contractor KCS (service copyright 'KCS'); the county's public parcel viewer "
        "shows a no-warranty disclaimer; no licence or use terms published on the service.")

AL_ETOWAH_PARCELS = _al_layer(
    "al_etowah_county_parcels", "Etowah",
    agency="Etowah County Revenue Commission, Alabama (Parcel Viewer, hosted by KCS)",
    dataset="Etowah_Public_ISV MapServer layer 91 'Parcels'",
    landing_url="https://isv.kcsgis.com/al.etowah_revenue/",
    layer_url="https://web3.kcsgis.com/kcsgis/rest/services/Etowah/Etowah_Public_ISV/MapServer/91", id_field="PARCELID",
    licence=_KCS,
    notes="Fields read live 2026-12-09 (PARCELID = the 16-digit number, polygon; 75,757 features). Sample of 22 Etowah "
          "listings: 22 matched exactly one feature. (The City of Gadsden's TaxParcel layer returns no geometry and "
          "covers the city only - not used.)")

AL_TALLADEGA_PARCELS = _al_layer(
    "al_talladega_county_parcels", "Talladega",
    agency="Talladega County Revenue Commission, Alabama (Revenue GIS, hosted by KCS)",
    dataset="Talladega County Revenue GIS (Public) - Talladega_Public_ISV MapServer layer 51 'Parcels'",
    landing_url="https://isv.kcsgis.com/al.talladega_revenue/",
    layer_url="https://al61portal.kcsgis.com/al61server/rest/services/Talladega_Public_ISV/MapServer/51", id_field="PARCELID",
    licence=_KCS,
    notes="Fields read live 2026-12-09 (PARCELID = the 16-digit number, polygon; 58,013 features). Sample of 22 "
          "Talladega listings: 22 matched exactly one feature.")

AL_HOUSTON_PARCELS = _al_layer(
    "al_houston_county_parcels", "Houston",
    agency="Houston County Revenue Commission, Alabama (Public ISV, hosted by KCS)",
    dataset="Houston_Public_ISV MapServer layer 42 'Parcels'",
    landing_url="https://isv.kcsgis.com/al.houston_revenue/",
    layer_url="https://al38portal.kcsgis.com/al38server/rest/services/Revenue/Houston_Public_ISV/MapServer/42",
    id_field="PARCEL_NUMBER", licence=_KCS,
    notes="Fields read live 2026-12-09 (PARCEL_NUMBER = the 16-digit number, polygon; 61,752 features). Sample of 22 "
          "Houston listings: 22 matched exactly one feature.")

AL_MORGAN_PARCELS = _al_layer(
    "al_morgan_county_parcels", "Morgan",
    agency="Morgan County Revenue Commission, Alabama (Revenue GIS, hosted by KCS)",
    dataset="Morgan County Revenue GIS (Public) - Morgan_Public_ISV MapServer layer 132 'Parcels'",
    landing_url="https://isv.kcsgis.com/al.morgan_revenue/",
    layer_url="https://al52portal.kcsgis.com/al52server/rest/services/Mapping/Morgan_Public_ISV/MapServer/132",
    id_field="PID", licence=_KCS,
    notes="Fields read live 2026-12-09 (PID = the 16-digit number, polygon; 76,972 features). Sample of 22 Morgan "
          "listings: 22 matched exactly one feature.")

AL_BALDWIN_PARCELS = _al_layer(
    "al_baldwin_county_parcels", "Baldwin",
    agency="Baldwin County Revenue Commission, Alabama (Public ISV, hosted by KCS)",
    dataset="Baldwin_Public_ISV MapServer layer 31 'Parcels'",
    landing_url="https://isv.kcsgis.com/al.baldwin_revenue/",
    layer_url="https://web6.kcsgis.com/kcsgis/rest/services/Baldwin/Baldwin_Public_ISV/MapServer/31",
    id_field="PARCELID", licence=_KCS,
    notes="Fields read live 2026-12-09 (PARCELID = the 16-digit number without the county code, PID the dashed form "
          "with it, polygon; 162,710 features). Sample of 22 Baldwin listings: 22 matched exactly one feature.")

# ---------------------------------------------------------------------------
# Outlines in all states (owner, 2026-12-09, verbatim: "Outlines in all
# states", after "Yes outlines on all properties"). More Alabama counties with
# transcript listings, each the county's own public parcel service, located
# and outlined like the nine above. Fields and geometry type read live and the
# county's listings sample-matched on 2026-12-09 (counts only, in the notes).
# "Capture CAMA" services (gis.capturecama.com, maps.shelbyal.com
# CaptureServices) are the county Revenue / Tax office's own public parcel maps
# run by its CAMA contractor; no login, key or payment, no click-through on
# the REST service.
# ---------------------------------------------------------------------------
OWNER_2026_12_09_ALL_STATES = ("Owner's decision 2026-12-09 ('Outlines in all states', after 'Yes outlines on all "
                               "properties'): official government parcel layers approved for display while the product is "
                               "free; revisit before any paid feature.")
_CAPTURE = ("Served for the county by its CAMA / GIS contractor (Capture CAMA); no copyright, licence or use terms "
            "published on the service.")

AL_SHELBY_PARCELS = _al_layer(
    "al_shelby_county_parcels", "Shelby",
    agency="Shelby County, Alabama Property Tax Commissioner (parcel map, Capture CAMA services)",
    dataset="PropertyTaxOfficeBase MapServer layer 92 'PARCEL'",
    landing_url="https://maps.shelbyal.com/gisserver/rest/services/CaptureServices/PropertyTaxOfficeBase/MapServer",
    layer_url="https://maps.shelbyal.com/gisserver/rest/services/CaptureServices/PropertyTaxOfficeBase/MapServer/92",
    id_field="Assess_Num", licence=_CAPTURE, row_id_rule="al_ppin_r1", query_spelling="ppin_r1_spaced",
    notes="Fields read live 2026-12-09 (Assess_Num = the parcel number written TT R SS Q BBB PPP.SSS - a ONE-digit "
          "range, 15 digits; polygon; 108,766 features). Sample of 40 Shelby listings: 40 matched exactly one feature.")

AL_RUSSELL_PARCELS = _al_layer(
    "al_russell_county_parcels", "Russell",
    agency="Russell County Revenue Commissioner, Alabama (parcel map, Capture CAMA)",
    dataset="RussellAL MapServer layer 133 'Parcel'",
    landing_url="https://gis.capturecama.com/arcgis/rest/services/RussellAL/RussellAL/MapServer",
    layer_url="https://gis.capturecama.com/arcgis/rest/services/RussellAL/RussellAL/MapServer/133",
    id_field="PARCELID", licence=_CAPTURE, row_id_rule="al_ppin_q2", query_spelling="ppin_q2_spaced",
    notes="Fields read live 2026-12-09 (PARCELID = the parcel number written TT RR SS QQ BBB PPP.SSS - a TWO-digit "
          "quarter, 17 digits; polygon). Sample of 40 Russell listings: 38 matched exactly one feature; 1 hit two "
          "features (AMBIGUOUS, nothing written); 1 carries a 15-digit number (no key).")

AL_DALLAS_PARCELS = _al_layer(
    "al_dallas_county_parcels", "Dallas",
    agency="Dallas County, Alabama (parcel map, Capture CAMA)",
    dataset="DallasCapture MapServer layer 163 'PARCEL'",
    landing_url="https://gis.capturecama.com/arcgis/rest/services/DallasAL/DallasCapture/MapServer",
    layer_url="https://gis.capturecama.com/arcgis/rest/services/DallasAL/DallasCapture/MapServer/163",
    id_field="PARCEL_ID", licence=_CAPTURE,
    notes="Fields read live 2026-12-09 (PARCEL_ID = the 16-digit parcel number, polygon). Sample of 40 Dallas "
          "listings: 36 matched exactly one feature; 2 not on the layer; 2 carry a 15-digit number (no key).")

AL_MACON_PARCELS = _al_layer(
    "al_macon_county_parcels", "Macon",
    agency="Macon County, Alabama (parcel map, Capture CAMA)",
    dataset="MaconCapture MapServer layer 1 'Parcel_Polygon'",
    landing_url="https://gis.capturecama.com/arcgis/rest/services/MaconAL/MaconCapture/MapServer",
    layer_url="https://gis.capturecama.com/arcgis/rest/services/MaconAL/MaconCapture/MapServer/1",
    id_field="PARCELID", licence=_CAPTURE,
    notes="Fields read live 2026-12-09 (PARCELID = the 16-digit parcel number, polygon). All 17 Macon listings "
          "read: 13 matched exactly one feature; 4 carry a 15-digit number (no key).")

AL_BARBOUR_PARCELS = _al_layer(
    "al_barbour_county_parcels", "Barbour",
    agency="Barbour County, Alabama (parcel map, Capture CAMA)",
    dataset="BarbourCapture MapServer layer 213 'Parcel'",
    landing_url="https://gis.capturecama.com/arcgis/rest/services/BarbourAL/BarbourCapture/MapServer",
    layer_url="https://gis.capturecama.com/arcgis/rest/services/BarbourAL/BarbourCapture/MapServer/213",
    id_field="PARCELID", licence=_CAPTURE,
    notes="Fields read live 2026-12-09 (PARCELID = the 16-digit parcel number, polygon). All 3 Barbour listings "
          "read: 2 matched exactly one feature; 1 not on the layer.")

AL_DEKALB_PARCELS = _al_layer(
    "al_dekalb_county_parcels", "DeKalb",
    agency="DeKalb County Revenue Commission, Alabama (Public ISV, hosted by KCS)",
    dataset="Dekalb_Public_ISV MapServer layer 48 'Current Parcels'",
    landing_url="https://isv.kcsgis.com/al.dekalb_revenue/",
    layer_url="https://al28portal.kcsgis.com/al28server/rest/services/Dekalb_Public_ISV/MapServer/48",
    id_field="PARCELID", licence=_KCS,
    notes="Fields read live 2026-12-09 (PARCELID = the 16-digit parcel number, polygon). All 8 DeKalb listings read: "
          "8 matched exactly one feature.")

AL_MADISON_PARCELS = _al_layer(
    "al_madison_county_parcels", "Madison",
    agency="Madison County Tax Assessor, Alabama (Public ISV, hosted by KCS)",
    dataset="Madison_Public_ISV MapServer layer 185 'Parcels'",
    landing_url="https://web3.kcsgis.com/kcsgis/rest/services/Madison/Madison_Public_ISV/MapServer",
    layer_url="https://web3.kcsgis.com/kcsgis/rest/services/Madison/Madison_Public_ISV/MapServer/185",
    id_field="ParcelNum", licence=_KCS, query_spelling="ppin_dashed",
    notes="Fields read live 2026-12-09 (ParcelNum = the 16-digit parcel number written TT-RR-SS-Q-BBB-PPP.SSS, "
          "polygon). All 5 Madison listings read: 5 matched exactly one feature.")


# Tennessee - Shelby County Assessor of Property certified parcels (2026-12-09,
# outlines in all states). The state's Comptroller layer covers 86 counties and
# NOT Shelby (read live), so the Assessor's own layer is used. Outline only: no
# attribute is mapped.
TN_SHELBY_ASSESSOR_PARCELS = register(ParcelSourceConfig(
    source_id="tn_shelby_assessor_parcels", state="TN",
    agency="Shelby County Assessor of Property, Memphis, TN (GIS)",
    dataset="Parcel/CERTParcel MapServer layer 0 (certified parcels)",
    landing_url="https://scgis.shelbycountytn.gov/serverhigh/rest/services/Parcel/CERTParcel/MapServer",
    layer_url="https://scgis.shelbycountytn.gov/serverhigh/rest/services/Parcel/CERTParcel/MapServer/0",
    id_field="TPARCEL", id_rule="tn_shelby_parcel", id_query="normalized", field_map={},
    licence="Service copyright 'Shelby County Assessor of Property, Memphis, TN'; no licence or use terms published. "
            + OWNER_2026_12_09_ALL_STATES,
    publication_status="APPROVED", columns_verified=True, batch_size=100, counties=("Shelby",),
    row_source_ids=("tn_shelby_landbank",), legacy_tls_renegotiation=True,
    notes="Fields read live 2026-12-09 (TPARCEL = the parcel id with blanks written as 0, 13 characters or 14 with a "
          "suffix letter; polygon; 353,334 features). Sample of 60 Land Bank listings: 60 matched exactly one feature. "
          "The host needs TLS legacy renegotiation (legacy_tls_renegotiation).",
))

# South Carolina - York County's own parcel layer (2026-12-09, outlines in all
# states). TAXMAPID is the tax sale list's own identifier. Outline only.
SC_YORK_COUNTY_PARCELS = register(ParcelSourceConfig(
    source_id="sc_york_county_parcels", state="SC",
    agency="York County Government, South Carolina (GIS)",
    dataset="Parcels FeatureServer layer 0",
    landing_url="https://www.arcgis.com/home/item.html?id=c27c00901daa4f0484c47a3719a8f03b",
    layer_url="https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/Parcels/FeatureServer/0",
    id_field="TAXMAPID", id_rule="exact", field_map={},
    licence="Item licence field: a disclaimer only (no warranty; 'THIS MAP IS NOT A LEGAL SURVEY'). No reuse licence. "
            + OWNER_2026_12_09_ALL_STATES,
    publication_status="APPROVED", columns_verified=True, batch_size=100, counties=("York",),
    notes="Fields read live 2026-12-09 (TAXMAPID = the 10-digit tax map id, polygon; 134,559 features). Sample of 80 "
          "York tax sale listings: 80 matched exactly one feature.",
))

# Minnesota - MnGeo's compilation of the counties that publish their parcels as
# open data (Ramsey and Wright among them; Hubbard is not), and Hubbard
# County's own open-data tax parcels (2026-12-09, outlines in all states).
MN_MNGEO_OPEN_PARCELS = register(ParcelSourceConfig(
    source_id="mn_mngeo_open_parcels", state="MN",
    agency="Minnesota Geospatial Information Office (MnGeo), from the counties' own open parcel data",
    dataset="Parcels, Compiled from Opt-In Open Data Counties, Minnesota - plan_parcels_open FeatureServer layer 0",
    landing_url="https://gisdata.mn.gov/dataset/plan-parcels-open",
    layer_url="https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0",
    id_field="county_pin", id_rule="exact", field_map={},
    licence="Item licence field: 'Please view MnGeo's data disclaimer'; no reuse licence text read. "
            + OWNER_2026_12_09_ALL_STATES,
    publication_status="APPROVED", columns_verified=True, batch_size=100,
    # 2026-12-24 (owner: outlines on all properties): St. Louis, Crow Wing and
    # Itasca are opt-in counties of the same compilation, and their county_pin
    # is written exactly as our rows write the parcel (read live: St. Louis
    # NNN-NNNN-NNNNN, Crow Wing 8 digits, Itasca NN-NNN-NNNN). Hennepin is in
    # the layer too, but writes its PIN without the dashes our rows carry, so
    # it is not added here (no reformatting under the exact rule).
    counties=("Ramsey", "Wright", "St. Louis", "Crow Wing", "Itasca"),
    county_field="co_name",
    notes="Fields read live 2026-12-09 (county_pin = the county's own PIN, co_name the county; polygon; 2,714,537 "
          "features). All 34 Ramsey and 31 Wright listings read: every one matched exactly one feature. 2026-12-24: "
          "co_name 'St. Louis' (186,323 features), 'Crow Wing' (75,417) and 'Itasca' (80,693) read live; the "
          "county_pin shape equals our rows' parcel shape in each.",
))

MN_HUBBARD_COUNTY_PARCELS = register(ParcelSourceConfig(
    source_id="mn_hubbard_county_parcels", state="MN",
    agency="Hubbard County, Minnesota (GIS / Environmental Services)",
    dataset="OpenData/Hubbard_County_Tax_Parcels FeatureServer layer 0 'Tax Parcels'",
    landing_url="https://gis.co.hubbard.mn.us/arcgis/rest/services/OpenData/Hubbard_County_Tax_Parcels/FeatureServer",
    layer_url="https://gis.co.hubbard.mn.us/arcgis/rest/services/OpenData/Hubbard_County_Tax_Parcels/FeatureServer/0",
    id_field="DOTPIN", id_rule="exact", field_map={},
    licence="Service copyright 'Hubbard County GIS, Hubbard County Environmental Services ...'; published in the "
            "county's OpenData folder; no licence text read. " + OWNER_2026_12_09_ALL_STATES,
    publication_status="APPROVED", columns_verified=True, batch_size=100, counties=("Hubbard",),
    notes="Fields read live 2026-12-09 (DOTPIN = the parcel number written NN.NN.NNNNN, polygon; 29,248 features). "
          "All 7 Hubbard listings read: 7 matched exactly one feature.",
))

# Pennsylvania - City of Philadelphia, Office of Property Assessment,
# "Properties" (opa_properties_public on the city's Carto SQL API; nightly).
# parcel_number is the 9-digit OPA account the Land Bank / LAMA list carries
# (39 of 40 sampled rows matched exactly, 2026-12-27). Market value, category,
# building description and lot area are published on every matched row; year
# built only when OPA did not mark it as an estimate. Owner columns are never
# read. Gap list item 7 (docs/enrichment-gaps-2026-12-27.md).
PA_PHILADELPHIA_OPA = register(ParcelSourceConfig(
    source_id="pa_philadelphia_opa_properties", state="PA",
    agency="City of Philadelphia, Office of Property Assessment",
    dataset="Philadelphia Properties and Current Assessments (opa_properties_public, Carto SQL API)",
    landing_url="https://opendataphilly.org/datasets/philadelphia-properties-and-assessment-history",
    layer_url="https://phl.carto.com/api/v2/sql", transport="carto", carto_table="opa_properties_public",
    id_field="parcel_number", id_rule="exact",
    field_map={"market": "market_value", "prop_type": "category_code_description",
               "land_use": "building_code_description", "lot_sqft": "total_area",
               "living_area": "total_livable_area", "bedrooms": "number_of_bedrooms", "bathrooms": "number_of_bathrooms"},
    conditional_map={"year_built": ("year_built", "year_built_estimate", ("N", ""))},
    provenance_attrs=("assessment_date",),
    licence="OpenDataPhilly lists the dataset under the 'City of Philadelphia License' (terms at metadata.phila.gov; not read). "
            "Interim internal risk acceptance (data/source_permissions.csv).",
    publication_status="APPROVED", centroid=False, columns_verified=True, batch_size=100,
    counties=("Philadelphia",),
    notes="Fields read live 2026-12-27: 39 of 40 sampled Land Bank / LAMA parcels matched parcel_number exactly; market_value "
          "and total_area on 39, year built / living area / bedrooms on 2 (vacant lots), both year-built values marked as "
          "estimates and so not written.",
))

# Pennsylvania - Fayette County parcels on PASDA (Penn State), "Fayette County
# Parcels region 202602". TAXIDNUM (NN-NN-NNNN) matched 12 of 20 sampled
# repository parcels exactly; the others carry a unit suffix (-77, -98, ...)
# the layer does not publish and stay unmatched - never trimmed to fit.
PA_FAYETTE_PARCELS = register(ParcelSourceConfig(
    source_id="pa_fayette_pasda_parcels", state="PA",
    agency="Fayette County, PA (published on PASDA, Penn State)",
    dataset="Fayette County Parcels region 202602 (PASDA FayetteCounty MapServer layer 2)",
    landing_url="https://www.pasda.psu.edu/download/fayettecounty",
    layer_url="https://mapservices.pasda.psu.edu/server/rest/services/pasda/FayetteCounty/MapServer/2",
    id_field="TAXIDNUM", id_rule="exact", field_map={},
    licence="PASDA metadata: access constraints 'None', use constraints 'None'; originator Fayette County, PA. " + OWNER_2026_10_25,
    publication_status="APPROVED", centroid=True, columns_verified=True, batch_size=25, derived_lot_area=True,
    counties=("Fayette",),
    notes="Fields read live 2026-10-25 (TAXIDNUM, TAXSHORT, geometry only). Sample of 20 repository parcels: 12 matched exactly. "
          "Coordinates only.",
))

# Pennsylvania - Monroe County parcels on PASDA (Penn State), "Monroe County
# Parcels 202203" (2026-12-27). The layer publishes MAPNUMBER (the county's
# 14-digit PIN) and the outline only - no address, value or use; Monroe sells
# its assessment data, so those stay empty. The repository-auction list prints
# the same PIN as "Map #" (80 of 80 sampled rows, 14 digits). Coordinates are
# the outline's centroid; the lot size is the outline's own area, labelled as
# derived.
PA_MONROE_PARCELS = register(ParcelSourceConfig(
    source_id="pa_monroe_pasda_parcels", state="PA",
    agency="Monroe County, PA (published on PASDA, Penn State)",
    dataset="Monroe County Parcels 202203 (PASDA MonroeCounty MapServer layer 1)",
    landing_url="https://www.pasda.psu.edu/download/monroecounty",
    layer_url="https://mapservices.pasda.psu.edu/server/rest/services/pasda/MonroeCounty/MapServer/1",
    id_field="MAPNUMBER", id_rule="exact", field_map={},
    licence="PASDA metadata MonroeCounty_Parcels202203: Access_Constraints 'None', Use_Constraints 'None'; originator "
            "Monroe County, Pennsylvania. Read 2026-12-27.",
    publication_status="APPROVED", centroid=True, columns_verified=True, batch_size=25, derived_lot_area=True,
    counties=("Monroe",),
    notes="Fields read live 2026-12-27 (OBJECTID, MAPNUMBER, Shape_Area / Shape_Length, geometry): 98,649 polygons, "
          "MAPNUMBER 14 digits (390 of 400 sampled; the rest add a unit letter). Coordinates and lot size only.",
))

# South Carolina - Horry County open-data "Parcels" (gisportal.horrycounty.org
# OpenData). PIN is numeric on the layer and the FLC list's 11-digit PIN
# (12 of 20 sampled matched; the unmatched ones are 998... mobile-home
# accounts with no parcel polygon).
SC_HORRY_PARCELS = register(ParcelSourceConfig(
    source_id="sc_horry_county_parcels", state="SC",
    agency="Horry County, SC (GIS open data)",
    dataset="OpenData Parcels FeatureServer layer 0",
    landing_url="https://gisportal.horrycounty.org/server/rest/services/OpenData/Parcels/FeatureServer",
    layer_url="https://gisportal.horrycounty.org/server/rest/services/OpenData/Parcels/FeatureServer/0",
    id_field="PIN", id_rule="numeric", id_query="number", field_map={},
    licence="Licence field and copyright blank; no terms found. " + OWNER_2026_10_25,
    publication_status="APPROVED", centroid=True, columns_verified=True, batch_size=100,
    counties=("Horry",),
    notes="Fields read live 2026-10-25 (PIN, TMS, geometry). Sample of 20 FLC parcels: 12 matched; the rest are 998... "
          "mobile-home accounts with no polygon. Coordinates only.",
))


# ---------------------------------------------------------------------------
# Thin-states sprint (2026-10-27; docs/enrich-thin-states-2026-10-27.md).
# The owner's request "enrich every property" under the standing decisions of
# 2026-10-25 / 2026-10-26 (collect every source now, legal review to follow).
# Each layer below is the county's OWN assessor / GIS publication, matched on
# the row's own identifier only (never an address, a name or a location),
# with every column mapped from the layer's own field names / definitions; a
# zero / blank / sentinel is never stored. Layers that publish no licence run
# on an INTERNAL_RISK_ACCEPTANCE permission record (never permission);
# Douglas County's layers carry the county's own CC BY-SA 4.0 licence.
# ---------------------------------------------------------------------------
OWNER_2026_10_27 = ("Owner's request 2026-10-27 ('enrich every property') under the standing decisions of 2026-10-25 / "
                    "2026-10-26: a public-record layer collected to fill gaps on records the product already holds; legal "
                    "review to follow; nothing sold until then.")

# South Carolina - Horry County's public assessor parcel layer (horrycounty.org
# gispublic, Public/HorryCountyGIS MapServer layer 24 "Parcels", 274,725
# features): the Assessor's acreage, legal description and assessed / market /
# taxable values on the parcel polygon, keyed on the same numeric PIN as the
# open-data parcel layer above (which keeps the coordinates; the two layers
# write different columns). LandUseCode is a bare numeric code with no decode
# table published on the layer - not mapped. Owner / mailing fields never are.
SC_HORRY_ASSESSOR = register(ParcelSourceConfig(
    source_id="sc_horry_assessor_parcels", state="SC",
    agency="Horry County, SC (Assessor parcel data on the county's public GIS)",
    dataset="Public/HorryCountyGIS MapServer layer 24 (Parcels)",
    landing_url="https://www.horrycounty.org/gispublic/rest/services/Public/HorryCountyGIS/MapServer",
    layer_url="https://www.horrycounty.org/gispublic/rest/services/Public/HorryCountyGIS/MapServer/24",
    id_field="PIN", id_rule="numeric", id_query="number",
    field_map={"acreage": "Acreage", "legal_desc": "LegalDescr", "assessed": "AssessedProp", "market": "MarketProp",
               "land_value": "MarketLand", "improvement_value": "MarketImprv", "taxable_value": "TaxableProp"},
    licence="Layer copyright blank; no licence or terms published on the service. " + OWNER_2026_10_27,
    publication_status="APPROVED", centroid=False, columns_verified=True, batch_size=100,
    counties=("Horry",), derived_lot_area=True, derived_area_skip=("LegalDescr", r"\bUNIT\b|CONDO|\bHPR\b"),
    notes="Acreage is published as 0.0 on platted lots and condo units (2026-11-30: three sampled tax-sale PINs all 0.0); "
          "a zero is never stored, so the polygon area is used, never for a unit ('UNIT' / 'CONDO' / 'HPR' in LegalDescr). "
          "Fields read live 2026-10-27 (maxRecordCount 2,000); sample of 300: Acreage 276, LegalDescr 299, AssessedProp 295, "
          "MarketProp 298, MarketLand 298, MarketImprv 147, TaxableProp 298 filled; PIN 11 digits (as the FLC list's PIN).",
))

# South Carolina - Horry County open-data "AddressPoints" (246,621 points):
# the county's situs address points, each carrying the PIN of its parcel.
# address <- ADDRESS (house number + street). A PIN with two or more address
# points (a multi-unit parcel) is AMBIGUOUS and gets no address.
SC_HORRY_ADDRESSES = register(ParcelSourceConfig(
    source_id="sc_horry_address_points", state="SC",
    agency="Horry County, SC (GIS open data)",
    dataset="OpenData AddressPoints FeatureServer layer 0",
    landing_url="https://gisportal.horrycounty.org/server/rest/services/OpenData/AddressPoints/FeatureServer",
    layer_url="https://gisportal.horrycounty.org/server/rest/services/OpenData/AddressPoints/FeatureServer/0",
    id_field="PIN", id_rule="numeric", id_query="number",
    field_map={"address": "ADDRESS"},
    licence="Licence field and copyright blank; no terms found. " + OWNER_2026_10_27,
    publication_status="APPROVED", centroid=False, columns_verified=True, batch_size=100,
    counties=("Horry",),
    notes="Fields read live 2026-10-27; sample of 300: PIN, ADDRESS, STREETNAME, StreetNum, CITY filled on 300, UNIT on 10.",
))

# Colorado - Douglas County open data (the same service and CC BY-SA 4.0
# licence as the county-held liens list co_douglas_county_held_liens):
# "Property Location Data" (layer 5, 169,711 records, "Full legal address
# description of parcels within Douglas County") and "Property Improvements
# Data" (layer 8, 151,462 records, "Property improvements data sourced from
# Assessor records"). ACCOUNT_NO (A9999999) is the account the liens list
# publishes as account_id. The situs address is published in parts (house
# number, direction, street, type, unit) and joined as published - no house
# number, no address. Improvements are per BUILDING: an account with two or
# more buildings is AMBIGUOUS and gets no year built.
DOUGLAS_CO_LICENCE = ("Douglas County, Colorado open data - CC BY-SA 4.0 (item licence: 'This data is licensed by Creative "
                      "Commons 4.0 ... even commercially'); attribution: Douglas County, Colorado.")
CO_DOUGLAS_LOCATIONS = register(ParcelSourceConfig(
    source_id="co_douglas_property_locations", state="CO",
    agency="Douglas County, Colorado (Assessor open data)",
    dataset="Property Location Data (OpenData FeatureServer layer 5)",
    landing_url="https://www.arcgis.com/home/item.html?id=b894617bf058491d9a3126204a0d435a",
    layer_url="https://services.arcgis.com/seTexOicoRXDvRsJ/arcgis/rest/services/OpenData/FeatureServer/5",
    id_field="ACCOUNT_NO", id_rule="alnum", field_map={"acreage": "TOTAL_NET_ACRES", "legal_desc": "LEGAL_DESCR"},
    composite_map={"address": (("ADDRESS_NUMBER", ""), ("PRE_DIRECTION_CODE", ""), ("STREET_NAME", ""),
                               ("STREET_TYPE_CODE", ""), ("UNIT_NO", "#"))},
    licence=DOUGLAS_CO_LICENCE,
    publication_status="APPROVED", centroid=False, columns_verified=True, batch_size=100,
    counties=("Douglas",),
    notes="Fields read live 2026-10-27; sample of 300: ACCOUNT_NO 300 (A9999999), ADDRESS_NUMBER 289, STREET_NAME 289, "
          "STREET_TYPE_CODE 285, UNIT_NO 66, LEGAL_DESCR 300, TOTAL_NET_ACRES 171.",
))
CO_DOUGLAS_IMPROVEMENTS = register(ParcelSourceConfig(
    source_id="co_douglas_property_improvements", state="CO",
    agency="Douglas County, Colorado (Assessor open data)",
    dataset="Property Improvements Data (OpenData FeatureServer layer 8)",
    landing_url="https://www.arcgis.com/home/item.html?id=59223a6a14b24022a3831e4ea9913c5e",
    layer_url="https://services.arcgis.com/seTexOicoRXDvRsJ/arcgis/rest/services/OpenData/FeatureServer/8",
    id_field="ACCOUNT_NO", id_rule="alnum", field_map={"year_built": "BUILT_YEAR"},
    licence=DOUGLAS_CO_LICENCE,
    publication_status="APPROVED", centroid=False, columns_verified=True, batch_size=100,
    counties=("Douglas",),
    notes="Fields read live 2026-10-27; sample of 300: BUILT_YEAR 300 (9999). The square-footage columns (IMPROVEMENT_SF, "
          "BUILT_AS_SF) carry no published definition and are not mapped.",
))


# ---------------------------------------------------------------------------
# Thin-fields sprint (2026-10-27; docs/enrich-thin-fields-2026-10-27.md).
# Same footing as the thin-states layers above: the county's / city's own
# publication, matched on the row's own identifier only, interim
# INTERNAL_RISK_ACCEPTANCE permission records (never permission).
# ---------------------------------------------------------------------------
OWNER_2026_10_27_FIELDS = ("Owner's direction 2026-10-27 ('fill the measured gaps') under the standing decisions of "
                           "2026-10-25 / 2026-10-26: a public-record layer collected to fill gaps on records the product "
                           "already holds; legal review to follow; nothing sold until then.")

# Oklahoma - City of Oklahoma City "Oklahoma Government Owned Properties"
# (City of OKC GIS on ArcGIS Online, item 45bc4f81e0de464e99ed1ab41a7b0467,
# "Parcels in the Tri-County area owned by the city, the county, and the
# state", 6,100 parcels, data last edited 2023-12-01). `Pin` is the county
# assessor's 13-digit PIN written without its dashes - the county-owned list's
# parcel (dddd-dd-ddd-dddd) under the 'digits' rule: 155 of 195 list parcels
# matched exactly one feature, 3 AMBIGUOUS (read live 2026-10-27). CLUCat is
# the city's land-use category for the parcel ('Undeveloped' on 163 of the 164
# matched features, 'Unspecified' on 1 - never stored). The city's address is
# the county's "0 UNKNOWN ..." situs on all but one matched parcel and is not
# mapped (the county layer already maps the situs); Gross_SqFt reads the
# placeholder 1000 on 74 of 164 vacant parcels and is not mapped; values are
# 0 (exempt). A 2023 snapshot: fill-blank only, the category dated by the
# layer's own edit date in `notes`.
OK_OKC_GOV_OWNED = register(ParcelSourceConfig(
    source_id="ok_okc_government_owned_parcels", state="OK",
    agency="City of Oklahoma City (GIS)",
    dataset="Oklahoma Government Owned Properties (Government_Owned_Properties FeatureServer layer 0)",
    landing_url="https://www.arcgis.com/home/item.html?id=45bc4f81e0de464e99ed1ab41a7b0467",
    layer_url="https://services5.arcgis.com/2mOVdIcRtNH2JsSF/arcgis/rest/services/Government_Owned_Properties/FeatureServer/0",
    id_field="Pin", id_rule="digits", id_query="normalized",
    field_map={"land_use": "CLUCat"},
    no_value={"land_use": ("Unspecified",)},
    provenance_attrs=("CLUCat", "Account_Type"),
    licence="Item licenseInfo and accessInformation blank; no terms found. " + OWNER_2026_10_27_FIELDS,
    publication_status="APPROVED", centroid=False, columns_verified=True, fill_blank_only=True, batch_size=50,
    counties=("Oklahoma",),
    notes="Fields read live 2026-10-27 (maxRecordCount 2,000; editingInfo dataLastEditDate 2023-12-01). Match of the 195 "
          "county-owned list parcels: 155 exactly one feature, 3 ambiguous, 37 absent.",
))

# South Carolina - Oconee County GIS "OconeeCounty_Parcel_Jan2026" (the
# county's parcel layer on ArcGIS Online, owner OCSCGIS, data edited
# 2026-01-14, maxRecordCount 2,000). TMS_NUMBER is written 999-99-99-999(9),
# exactly as the county's delinquent tax sale list publishes the parcel: all
# 560 list parcels matched one feature each (read live 2026-10-27).
# TMS_ACRES (the tax map's acreage; filled on 272 of the 560) -> acreage.
# GIS_ACRES (a GIS computation) and the text TMS_ACREAG are not mapped;
# PROP_CLASS reads 0 on every sampled feature and is not mapped. No address,
# owner or value attributes are published on the layer. Coordinates: the
# matched parcel polygon's own centroid.
SC_OCONEE_PARCELS = register(ParcelSourceConfig(
    source_id="sc_oconee_county_parcels", state="SC",
    agency="Oconee County, SC (GIS)",
    dataset="OconeeCounty_Parcel_Jan2026 FeatureServer layer 0",
    landing_url="https://services1.arcgis.com/UOvRn2Rvzysthh3i/arcgis/rest/services/OconeeCounty_Parcel_Jan2026/FeatureServer",
    layer_url="https://services1.arcgis.com/UOvRn2Rvzysthh3i/arcgis/rest/services/OconeeCounty_Parcel_Jan2026/FeatureServer/0",
    id_field="TMS_NUMBER", id_rule="exact",
    field_map={"acreage": "TMS_ACRES"},
    licence="Layer copyright and description blank; no licence or terms found. " + OWNER_2026_10_27_FIELDS,
    publication_status="APPROVED", centroid=True, columns_verified=True, batch_size=50,   # 100 ids: a ~2.4 KB GET answers 404
    counties=("Oconee",),
    notes="Fields read live 2026-10-27 (data edited 2026-01-14). All 560 Oconee tax sale parcels matched exactly one "
          "feature; TMS_ACRES filled on 272.",
))


# ---------------------------------------------------------------------------
# Coordinates for MI / PA / OK records left without a point (2026-10-28,
# docs/coordinates-mi-pa-ok-2026-10-28.md). Measured live, read-only.
#
# Michigan - Wayne County GIS (ArcGIS Online organization "Wayne County",
# urlKey "wayne", the county's own GIS program) "Parcels_AssessmentData"
# (layer ParcelsFINAL5, 812,735 parcel polygons, public, data edited
# 2026-10-26). `pnum` is the parcel number exactly as the Wayne County Land
# Bank list publishes it: 14 digits for the out-county municipalities
# (Romulus, Redford, Inkster, Taylor, ...) and the City of Detroit's own
# "99999999." form, trailing dot included. Read live 2026-10-28 for the 153
# land-bank rows without a point: 148 identifiers present, 146 exactly one
# polygon, 2 several different polygons (AMBIGUOUS - never written), 5 absent.
# pnum2 equals pnum on every hit; apn2 is blank. The City of Detroit layer
# (mi_detroit_assessor_parcels) is not a coordinate source (centroid=False) and
# covers only Detroit, which is why these rows never got a point.
#
# Scoped to the land bank's rows (row_source_ids): the Detroit Land Bank rows
# carry the land bank's own points and are never swept. Coordinates only -
# Address / Acerage / PropertyClass are published but the Detroit layer
# already fills acreage / class for Wayne, and this sprint adds no field.
MI_WAYNE_COUNTY_PARCELS = register(ParcelSourceConfig(
    source_id="mi_wayne_county_parcels", state="MI",
    agency="Wayne County, Michigan (County GIS)",
    dataset="Parcels_AssessmentData FeatureServer layer 0 (ParcelsFINAL5)",
    landing_url="https://services1.arcgis.com/b6rkZNtCd6Mx2gvB/ArcGIS/rest/services/Parcels_AssessmentData/FeatureServer",
    layer_url="https://services1.arcgis.com/b6rkZNtCd6Mx2gvB/ArcGIS/rest/services/Parcels_AssessmentData/FeatureServer/0",
    # 2026-11-30: the layer's Acerage is Shape__Area / 43,560 exactly (checked on
    # sampled parcels) - an area computed from the outline, not an assessed or
    # deeded acreage - so it is NOT mapped as published acreage; the factory's
    # own outline area (derived_lot_area, labelled as such) is used instead.
    id_field="pnum", id_rule="exact", field_map={},
    licence="Item licenseInfo, accessInformation and description blank; no licence or terms found. " + OWNER_2026_10_27_FIELDS,
    publication_status="APPROVED", centroid=True, columns_verified=True, batch_size=50, derived_lot_area=True,
    fill_blank_only=True,   # 2026-11-30: never replaces the City of Detroit layer's values
    counties=("Wayne",),
    row_source_ids=("mi_wayne_county_landbank",),
    notes="Fields read live 2026-10-28 (maxRecordCount 2,000; data edited 2026-10-26). The 153 Wayne County Land Bank "
          "rows without a point: 146 matched exactly one polygon on pnum, 2 ambiguous, 5 absent. Coordinates only.",
))


# ---------------------------------------------------------------------------
# Texas - TxGIO StratMap Land Parcels 2026 (TX enrichment, 2026-10-27).
#
# The Texas Geographic Information Office (Texas Water Development Board)
# publishes the appraisal districts' parcel data, "translated into this common
# schema" (BIS Consultants), as ONE zipped shapefile per county:
#   https://tnris-data-warehouse.s3.us-east-1.amazonaws.com/LCD/collection/
#     stratmap-2026-land-parcels/items/shp/stratmap-2026-land-parcels_<FIPS>_shp.zip
# (253 counties; listed 2026-10-27). The statewide map service lists Query as a
# capability but refuses every query ("Requested operation is not supported by
# this service", read 2026-10-27) - hence the county_file transport.
#
# FIELD DEFINITIONS - the TxGIO Land Parcel Schema (Appendix A,
# https://geographic.texas.gov/_uploads/TxGIO-land-parcel-schema.pdf, read
# 2026-10-27), under the shapefile's 10-character names:
#   PROP_ID / GEO_ID  "Source unique identifier that can be joined with other datasets"
#   STAT_LAND_        STAT_LAND_USE "Legal land use utilizing State of Texas land use codes" -> land_use (raw)
#   LEGAL_AREA        "Legal area per deed. The non-rounded value." -> acreage, ONLY when
#   LGL_AREA_U        LGL_AREA_UNIT "Legal area units per deed" reads ACRE / ACRES / AC
#   LAND_VALUE        "Current value of land"          -> land_value
#   IMP_VALUE         "Current value of improvements"  -> improvement_value
#   MKT_VALUE         "Current market value"           -> market
#   TAX_YEAR          "The year of this dataset"       -> value_year
#   YEAR_BUILT        "Year structure built"           -> year_built (a single year only;
#                     several years joined with commas is not one year and is not stored)
# NOT mapped: LOC_LAND_USE (local codes, no published legend), GIS_AREA (a GIS
# computation, not the deed area), owner / mailing columns, and SITUS_ADDR /
# LEGAL_DESC (the Texas listing syncs write address / legal_desc themselves -
# mapping them would make the two writers take turns). The schema has no
# building-area column.
#
# MATCH - each appraisal district fills a different identifier column, so the
# column AND rule are MEASURED per county (county_id below): for every county
# with TX rows, a sample of the rows' accounts (case_no, the CAD account the
# vendor listings publish) was matched against that county's 2026 file
# (2026-10-27, counts only). A county is listed only when at least half of its
# sampled accounts matched exactly one record; 'numeric' (digits, leading
# zeros dropped) is used only where the listing's sampled accounts share one
# shape (e.g. every one written 'R' + digits) and the CAD file stores digits.
# Excluded (no or too few matches): Matagorda (its 2026 file leaves PROP_ID
# empty and its GEO_ID is the district's map number, not the account the
# listings publish - 0/20 PBFCM accounts on 2026-10-28), Tarrant (its PROP_ID is TAD's lot/block
# key, not the 8-digit account), Hunt, Matagorda, Smith, Grayson, Hardin,
# Red River, Travis, Anderson, Erath, Franklin, Goliad, Panola.
#
# PERMISSION - interim internal risk acceptance (owner decision 2026-10-26,
# owner request 2026-10-27) in data/source_permissions.csv. TWDB's site
# "freely grants permission to copy and distribute its materials", but the
# parcel attributes are the appraisal districts' records, whose own reuse
# terms were not read. Fill-blank only; the dataset is never redistributed.
# ---------------------------------------------------------------------------
TX_STRATMAP_COUNTY_ID = {
    "Dallas": (("PROP_ID",), "alnum"),  # 12/12 sampled; 697171 parcels
    "Harris": (("PROP_ID",), "alnum"),  # 5/10 sampled; 542330 parcels
    "Jefferson": (("GEO_ID",), "alnum"),  # 8/8 sampled; 122325 parcels
    "Orange": (("GEO_ID",), "alnum"),  # 7/8 sampled; 50691 parcels
    "Galveston": (("GEO_ID",), "alnum"),  # 7/8 sampled; 190730 parcels
    "Navarro": (("GEO_ID",), "alnum"),  # 8/10 sampled; 46146 parcels
    "Jasper": (("GEO_ID",), "numeric"),  # 8/8 sampled; 34290 parcels
    "Liberty": (("GEO_ID",), "alnum"),  # 4/8 sampled; 164598 parcels
    "San Patricio": (("PROP_ID",), "alnum"),  # 5/8 sampled; 51392 parcels
    "Cameron": (("GEO_ID",), "alnum"),  # 8/8 sampled; 185061 parcels
    "Hidalgo": (("GEO_ID",), "alnum"),  # 8/8 sampled; 334039 parcels
    "Leon": (("GEO_ID",), "numeric"),  # 8/8 sampled; 28254 parcels
    "Bexar": (("GEO_ID",), "alnum"),  # 8/8 sampled; 721499 parcels
    "Nueces": (("GEO_ID",), "alnum"),  # 7/8 sampled; 158832 parcels
    "Atascosa": (("PROP_ID",), "alnum"),  # 7/8 sampled; 37147 parcels
    "Victoria": (("GEO_ID",), "alnum"),  # 8/8 sampled; 43838 parcels
    "Ector": (("PROP_ID",), "alnum"),  # 8/8 sampled; 88980 parcels
    "El Paso": (("GEO_ID",), "alnum"),  # 8/8 sampled; 401228 parcels
    "Montgomery": (("GEO_ID",), "numeric"),  # 7/8 sampled; 320910 parcels
    "McLennan": (("GEO_ID",), "alnum"),  # 8/8 sampled; 116150 parcels
    "Tyler": (("PROP_ID",), "numeric"),  # 4/8 sampled; 32913 parcels
    "Live Oak": (("PROP_ID",), "alnum"),  # 8/8 sampled; 17256 parcels
    "Starr": (("PROP_ID",), "numeric"),  # 8/8 sampled; 40525 parcels
    "Angelina": (("PROP_ID",), "alnum"),  # 7/8 sampled; 60763 parcels
    "Gregg": (("PROP_ID",), "alnum"),  # 5/8 sampled; 78015 parcels
    # Val Verde: LGBS writes the 12-digit GEO_ID, MVBA the 5-digit PROP_ID
    # (2026-10-28: 20/20 MVBA accounts matched PROP_ID). The two columns'
    # normalized values never coincide in the 2026 file (0 of 31,172), so
    # one key cannot reach two different records through them.
    "Val Verde": (("GEO_ID", "PROP_ID"), "alnum"),  # 7/8 LGBS + 20/20 MVBA sampled; 31660 parcels
    "Lamar": (("PROP_ID",), "alnum"),  # 8/8 sampled; 36525 parcels
    "Marion": (("PROP_ID",), "numeric"),  # 8/8 sampled; 19757 parcels
    "Cass": (("GEO_ID",), "alnum"),  # 8/8 sampled; 35172 parcels
    "Fort Bend": (("GEO_ID",), "alnum"),  # 8/8 sampled; 375108 parcels
    "Jim Wells": (("GEO_ID",), "alnum"),  # 8/8 sampled; 27945 parcels
    "Frio": (("PROP_ID",), "alnum"),  # 8/8 sampled; 13311 parcels
    "Wood": (("PROP_ID",), "numeric"),  # 7/8 sampled; 45058 parcels
    "Duval": (("GEO_ID",), "alnum"),  # 4/8 sampled; 15319 parcels
    "Jackson": (("GEO_ID",), "alnum"),  # 7/8 sampled; 18437 parcels
    "Maverick": (("PROP_ID",), "alnum"),  # 7/8 sampled; 26212 parcels
    "Polk": (("GEO_ID",), "alnum"),  # 8/8 sampled; 59975 parcels
    "Parker": (("PROP_ID",), "numeric"),  # 8/8 sampled; 102062 parcels
    "Upshur": (("PROP_ID",), "alnum"),  # 8/8 sampled; 30544 parcels
    "Zavala": (("GEO_ID",), "alnum"),  # 8/8 sampled; 9716 parcels
    "Hays": (("GEO_ID",), "alnum"),  # 4/8 sampled; 121110 parcels
    "Shelby": (("PROP_ID",), "numeric"),  # 8/8 sampled; 21455 parcels
    "Henderson": (("PROP_ID",), "alnum"),  # 7/8 sampled; 106332 parcels
    "Kaufman": (("PROP_ID",), "alnum"),  # 7/8 sampled; 99589 parcels
    "Llano": (("PROP_ID",), "numeric"),  # 6/8 sampled; 38954 parcels
    "Falls": (("GEO_ID",), "alnum"),  # 7/8 sampled; 18835 parcels
    "Gonzales": (("GEO_ID",), "alnum"),  # 8/8 sampled; 20854 parcels
    "Madison": (("PROP_ID",), "alnum"),  # 8/8 sampled; 10394 parcels
    "Zapata": (("GEO_ID",), "alnum"),  # 8/8 sampled; 12664 parcels
    "Cherokee": (("PROP_ID",), "numeric"),  # 8/8 sampled; 47020 parcels
    "Jim Hogg": (("GEO_ID",), "alnum"),  # 8/8 sampled; 4446 parcels
    "La Salle": (("GEO_ID",), "alnum"),  # 6/8 sampled; 9894 parcels
    "Van Zandt": (("GEO_ID",), "alnum"),  # 8/8 sampled; 43840 parcels
    "Bosque": (("PROP_ID",), "numeric"),  # 7/7 sampled; 20055 parcels
    "Caldwell": (("PROP_ID",), "alnum"),  # 7/7 sampled; 28036 parcels
    "Delta": (("GEO_ID",), "alnum"),  # 7/7 sampled; 6471 parcels
    "Ellis": (("PROP_ID",), "alnum"),  # 7/7 sampled; 101497 parcels
    "Kleberg": (("PROP_ID",), "alnum"),  # 7/7 sampled; 14909 parcels
    "Montague": (("GEO_ID",), "alnum"),  # 6/7 sampled; 26548 parcels
    "Aransas": (("PROP_ID",), "alnum"),  # 6/6 sampled; 27005 parcels
    "Brooks": (("GEO_ID",), "alnum"),  # 6/6 sampled; 6029 parcels
    "Morris": (("GEO_ID",), "alnum"),  # 5/6 sampled; 11972 parcels
    "Tom Green": (("GEO_ID",), "alnum"),  # 6/6 sampled; 59030 parcels
    "Wise": (("GEO_ID",), "alnum"),  # 5/6 sampled; 53011 parcels
    "Concho": (("GEO_ID",), "alnum"),  # 5/5 sampled; 8035 parcels
    "Kerr": (("GEO_ID",), "alnum"),  # 4/5 sampled; 36659 parcels
    "Robertson": (("GEO_ID",), "alnum"),  # 5/5 sampled; 17237 parcels
    "Bee": (("PROP_ID",), "alnum"),  # 2/4 sampled; 23063 parcels
    "Fannin": (("GEO_ID",), "alnum"),  # 4/4 sampled; 29359 parcels
    "Limestone": (("PROP_ID",), "numeric"),  # 4/4 sampled; 22175 parcels
    "Titus": (("GEO_ID",), "alnum"),  # 4/4 sampled; 20955 parcels
    "Wilson": (("GEO_ID",), "alnum"),  # 4/4 sampled; 29144 parcels
    "Hamilton": (("PROP_ID",), "numeric"),  # 3/3 sampled; 14001 parcels
    "Houston": (("PROP_ID",), "numeric"),  # 3/3 sampled; 26621 parcels
    # Reeves: LGBS writes GEO_ID, PBFCM PROP_ID (8/9 matched 2026-10-28);
    # the columns' normalized values never coincide (0 of 14,502).
    "Reeves": (("GEO_ID", "PROP_ID"), "alnum"),  # 2/2 LGBS + 8/9 PBFCM sampled; 23494 parcels
    "Sabine": (("PROP_ID",), "numeric"),  # 2/2 sampled; 23731 parcels
    "Camp": (("PROP_ID",), "alnum"),  # 1/1 sampled; 11708 parcels
    "Collin": (("GEO_ID",), "alnum"),  # 1/1 sampled; 387736 parcels
    "Hopkins": (("GEO_ID",), "alnum"),  # 1/1 sampled; 25436 parcels
    "Kinney": (("PROP_ID",), "alnum"),  # 1/1 sampled; 11071 parcels
    "Pecos": (("GEO_ID",), "alnum"),  # 1/1 sampled; 17908 parcels
    "Rockwall": (("GEO_ID",), "alnum"),  # 1/1 sampled; 55134 parcels
    "Rusk": (("GEO_ID",), "alnum"),  # 1/1 sampled; 40321 parcels
    # ------------------------------------------------------------------
    # Added 2026-10-28 for the PBFCM / MVBA / GovEase listings and the county
    # lists that arrived after the first measurement (the same rule: at least
    # half of the sampled accounts of the rows WITHOUT coordinates matched
    # exactly one record; counts only, every sample from production rows).
    # A matched record's legal description was compared by hand with the
    # row's own legal description for Bastrop, Brewster, Brown, Dimmit, San
    # Jacinto, Trinity, Val Verde and Waller: every compared pair named the
    # same lot / tract. 'r_account' where the listing writes the district's
    # real-property 'R' prefix (Waller's 'N' rows are mineral leases and
    # never match).
    "Trinity": (("PROP_ID",), "alnum"),  # 20/20 sampled (Trinity CAD resale list PID); 26028 parcels
    "San Jacinto": (("PROP_ID",), "r_account"),  # 20/20 sampled; 36555 parcels
    "Bell": (("PROP_ID",), "alnum"),  # 20/20 sampled; 169443 parcels
    "Dimmit": (("PROP_ID",), "alnum"),  # 16/20 sampled; 15649 parcels
    "Hill": (("PROP_ID",), "alnum"),  # 20/20 sampled; 39427 parcels
    "Bastrop": (("PROP_ID",), "alnum"),  # 18/20 sampled (2 manufactured homes only); 65281 parcels
    "Waller": (("PROP_ID",), "r_account"),  # 12/20 sampled (6 'N' mineral leases); 52777 parcels
    "Uvalde": (("PROP_ID",), "alnum"),  # 20/20 sampled; 21771 parcels
    "Brown": (("PROP_ID",), "alnum"),  # 20/20 sampled; 31369 parcels
    "Brewster": (("PROP_ID",), "r_account"),  # 20/20 sampled; 20584 parcels
    "Chambers": (("PROP_ID",), "alnum"),  # 8/12 sampled; 38217 parcels
    "Walker": (("PROP_ID",), "alnum"),  # 11/12 sampled; 36857 parcels
    "Palo Pinto": (("GEO_ID",), "alnum"),  # 9/10 sampled; 39019 parcels
    "Panola": (("PROP_ID",), "alnum"),  # 7/9 sampled; 18848 parcels
    "Knox": (("PROP_ID",), "r_account"),  # 7/7 sampled; 6408 parcels
    "Newton": (("PROP_ID",), "alnum"),  # 4/5 sampled; 23363 parcels
    "Wichita": (("PROP_ID",), "alnum"),  # 4/4 sampled; 58667 parcels
    "Randall": (("PROP_ID",), "alnum"),  # 3/3 sampled (Randall trustee list); 65530 parcels
    "Nacogdoches": (("PROP_ID",), "alnum"),  # 2/2 sampled; 48002 parcels
    "Milam": (("PROP_ID",), "alnum"),  # 1/1 sampled; 20804 parcels
    "Washington": (("PROP_ID",), "alnum"),  # 1/1 sampled; 23675 parcels
    "Throckmorton": (("PROP_ID",), "alnum"),  # 1/1 sampled; 5250 parcels
    "Runnels": (("PROP_ID",), "r_account"),  # 1/1 sampled (the file writes 'R' + zero-padded digits); 13506 parcels
}


def _tx_fips() -> dict:
    """County -> FIPS from the app's own county table (public/county-centroids.json)."""
    import json  # noqa: PLC0415
    from pathlib import Path  # noqa: PLC0415
    data = json.loads((Path(__file__).resolve().parents[2] / "public" / "county-centroids.json").read_text(encoding="utf-8"))
    return {c: v["fips"] for c, v in data["TX"].items() if c in TX_STRATMAP_COUNTY_ID}


# The Texas vendor listings whose case_no is the appraisal-district account
# (harvesters/ledgers/records.py CAUSE_IN_PARCEL_SOURCES).
TX_ACCOUNT_IN_CASE_NO_SOURCES = ("tx_lgbs", "tx_realauction", "tx_pbfcm", "tx_mvba", "tx_govease")
# The county-published lists whose case_no is ALSO the appraisal-district
# account (scripts/harvest_tx_county_sales.py to_properties_row: "case_no =
# the CAD account"; the cause number rides in otc_provenance). Measured
# 2026-10-28: Trinity's resale PID 20/20 = PROP_ID, Bexar 12/12, Jefferson
# 6/6 and Orange 4/4 = the configured GEO_ID, Randall 3/3 = PROP_ID; Harris'
# list is the HCAD account (the HCAD layer's own identifier).
# Montgomery's and Hood's lists are left out until a sample of theirs is
# measured (neither held a row without coordinates on 2026-10-28).
# 2026-12-30: Montgomery's tax-trust list measured - its 13-digit account is the GEO_ID
# digits the LGBS rows write dotted (16 accounts shared with other sources' rows, 7 of
# them already outlined through StratMap).
TX_COUNTY_LIST_ACCOUNT_SOURCES = ("tx_hctax", "tx_bexar_resale", "tx_jefferson_sheriff_sale", "tx_orange_trust_property",
                                  "tx_trinity_cad_resale", "tx_randall_trustee_property", "tx_montgomery_tax_trust")
TX_CAD_ACCOUNT_ROW_SOURCES = TX_ACCOUNT_IN_CASE_NO_SOURCES + TX_COUNTY_LIST_ACCOUNT_SOURCES

TX_STRATMAP = register(ParcelSourceConfig(
    source_id="tx_txgio_stratmap_parcels", state="TX",
    agency="Texas Geographic Information Office (TxGIO, Texas Water Development Board) - county appraisal district data",
    dataset="StratMap Land Parcels 2026 (TxGIO DataHub, one shapefile per county)",
    landing_url="https://geographic.texas.gov/stratmap/land-parcels.html",
    layer_url="https://tnris-data-warehouse.s3.us-east-1.amazonaws.com/LCD/collection/stratmap-2026-land-parcels/",
    file_url_template=("https://tnris-data-warehouse.s3.us-east-1.amazonaws.com/LCD/collection/stratmap-2026-land-parcels/"
                       "items/shp/stratmap-2026-land-parcels_{fips}_shp.zip"),
    transport="county_file", id_field="PROP_ID", id_rule="alnum", row_id_column="case_no",
    county_id=TX_STRATMAP_COUNTY_ID, county_fips=_tx_fips(), counties=tuple(sorted(TX_STRATMAP_COUNTY_ID)),
    field_map={"land_use": "STAT_LAND_", "year_built": "YEAR_BUILT", "land_value": "LAND_VALUE",
               "improvement_value": "IMP_VALUE", "market": "MKT_VALUE"},
    conditional_map={"acreage": ("LEGAL_AREA", "LGL_AREA_U", ("ACRE", "ACRES", "AC"))},
    value_year_field="TAX_YEAR", provenance_attrs=("SOURCE", "DATE_ACQ", "LGL_AREA_U"),
    derived_lot_area=True,
    licence=("TxGIO StratMap Land Parcels: county appraisal district data compiled for TxGIO; TWDB Copyright Policy 'freely "
             "grants permission to copy and distribute its materials' (read 2026-10-27); the appraisal districts' own reuse "
             "terms were not read - interim internal risk acceptance (data/source_permissions.csv)."),
    publication_status="APPROVED", centroid=True, columns_verified=True, fill_blank_only=True,
    row_source_ids=TX_CAD_ACCOUNT_ROW_SOURCES,
    notes=("TX enrichment 2026-10-27: schema definitions read from the TxGIO Land Parcel Schema PDF; per-county identifier "
           "column and rule measured against a sample of the rows' accounts for every county with TX rows (counts only); "
           "the shapefiles' .prj is geographic WGS 84, so the centroid is the matched parcel polygon's own. 2026-10-28: 23 "
           "counties added for the PBFCM / MVBA / GovEase listings and the county lists (Trinity, Randall), and the "
           "county lists whose case_no is the CAD account joined the matched sources. " + '2026-11-30 (owner: "lets find the sizes there has to be property records and gis maps"): when the layer publishes no size for the matched parcel, lot_sqft is the area of the parcel\'s own polygon, labelled derived (a GIS area, not the deed or assessed size).'),
))


# ---------------------------------------------------------------------------
# Texas - Harris Central Appraisal District parcel layer (www.gis.hctx.net
# HCAD/Parcels MapServer layer 0, copyright "Harris County Appraisal
# District"). Read live 2026-10-27: Query capability, 1,000 records a request;
# HCAD_NUM is the 13-digit HCAD account - 7 of 10 sampled Harris accounts
# matched exactly (StratMap's Harris file: 5 of 10, and it carries no values
# or land use for Harris). The layer publishes NO field definitions (its
# description reads "Parcel polygon is the delineation of the property
# boundary"), so only self-describing columns whose sampled values have the
# expected shape are mapped: state_class (the Comptroller's state property
# category, e.g. 'A1'), land_value, impr_value, total_market_val, acreage_1
# (numeric acres) and tax_year. Not mapped: the free-text 'Acreage', owner /
# mailing columns, legal-description lines. Fill-blank only (StratMap fills
# year_built for Harris; this layer has none). Interim permission records.
# ---------------------------------------------------------------------------
TX_HCAD = register(ParcelSourceConfig(
    source_id="tx_hcad_parcels", state="TX",
    agency="Harris Central Appraisal District (Harris County GIS)",
    dataset="HCAD Parcels (gis.hctx.net HCAD/Parcels MapServer layer 0)",
    landing_url="https://www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer",
    layer_url="https://www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer/0",
    id_field="HCAD_NUM", id_rule="alnum", id_query="normalized", row_id_column="case_no",
    field_map={"land_use": "state_class", "land_value": "land_value", "improvement_value": "impr_value",
               "market": "total_market_val", "acreage": "acreage_1"},
    value_year_field="tax_year",
    licence=("Harris Central Appraisal District parcel layer (copyright 'Harris County Appraisal District'); no licence or "
             "terms stated on the layer - interim internal risk acceptance (data/source_permissions.csv)."),
    publication_status="APPROVED", counties=("Harris",), centroid=True, columns_verified=True, fill_blank_only=True,
    row_source_ids=TX_CAD_ACCOUNT_ROW_SOURCES, batch_size=50, derived_lot_area=True,
    notes="TX enrichment 2026-10-27: fields read live; 7 of 10 sampled Harris accounts matched HCAD_NUM exactly.",
))


# ---------------------------------------------------------------------------
# Texas lot sizes (owner, 2026-11-30: "lets find the sizes there has to be
# property records and gis maps"). Seven counties with vendor / county-list
# rows that StratMap does not cover, each with a public appraisal-district
# (or city / utility) parcel layer read live 2026-11-30 (no token; polygons;
# maxRecordCount 2,000). Every sampled account matched exactly on the stated
# attribute. Sizes are the layers' own acreage columns (acres) - except Smith,
# whose only size is "Acres (Approximate)" computed by the GIS office, so it
# gets the factory's own outline area (labelled derived) instead. Owner /
# mailing columns are never mapped. No licence text on any layer except
# Tarrant ("Public - Read only"): interim internal risk acceptance, recorded
# in data/source_permissions.csv. Scoped to the rows whose case_no is the
# appraisal-district account (TX_CAD_ACCOUNT_ROW_SOURCES); fill-blank only.
# ---------------------------------------------------------------------------
OWNER_2026_11_30_SIZES = ("Owner instruction 2026-11-30 ('lets find the sizes'): a public appraisal-district parcel layer "
                          "used to fill lot size on records the product already holds; interim internal risk acceptance, "
                          "legal review pending.")


def _tx_cad_layer(source_id, county, agency, dataset, layer_url, id_field, id_rule, id_query, field_map, licence, notes,
                  derived=False):
    return register(ParcelSourceConfig(
        source_id=source_id, state="TX", agency=agency, dataset=dataset,
        landing_url=layer_url.rsplit("/", 1)[0], layer_url=layer_url,
        id_field=id_field, id_rule=id_rule, id_query=id_query, row_id_column="case_no",
        field_map=field_map, licence=licence + " " + OWNER_2026_11_30_SIZES,
        publication_status="APPROVED", counties=(county,), centroid=True, columns_verified=True, fill_blank_only=True,
        derived_lot_area=derived, row_source_ids=TX_CAD_ACCOUNT_ROW_SOURCES, batch_size=50, notes=notes))


TX_TARRANT_PARCELS = _tx_cad_layer(
    "tx_tarrant_parcels", "Tarrant", "Tarrant Appraisal District parcels (published by the City of Fort Worth)",
    "Parcels_Public_Vview FeatureServer layer 0 (ArcGIS item c1c7c1d338514fc4b9e1d24b6e28808b)",
    "https://services5.arcgis.com/3ddLCBXe1bRt7mzj/arcgis/rest/services/Parcels_Public_Vview/FeatureServer/0",
    "ACCOUNT", "exact", "string", {"acreage": "LAND_ACRE"},
    "Item licence 'Public - Read only'; copyright 'IT Solutions, Denton, Johnson, Parker, Wise, and Tarrant Appraisal Districts'.",
    "Read 2026-11-30: ACCOUNT equals the LGBS account exactly, leading zeros kept (4 of 4 sampled); LAND_ACRE in acres "
    "(0.71, 0.6899, 0.0929, 0.1599); LAND_SQFT and CalcAcres blank on all four; tax year 2026.")
TX_HUNT_CAD = _tx_cad_layer(
    "tx_hunt_cad_parcels", "Hunt", "Hunt Central Appraisal District (GIS hosted by BIS Consultants)", "HuntCADWebService - Parcels",
    "https://services3.arcgis.com/GIIiqmeq0npieHV9/arcgis/rest/services/HuntCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number", {"acreage": "legal_acreage"}, "No licence text on the layer.",
    "Read 2026-11-30: prop_id (integer) equals the account (3 of 3 sampled); legal_acreage in acres (2.25, 0.2894, 8.06).")
TX_HARRISON_CAD = _tx_cad_layer(
    "tx_harrison_cad_parcels", "Harrison", "Harrison Central Appraisal District (GIS hosted by BIS Consultants)",
    "HarrisonCADWebService - Parcels",
    "https://services5.arcgis.com/9EzFuq4pvjRgSIO3/arcgis/rest/services/HarrisonCADWebService/FeatureServer/0",
    "prop_id", "r_account", "number", {"acreage": "legal_acreage"}, "No licence text on the layer.",
    "Read 2026-11-30: prop_id equals the account's digits after its 'R' real-property prefix, leading zeros dropped (2 of 2 "
    "sampled); legal_acreage in acres (0.25, 2.91).")
TX_GRIMES_CAD = _tx_cad_layer(
    "tx_grimes_cad_parcels", "Grimes", "Grimes Central Appraisal District (GIS hosted by BIS Consultants)",
    "GrimesCADWebService - Parcels",
    "https://services8.arcgis.com/fpr21jaV02YtR7tv/arcgis/rest/services/GrimesCADWebService/FeatureServer/0",
    "prop_id", "r_account", "number", {"acreage": "legal_acreage"}, "No licence text on the layer.",
    "Read 2026-11-30: prop_id equals the account's digits after 'R' (2 of 2 sampled); legal_acreage in acres (0.93, 5).")
TX_BANDERA_CAD = _tx_cad_layer(
    "tx_bandera_cad_parcels", "Bandera", "Bandera Central Appraisal District (GIS hosted by BIS Consultants)",
    "BanderaCADWebService - Parcels",
    "https://services7.arcgis.com/ZbeB5GO8asJXJb2R/arcgis/rest/services/BanderaCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number", {"acreage": "legal_acreage"}, "No licence text on the layer.",
    "Read 2026-11-30: prop_id equals the account (2 of 2 sampled); legal_acreage in acres (0.127, 0.115).")
TX_SMITH_PARCELS = _tx_cad_layer(
    "tx_smith_parcels", "Smith", "Smith County 9-1-1 District parcels (SCAD tax accounts)", "Parcels FeatureServer layer 0",
    "https://services5.arcgis.com/KgTmADyzXWOLUPKd/arcgis/rest/services/Parcels/FeatureServer/0",
    "ACCOUNT", "digits", "string", {},
    "Licence 'No use limitations defined at this time'; the description says boundaries are approximate and not for legal "
    "or survey use.",
    "Read 2026-11-30: ACCOUNT ('SCAD Tax Account') equals the 18-digit account (2 of 2 sampled). Its only size is CALC_ACRE "
    "('Acres (Approximate)', computed by the GIS office) - not mapped as published acreage; the outline area, labelled "
    "derived, is used instead.", derived=True)
TX_BOWIE_PARCELS = _tx_cad_layer(
    "tx_bowie_parcels", "Bowie", "Bowie Central Appraisal District parcels (published through Texarkana Water Utilities)",
    "Parcel_Publishing_Public FeatureServer layer 3 (Tax Parcels)",
    "https://utility.arcgis.com/usrsvcs/servers/272b76538ed545d7b63f9b447f0a626c/rest/services/Parcel_Publishing_Public/FeatureServer/3",
    "PARCELID", "exact", "string", {"acreage": "ACRES"}, "No licence text on the layer.",
    "Read 2026-11-30: PARCELID equals the account exactly (2 of 2 sampled); ACRES in acres (1.45, 0.15); CalculatedArea "
    "(polygon-derived) not mapped.")
TX_COUNTY_SIZE_SOURCE_IDS = ("tx_tarrant_parcels", "tx_hunt_cad_parcels", "tx_harrison_cad_parcels", "tx_grimes_cad_parcels",
                             "tx_bandera_cad_parcels", "tx_smith_parcels", "tx_bowie_parcels")


# ---------------------------------------------------------------------------
# Florida bedrooms / bathrooms (owner, 2026-11-30: "It should be for all that
# show a house"; migration 047). Six county property-appraiser parcel layers
# that publish bedroom and bathroom counts, read live 2026-11-30 (no token).
# Each was matched with sampled parcels of our own records: Hillsborough 3 of
# 3 (FOLIO = parcel), Lee 3 of 3 (STRAP = parcel without separators),
# Miami-Dade 2 of 2 (FOLIO = parcel digits), Volusia 2 of 2 (PID = parcel),
# Orange 2 of 2 (PARCEL = the FDOR alternate key - our listing parcel is the
# section-first form), Broward 1 of 3 (folios with letters are not on the
# layer and stay unmatched). Only bedrooms / bathrooms are written; a count
# outside 1..20 (a whole building) is never written. No layer grants reuse in
# writing (warranty disclaimers or no text): interim internal risk acceptance.
# ---------------------------------------------------------------------------
OWNER_2026_11_30_BEDBATH = ("Owner instruction 2026-11-30 ('It should be for all that show a house'): a county "
                            "property-appraiser layer used to fill bedrooms / bathrooms on records the product already "
                            "holds; interim internal risk acceptance, legal review pending.")


def _fl_bedbath(source_id, county, agency, dataset, layer_url, id_field, id_rule, id_query, beds, baths, licence, notes,
                row_id_column="parcel", half=None):
    return register(ParcelSourceConfig(
        source_id=source_id, state="FL", agency=agency, dataset=dataset,
        landing_url=layer_url.rsplit("/", 1)[0], layer_url=layer_url,
        id_field=id_field, id_rule=id_rule, id_query=id_query, row_id_column=row_id_column,
        field_map={"bedrooms": beds, "bathrooms": baths}, bath_half_field=half,
        licence=licence + " " + OWNER_2026_11_30_BEDBATH,
        publication_status="APPROVED", counties=(county,), centroid=False, columns_verified=True, fill_blank_only=True,
        batch_size=50, notes=notes))


FL_HILLSBOROUGH_BEDBATH = _fl_bedbath(
    "fl_hillsborough_pa_parcels", "Hillsborough", "Hillsborough County Property Appraiser", "HCPA_Parcels_All FeatureServer layer 0",
    "https://services.arcgis.com/apTfC6SUmnNfnxuF/arcgis/rest/services/HCPA_Parcels_All/FeatureServer/0",
    "FOLIO", "exact", "string", "tBEDS", "tBATHS", "No licence text on the layer.",
    "Read 2026-11-30: FOLIO (10 digits) equals our parcel (3 of 3 sampled); tBEDS / tBATHS (2/2, 2/1, 3/2).")
FL_LEE_BEDBATH = _fl_bedbath(
    "fl_lee_parcels", "Lee", "Lee County Property Appraiser data (Lee County GIS)", "Lee_County_Parcels FeatureServer layer 0",
    "https://services2.arcgis.com/LvWGAAhHwbCJ2GMP/arcgis/rest/services/Lee_County_Parcels/FeatureServer/0",
    "STRAP", "alnum", "normalized", "BEDROOMS", "BATHROOMS",
    "'provided these GIS data sets as a public information resource ... makes no warranty'.",
    "Read 2026-11-30: STRAP equals our parcel without its dashes and dots (3 of 3 sampled); BEDROOMS / BATHROOMS.")
FL_MIAMI_DADE_BEDBATH = _fl_bedbath(
    "fl_miami_dade_pa_parcels", "Miami-Dade", "Miami-Dade County Property Appraiser", "PaParcelView FeatureServer layer 0",
    "https://services.arcgis.com/8Pc9XBTAsYuxx9Ny/arcgis/rest/services/PaParcelView_gdb/FeatureServer/0",
    "FOLIO", "digits", "normalized", "BEDROOM_COUNT", "BATHROOM_COUNT",
    "Provided 'as is' ... 'not suitable for site-specific decision making'.",
    "Read 2026-11-30: FOLIO (13 digits) equals our parcel's digits (2 of 2 sampled); BEDROOM_COUNT, BATHROOM_COUNT plus "
    "HALF_BATHROOM_COUNT as 0.5 each. A multifamily folio carries hundreds of bedrooms - outside 1..20, never written.",
    half="HALF_BATHROOM_COUNT")
FL_VOLUSIA_BEDBATH = _fl_bedbath(
    "fl_volusia_parcels", "Volusia", "Volusia County (Property Appraiser data, county open data)",
    "Open_Data_3 FeatureServer layer 34 (Parcel Ownership)",
    "https://maps5.vcgov.org/arcgis/rest/services/Open_Data/Open_Data_3/FeatureServer/34",
    "PID", "exact", "string", "RES_BEDROOM", "RES_BATHROOM", "No licence text on the layer.",
    "Read 2026-11-30: PID equals our parcel (2 of 2 sampled); RES_BEDROOM / RES_BATHROOM.")
FL_ORANGE_BEDBATH = _fl_bedbath(
    "fl_orange_pa_parcels", "Orange", "Orange County Property Appraiser", "DYNAMIC/Dynamic_Parcels MapServer layer 0",
    "https://vgispublic.ocpafl.org/server/rest/services/DYNAMIC/Dynamic_Parcels/MapServer/0",
    "PARCEL", "exact", "string", "BEDS", "BATH", "No licence text on the layer.",
    "Read 2026-11-30: PARCEL (15 digits) equals the record's FDOR alternate key (2 of 2 sampled; our listing parcel is the "
    "section-first form and never matches); BEDS / BATH (BATH already counts halves, e.g. 2.5). 1,000 records a request.",
    row_id_column="fdor_alt_key")
FL_BROWARD_BEDBATH = _fl_bedbath(
    "fl_broward_parcels", "Broward", "Broward County (BCPA tax roll on the county GIS)", "PARCEL_POLY_BCPA_TAXROLL FeatureServer layer 0",
    "https://services.arcgis.com/JMAJrTsHNLrSsWf5/arcgis/rest/services/PARCEL_POLY_BCPA_TAXROLL/FeatureServer/0",
    "FOLIO", "alnum", "normalized", "BEDS", "BATHS", "No licence text on the layer.",
    "Read 2026-11-30: FOLIO equals our parcel without dashes on numeric folios (1 of 3 sampled; folios with letters are "
    "not on the layer and stay unmatched); BEDS / BATHS.")
FL_BEDBATH_SOURCE_IDS = ("fl_hillsborough_pa_parcels", "fl_lee_parcels", "fl_miami_dade_pa_parcels", "fl_volusia_parcels",
                         "fl_orange_pa_parcels", "fl_broward_parcels")


# ---------------------------------------------------------------------------
# Outlines in all states (owner, 2026-12-09, verbatim: "Outlines in all
# states", after "Yes outlines on all properties"). Official county / city /
# appraisal-district parcel POLYGON layers registered ONLY so that
# harvesters/boundary/sources.py can read their outlines with an exact
# identifier join. They map no column (empty field map, no centroid, no
# derived area): the attribute enrichment finds nothing to fill from them and
# never requests them, and they hold no '*' permission record - only the
# fetch / store / display records for dataset parcel_boundary_geometry
# (data/source_permissions.csv). Each layer's geometry type, fields and
# identifier were read live on 2026-12-09 and matched against a sample of our
# own active records (counts in each config's notes; no identifier is
# written down here). A key that hits several features is AMBIGUOUS and is
# never attached (harvesters/boundary/plan.py).
# ---------------------------------------------------------------------------
OWNER_2026_12_09_OUTLINES = ("Owner instruction 2026-12-09 ('Outlines in all states'): an official parcel layer read for "
                             "parcel outlines only (exact identifier match); interim internal risk acceptance, legal "
                             "review pending.")


def _outline_layer(source_id, state, county, agency, dataset, layer_url, id_field, id_rule, id_query, licence, notes,
                   row_id_column="parcel", row_source_ids=(), query_spelling=None, row_id_rule=None):
    return register(ParcelSourceConfig(
        source_id=source_id, state=state, agency=agency, dataset=dataset,
        landing_url=layer_url.rsplit("/", 1)[0], layer_url=layer_url,
        id_field=id_field, id_rule=id_rule, id_query=id_query, row_id_column=row_id_column,
        field_map={}, licence=licence + " " + OWNER_2026_12_09_OUTLINES,
        publication_status="APPROVED", counties=(county,), centroid=False, columns_verified=True, fill_blank_only=True,
        row_source_ids=row_source_ids, batch_size=50, notes=notes, query_spelling=query_spelling,
        row_id_rule=row_id_rule))


def _tx_outline_layer(source_id, county, agency, dataset, layer_url, id_field, id_rule, id_query, notes,
                      licence="No licence text on the layer.", query_spelling=None):
    return _outline_layer(source_id, "TX", county, agency, dataset, layer_url, id_field, id_rule, id_query, licence, notes,
                          row_id_column="case_no", row_source_ids=TX_CAD_ACCOUNT_ROW_SOURCES,
                          query_spelling=query_spelling)


PA_ALLEGHENY_PARCELS = _outline_layer(
    "pa_allegheny_county_parcels", "PA", "Allegheny", "Allegheny County, PA (County GIS open data)",
    "OPENDATA/Parcels MapServer layer 0 (Parcel)",
    "https://gisdata.alleghenycounty.us/arcgis/rest/services/OPENDATA/Parcels/MapServer/0",
    "PIN", "exact", "string", "No licence text on the layer.",
    "Read 2026-12-09: polygon layer (GeoJSON query); PIN (16 characters, the county's parcel id) equals the listing parcel "
    "exactly, one feature each (15 of 15 sampled).")
MO_KCMO_PARCELS = _outline_layer(
    "mo_kcmo_parcels", "MO", "Jackson", "City of Kansas City, Missouri (City GIS)",
    "AGOL MapServer layer 6 (Parcels)",
    "https://mapd.kcmo.org/kcgis/rest/services/AGOL/MapServer/6",
    "APN", "exact", "string", "No licence text on the layer.",
    "Read 2026-12-09: polygon layer of the city's parcels (GeoJSON query); APN (the county parcel number with its 'JA' "
    "county prefix) equals the land bank listing parcel exactly, one feature each (15 of 15 sampled).")
MI_SAGINAW_PARCELS = _outline_layer(
    "mi_saginaw_county_parcels", "MI", "Saginaw", "Saginaw County, Michigan (County GIS)",
    "County_Parcels FeatureServer layer 1 (County_Parcels_5_3_23)",
    "https://services3.arcgis.com/CmHnqlf5e6ltOCrY/arcgis/rest/services/County_Parcels/FeatureServer/1",
    "PIN", "exact", "normalized", "No licence text on the layer.",
    "Read 2026-12-09: polygon layer (a 2023-05-03 county snapshot); PIN equals the listing parcel exactly for 5 of 15 "
    "sampled - every sampled number in the county's township format. The land bank's 90/91/92-series numbers (most of "
    "its list) are on no public layer read (neither this one nor the City of Saginaw's), so they stay unmatched. 2026-12-30: they ARE on this layer, spelled the county way "
    "(row rule mi_saginaw_city_pin, 10/10 and 80/80 live).", row_id_rule="mi_saginaw_city_pin")
MI_BATTLE_CREEK_PARCELS = _outline_layer(
    "mi_battle_creek_parcels", "MI", "Calhoun", "City of Battle Creek, Michigan (Assessor's parcel layer)",
    "Parcels FeatureServer layer 2 (BC_Utility.DBO.Parcel)",
    "https://services6.arcgis.com/cuKwt0IKP5B84jop/arcgis/rest/services/Parcels/FeatureServer/2",
    "PIN", "exact", "string",
    "No licence text; the layer's description says the Assessor's Office maintains it and that the polygons are "
    "approximate.",
    "Read 2026-12-09: polygon layer; PIN equals the land bank listing parcel exactly, one feature each, for 13 of 15 "
    "sampled (the two others are township parcels outside the city).")

TX_DALLAS_PARCELS = _tx_outline_layer(
    "tx_dallas_dcad_parcels", "Dallas", "Dallas Central Appraisal District parcels (published by the City of Dallas GIS)",
    "CurrentDcadParcels FeatureServer layer 0 (Current Dallas Appraisal Parcels)",
    "https://services2.arcgis.com/rwnOSbfKSwyTBcwN/arcgis/rest/services/CurrentDcadParcels/FeatureServer/0",
    "GIS_Acct", "exact", "string",
    "Read 2026-12-09: polygon layer covering the county (about 698,000 parcels), described as a copy of the appraisal "
    "district's public parcel data; GIS_Acct equals the DCAD account exactly, one feature each (12 of 12 sampled).",
    licence="No licence text; the item states it is not a survey and is for informational purposes.")
TX_TRINITY_CAD = _tx_outline_layer(
    "tx_trinity_cad_parcels", "Trinity", "Trinity Central Appraisal District (GIS hosted by BIS Consultants)",
    "TrinityCADWebService - Parcels",
    "https://services6.arcgis.com/hLftBSoB3mrzkhE4/arcgis/rest/services/TrinityCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number",
    "Read 2026-12-09: prop_id (integer) equals the account, one feature each (12 of 12 sampled).")
TX_ORANGE_CAD = _tx_outline_layer(
    "tx_orange_cad_parcels", "Orange", "Orange County Appraisal District (GIS hosted by BIS Consultants)",
    "OrangeCADWebService - Parcels",
    "https://services3.arcgis.com/HiTjmoyc4HjgiceA/arcgis/rest/services/OrangeCADWebService/FeatureServer/0",
    "geo_id", "exact", "string",
    "Read 2026-12-09: geo_id equals the account exactly as written, one feature each (12 of 12 sampled).")
TX_SAN_PATRICIO_CAD = _tx_outline_layer(
    "tx_san_patricio_cad_parcels", "San Patricio", "San Patricio County Appraisal District (GIS hosted by BIS Consultants)",
    "SanPatricioCADWebService - Parcels",
    "https://services8.arcgis.com/EPyTHdGc5BhnbNty/arcgis/rest/services/SanPatricioCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number",
    "Read 2026-12-09: prop_id equals the account; one feature for 9 of 12 sampled, several features for 2 (never "
    "attached), none for 1.")
TX_MATAGORDA_CAD = _tx_outline_layer(
    "tx_matagorda_cad_parcels", "Matagorda", "Matagorda County Appraisal District (GIS hosted by BIS Consultants)",
    "MatagordaCADWebService - Parcels",
    "https://services7.arcgis.com/pOoGFPnvGO2DVZ5T/arcgis/rest/services/MatagordaCADWebService/FeatureServer/0",
    "prop_id", "r_account", "number",
    "Read 2026-12-09: prop_id equals the account's digits (written with or without the 'R' real-property prefix), one "
    "feature each for 11 of 12 sampled.")
TX_SAN_JACINTO_CAD = _tx_outline_layer(
    "tx_san_jacinto_cad_parcels", "San Jacinto", "San Jacinto Central Appraisal District (GIS hosted by BIS Consultants)",
    "SanJacintoCADWebService - Parcels",
    "https://services8.arcgis.com/Cj28SFmpkCtGCeEQ/arcgis/rest/services/SanJacintoCADWebService/FeatureServer/0",
    "prop_id", "r_account", "number",
    "Read 2026-12-09: prop_id equals the account's digits after its 'R' prefix, one feature each (12 of 12 sampled).")
TX_ATASCOSA_CAD = _tx_outline_layer(
    "tx_atascosa_cad_parcels", "Atascosa", "Atascosa Central Appraisal District (GIS hosted by BIS Consultants)",
    "AtascosaCADWebService - Parcels",
    "https://services8.arcgis.com/q1dyPay4QViMab9g/arcgis/rest/services/AtascosaCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number",
    "Read 2026-12-09: prop_id equals the account, one feature each for 11 of 12 sampled.")
TX_STARR_CAD = _tx_outline_layer(
    "tx_starr_cad_parcels", "Starr", "Starr County Appraisal District (GIS hosted by BIS Consultants)",
    "StarrCADWebService - Parcels",
    "https://services.arcgis.com/eeOR7tCg5imWJmGV/arcgis/rest/services/StarrCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number",
    "Read 2026-12-09: prop_id equals the account without its leading zeros, one feature each (12 of 12 sampled).")
TX_DIMMIT_CAD = _tx_outline_layer(
    "tx_dimmit_cad_parcels", "Dimmit", "Dimmit County Appraisal District (GIS hosted by BIS Consultants)",
    "DimmitCADWebService - Parcels",
    "https://services8.arcgis.com/LnmYQjpj3hrjkj1L/arcgis/rest/services/DimmitCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number",
    "Read 2026-12-09: prop_id equals the account, one feature each (12 of 12 sampled).")
TX_EL_PASO_CAD = _tx_outline_layer(
    "tx_el_paso_cad_parcels", "El Paso", "El Paso Central Appraisal District (GIS hosted by BIS Consultants)",
    "ElPasoCADWebService - Parcels",
    "https://services2.arcgis.com/fKvlzLJczghwPYHS/arcgis/rest/services/ElPasoCADWebService/FeatureServer/0",
    "geo_id", "exact", "string",
    "Read 2026-12-09: geo_id equals the account exactly as written, one feature each (12 of 12 sampled).")
TX_GREGG_CAD = _tx_outline_layer(
    "tx_gregg_cad_parcels", "Gregg", "Gregg Appraisal District (GIS hosted by BIS Consultants)",
    "GreggCADWebService - Parcels",
    "https://services7.arcgis.com/GGLRLGImTaR7VQAH/arcgis/rest/services/GreggCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number",
    "Read 2026-12-09: prop_id equals the account; one feature for 8 of 12 sampled, several for 4 (never attached).")
TX_LAMAR_CAD = _tx_outline_layer(
    "tx_lamar_cad_parcels", "Lamar", "Lamar County Appraisal District (GIS hosted by BIS Consultants)",
    "LamarCADWebService - Parcels",
    "https://services3.arcgis.com/f4WhMvUzLwYd9QH8/arcgis/rest/services/LamarCADWebService/FeatureServer/0",
    "prop_id", "numeric", "number",
    "Read 2026-12-09: prop_id equals the account, one feature each (12 of 12 sampled).")
TX_NUECES_CAD = _tx_outline_layer(
    "tx_nueces_cad_parcels", "Nueces", "Nueces County Appraisal District (GIS hosted by BIS Consultants)",
    "NuecesCADWebService - Parcels",
    "https://services6.arcgis.com/j94FvPaik4etwHFk/arcgis/rest/services/NuecesCADWebService/FeatureServer/0",
    "geo_id", "exact", "string",
    "Read 2026-12-09: geo_id equals the account exactly as written, one feature each for 11 of 12 sampled.")
TX_TYLER_CAD = _tx_outline_layer(
    "tx_tyler_cad_parcels", "Tyler", "Tyler County Appraisal District (GIS hosted by BIS Consultants)",
    "TylerCADWebService - Parcels",
    "https://services6.arcgis.com/j94FvPaik4etwHFk/arcgis/rest/services/TylerCADWebService/FeatureServer/0",
    "prop_id", "r_account", "number",
    "Read 2026-12-09: prop_id equals the account's digits after its 'R' prefix; one feature for 9 of 12 sampled, several "
    "for 2 (never attached), none for 1.")
TX_WALLER_CAD = _tx_outline_layer(
    "tx_waller_cad_parcels", "Waller", "Waller County Appraisal District (GIS hosted by BIS Consultants)",
    "WallerCADWebService - Parcels",
    "https://services3.arcgis.com/KKhSlBnH1Rm0YK62/arcgis/rest/services/WallerCADWebService/FeatureServer/0",
    "prop_id", "r_account", "number",
    "Read 2026-12-09: prop_id equals the 'R' account's digits; one feature for 8 of 12 sampled. 'N' mineral-interest "
    "accounts are no real-property identifier (r_account) and are never matched.")

# Ten more Texas counties (2026-12-09, same owner instruction). Each layer read
# live; 12 of our own active case numbers per county asked through exactly the
# query the boundary reader sends (counts in the notes).
TX_NAVARRO_CAD = _tx_outline_layer(
    "tx_navarro_cad_parcels", "Navarro", "Navarro Central Appraisal District (GIS hosted by Pritchard & Abbott)",
    "NavarroCADPublic MapServer layer 0 (tax parcels joined to accounts)",
    "https://gisdata.pandai.com/pamaps01/rest/services/Navarro/NavarroCADPublic/MapServer/0",
    "DBO.TaxParcels.Name", "exact", "string",
    "Read 2026-12-09: the parcel's Name is the appraisal district parcel id our case number carries, one feature "
    "each (12 of 12 sampled). The layer refuses resultRecordCount; the reader never sends it.")
TX_GALVESTON_CAD = _tx_outline_layer(
    "tx_galveston_cad_parcels", "Galveston", "Galveston Central Appraisal District parcels (published on ArcGIS Online by COG_GIS_Admin)",
    "Galveston_County_Appraisal_District_Parcels_and_Lot_Lines FeatureServer layer 2",
    "https://services2.arcgis.com/uGo7PKALPg93ZiO2/arcgis/rest/services/Galveston_County_Appraisal_District_Parcels_and_Lot_Lines/FeatureServer/2",
    "GEOID", "alnum", "normalized",
    "Read 2026-12-09: GEOID is the 15-digit geo id written NNNN-NNNN-NNNN-NNN; one feature each for 11 of 12 sampled.",
    licence="No licence text; the item credits the Galveston Central Appraisal District.", query_spelling="dash_4_4_4_3")
TX_JEFFERSON_CAD = _tx_outline_layer(
    "tx_jefferson_cad_parcels", "Jefferson", "Jefferson Central Appraisal District parcels (published by the Port of Beaumont)",
    "JCADTXFeatures FeatureServer layer 4 (JCAD Parcels)",
    "https://services.arcgis.com/ZXAF35aJr7XcgDMv/arcgis/rest/services/JCADTXFeatures/FeatureServer/4",
    "GeographicID", "exact", "string",
    "Read 2026-12-09: GeographicID equals the case number exactly as written, one feature each (12 of 12 sampled).")
TX_LIBERTY_CAD = _tx_outline_layer(
    "tx_liberty_cad_parcels", "Liberty", "Liberty County Central Appraisal District (GIS hosted by BIS Consultants)",
    "LibertyCADWebService - Parcels",
    "https://services3.arcgis.com/LbQai106UcFy2LlR/arcgis/rest/services/LibertyCADWebService/FeatureServer/0",
    "geo_id", "alnum", "normalized",
    "Read 2026-12-09: geo_id is the 15-digit geo id written NNNNNN-NNNNNN-NNN; one feature for 7 of 12 sampled, "
    "several for 1 (never attached), none for 4.", query_spelling="dash_6_6_3")
TX_BEXAR_CAD = _tx_outline_layer(
    "tx_bexar_cad_parcels", "Bexar", "Bexar Appraisal District (its own map server)",
    "PAMapSearch MapServer layer 6 (parcels)",
    "https://maps.bcad.org/arcgis/rest/services/PAMapSearch/MapServer/6",
    "PAMaps.dbo.web_map_property.geo_id", "alnum", "normalized",
    "Read 2026-12-09: geo_id is the 12-digit geo id written NNNNN-NNN-NNNN, one feature each (12 of 12 sampled).",
    query_spelling="dash_5_3_4")
TX_HIDALGO_PARCELS = _tx_outline_layer(
    "tx_hidalgo_rgv911_parcels", "Hidalgo", "Hidalgo County appraisal parcels (published by the Rio Grande Valley 911 district)",
    "RGV911_Web_Apps_MIL1 MapServer layer 7 (parcels)",
    "https://gis.rgv911.org/server/rest/services/RGV911_Web_Apps_MIL1/MapServer/7",
    "geo_id", "exact", "string",
    "Read 2026-12-09: geo_id equals the case number exactly as written, one feature each (12 of 12 sampled).")
TX_VICTORIA_CAD = _tx_outline_layer(
    "tx_victoria_cad_parcels", "Victoria", "Victoria Central Appraisal District (GIS hosted by BIS Consultants)",
    "VictoriaCADWebService - Parcels",
    "https://services6.arcgis.com/TFRbpkUZXMMkfhmY/arcgis/rest/services/VictoriaCADWebService/FeatureServer/0",
    "geo_id", "alnum", "normalized",
    "Read 2026-12-09: geo_id is the 13-character geo id written NNNNN-NNN-NNNNN; one feature each for 10 of 12 "
    "sampled (the two 12-digit case numbers have no feature).", query_spelling="dash_5_3_5")
TX_MCLENNAN_PARCELS = _tx_outline_layer(
    "tx_mclennan_waco_parcels", "McLennan", "McLennan County appraisal parcels (published by the City of Waco GIS)",
    "Parcels MapServer layer 0",
    "https://gis.wacotx.gov/server/rest/services/Parcels/MapServer/0",
    "GEO_ID", "exact", "string",
    "Read 2026-12-09: GEO_ID equals the case number exactly; one feature for 9 of 12 sampled, several for 3 (never "
    "attached).")
TX_CAMERON_PARCELS = _tx_outline_layer(
    "tx_cameron_brownsville_parcels", "Cameron", "Cameron County Appraisal District parcels (published by the City of Brownsville GIS)",
    "Hosted/CameronCAD_Parcels_Sep2026 FeatureServer layer 0",
    "https://cobgis.brownsvilletx.gov/arcgis/rest/services/Hosted/CameronCAD_Parcels_Sep2026/FeatureServer/0",
    "geo_id", "alnum", "normalized",
    "Read 2026-12-09: geo_id is the 16-digit geo id written NN-NNNN-NNNN-NNNN-NN, one feature each (12 of 12 sampled). "
    "A September 2026 snapshot.", query_spelling="dash_2_4_4_4_2")
TX_ECTOR_CAD = _tx_outline_layer(
    "tx_ector_cad_parcels", "Ector", "Ector County Appraisal District (GIS hosted by its software vendor cama.io)",
    "Ector/EctorCounty_Basemap MapServer layer 0 (parcels)",
    "https://gis11.cama.io/arcgis/rest/services/Ector/EctorCounty_Basemap/MapServer/0",
    "strap", "alnum", "normalized",
    "Read 2026-12-09: strap is the 15-digit geo id written NNNNN.NNNNN.NNNNN, one feature each (12 of 12 sampled).",
    licence="No licence text; an item for the same layer says the appraisal district maintains the data.",
    query_spelling="dot_5_5_5")

# ---------------------------------------------------------------------------
# Outline gaps in Pennsylvania (owner, 2026-12-24: outlines on all properties;
# standing rule: free official sources whose terms allow reuse are added
# without asking). County parcel layers published on PASDA, Pennsylvania's
# official public-access geospatial clearinghouse (Penn State), each with
# PASDA metadata "Access_Constraints: None" and use constraints that are
# either "None" or only a no-warranty / informational-use disclaimer (no
# restriction on reuse). Outline-only, exactly like the 2026-12-09 layers:
# no column mapped, no centroid, no '*' permission record; matched on the
# county's own parcel number, one feature per record or nothing. Each layer's
# geometry type, identifier field and identifier shape were read live on
# 2026-12-24 (value-free: the shape of our own active rows' parcel numbers
# equals the layer's, counts in each notes).
# ---------------------------------------------------------------------------
PASDA_2026_12_24 = ("Published on PASDA (Pennsylvania Spatial Data Access, Penn State), the Commonwealth's official "
                    "public-access geospatial data clearinghouse; read 2026-12-24 for parcel outlines only (exact "
                    "identifier match) under the owner's standing rule for free official sources whose terms allow "
                    "reuse.")
PASDA_MAP = "https://mapservices.pasda.psu.edu/server/rest/services/pasda/"


def _pasda_outline_layer(source_id, county, agency, dataset, layer_path, id_field, id_rule, id_query, terms, notes):
    return register(ParcelSourceConfig(
        source_id=source_id, state="PA", agency=agency, dataset=dataset,
        landing_url=(PASDA_MAP + layer_path).rsplit("/", 1)[0], layer_url=PASDA_MAP + layer_path,
        id_field=id_field, id_rule=id_rule, id_query=id_query, row_id_column="parcel",
        field_map={}, licence=terms + " " + PASDA_2026_12_24,
        publication_status="APPROVED", counties=(county,), centroid=False, columns_verified=True, fill_blank_only=True,
        batch_size=50, notes=notes))


PA_PHILADELPHIA_PWD_PARCELS = _pasda_outline_layer(
    "pa_philadelphia_pwd_parcels", "Philadelphia", "City of Philadelphia (Water Department parcels, Department of Records)",
    "Philly Water PWD PARCELS 2025 (PASDA CityPhillyWater MapServer layer 5)", "CityPhillyWater/MapServer/5",
    "BRT_ID", "exact", "string",
    "PASDA metadata PhillyWater_PWD_PARCELS2025: Access_Constraints 'None', Use_Constraints 'None'.",
    "Read 2026-12-24: polygon layer, 547,105 features; BRT_ID is the 9-digit OPA / BRT account, the same 9-digit "
    "shape as 1,730 of our 1,767 active Philadelphia rows. PASDA's other Philadelphia parcel layer (DOR Parcels) is "
    "restricted to City employees and is not used.")
PA_BLAIR_PARCELS = _pasda_outline_layer(
    "pa_blair_pasda_parcels", "Blair", "Blair County, PA (GIS Department / Assessment Office, published on PASDA)",
    "Blair County Parcels 202606 (PASDA BlairCounty MapServer layer 2)", "BlairCounty/MapServer/2",
    "PAR_NUM", "exact", "string",
    "PASDA metadata BlairCounty_Parcels202606: Access_Constraints 'None'; Use_Constraints a no-warranty, "
    "informational-use disclaimer ('boundaries ... are approximate'), no reuse restriction.",
    "Read 2026-12-24: polygon layer, 66,128 features; PAR_NUM written NN.NN-NN..-NNN.NN-NNN, the shape of 86 of our "
    "96 active Blair rows (the others carry a letter in the block, which the layer also writes).")
PA_DAUPHIN_PARCELS = _pasda_outline_layer(
    "pa_dauphin_pasda_parcels", "Dauphin", "Dauphin County, PA (Information Technology / Tax Assessment, published on PASDA)",
    "DauphinCountyParcels202205 (PASDA DauphinCounty MapServer layer 0)", "DauphinCounty/MapServer/0",
    "PID", "exact", "string",
    "PASDA metadata DauphinCountyParcels202205: Access_Constraints 'None'; Use_Constraints 'For reference use only' "
    "with a no-warranty disclaimer, no reuse restriction.",
    "Read 2026-12-24: polygon layer (a May 2022 snapshot), 116,764 features; PID written NN-NNN-NNN, the shape of 241 "
    "of our 256 active Dauphin rows. Only PID and the feature id are read (the layer's owner columns never are).")
PA_ERIE_PARCELS = _pasda_outline_layer(
    "pa_erie_pasda_parcels", "Erie", "Erie County, PA (published on PASDA)",
    "Erie County Parcels 202612 (PASDA ErieCountyParcels MapServer layer 0)", "ErieCountyParcels/MapServer/0",
    "TaxPin", "alnum", "normalized",
    "PASDA metadata ErieCountyParcels202612: Access_Constraints 'None'; Use_Constraints an informational-purposes, "
    "no-warranty disclaimer, no reuse restriction.",
    "Read 2026-12-24: polygon layer, 112,686 features; TaxPin is 14 digits, our 160 active Erie rows write the same 14 "
    "digits as NN-NNN-NNN.N-NNN.NN, so both sides are compared without separators (alnum) and the layer is asked for "
    "the 14 digits.")
PA_MERCER_PARCELS = _pasda_outline_layer(
    "pa_mercer_pasda_parcels", "Mercer", "Mercer County, PA (GIS, published on PASDA)",
    "Mercer County Tax Parcels 202603 (PASDA MercerCounty MapServer layer 0)", "MercerCounty/MapServer/0",
    "Parcel_Id", "exact", "string",
    "PASDA metadata MercerCounty_TaxParcels202603: Access_Constraints 'None'; Use_Constraints an informational-purposes, "
    "no-warranty disclaimer, no reuse restriction.",
    "Read 2026-12-24: polygon layer, 58,006 features; Parcel_Id written NN NNN NNN (or NN NNN NNN NNN), the shape of 29 "
    "of our 48 active Mercer rows.")
PA_VENANGO_PARCELS = _pasda_outline_layer(
    "pa_venango_pasda_parcels", "Venango", "Venango County, PA (GIS, published on PASDA)",
    "Venango Parcels 202306 (PASDA VenangoCounty MapServer layer 1)", "VenangoCounty/MapServer/1",
    "ParcelNumb", "exact", "string",
    "PASDA metadata VenangoParcels202306: Access_Constraints 'None', Use_Constraints 'None'.",
    "Read 2026-12-24: polygon layer (a June 2023 snapshot), 38,479 features; ParcelNumb written NN,NNN.-NNN..-NNN, the "
    "shape of 313 of our 318 active Venango rows.")


# Outlines on every state (owner 2026-12-30: "The outlines should be on every state"): counties that had none.
# Monroe PA: its existing PASDA layer (PA_MONROE_PARCELS, coordinates since 2026-12-27) also gives the outline.
PA_SCHUYLKILL_COUNTY_PARCELS = _outline_layer(
    "pa_schuylkill_county_parcels", "PA", "Schuylkill", "Schuylkill County, PA (County GIS)",
    "Hosted/Parcels_02_2026 FeatureServer layer 0 (Parcels, outline only)",
    "https://services.co.schuylkill.pa.us/arcgis/rest/services/Hosted/Parcels_02_2026/FeatureServer/0",
    "taxidnumbe", "exact", "string", "No licence text on the layer.",
    "Read 2026-12-30: polygon layer (February 2026), 90,066 features, no owner fields; taxidnumbe written NN-NN-NNNN.NNN like all 378 of our rows; 10 of 12 sampled matched exactly one feature (2 are newer splits). The county fee schedule (2025) lists GIS data at no charge.")
MO_JEFFERSON_COUNTY_PARCELS = _outline_layer(
    "mo_jefferson_county_parcels", "MO", "Jefferson", "Jefferson County, Missouri (County GIS)",
    "Tax_Parcels FeatureServer layer 2 (county ArcGIS Online)",
    "https://services1.arcgis.com/Ur3TPhgM56qvxaar/arcgis/rest/services/Tax_Parcels/FeatureServer/2",
    "parcel", "exact", "string", "No licence text on the layer.",
    "Read 2026-12-30: polygon layer, 106,705 features; parcel (14 or 16 digits) equals the listing parcel exactly, 12 of 12 sampled, one feature each.")
WY_ALBANY_COUNTY_PARCELS = _outline_layer(
    "wy_albany_county_parcels", "WY", "Albany", "Albany County, Wyoming (County GIS)",
    "Ownership_As_of_7_27_2026 FeatureServer layer 0 (county ArcGIS Online)",
    "https://services1.arcgis.com/EmwrhKkmuQhTATzU/arcgis/rest/services/Ownership_As_of_7_27_2026/FeatureServer/0",
    "pidn", "exact", "string", "No licence text on the layer.",
    "Read 2026-12-30: polygon layer, 18,279 features, published by the same county account as the tax-sale list; pidn (14 digits) equals the listing parcel exactly, 12 of 12 sampled. The county posts dated snapshots, so the service name changes with each update.")
CO_ARAPAHOE_COUNTY_PARCELS = _outline_layer(
    "co_arapahoe_county_parcels", "CO", "Arapahoe", "Arapahoe County, Colorado (County GIS open data)",
    "OpenDataService FeatureServer layer 0 (Parcels)",
    "https://gis.arapahoegov.com/arcgis/rest/services/OpenDataService/FeatureServer/0",
    "PIN", "exact", "string", "No licence text on the layer.",
    "Read 2026-12-30: polygon layer; PIN (9 digits) equals the listing parcel exactly, 10 of 10 sampled (the state OIT layer keys Arapahoe by AIN, so it never matched).")
LA_ORLEANS_PARCELS = _outline_layer(
    "la_orleans_parcels", "LA", "Orleans", "City of New Orleans (GIS)",
    "apps/property3 MapServer layer 15 (Property Information [Parcels])",
    "https://gis.nola.gov/arcgis/rest/services/apps/property3/MapServer/15",
    "PARCELID", "exact", "string", "No licence text on the layer.",
    "Read 2026-12-30: polygon layer; PARCELID (8 digits) equals the listing parcel exactly, 10 of 10 sampled. The city's item text is a disclaimer only ('general informational purposes').")
# Waukesha County WI (2026-12-30): the same statewide V12 layer as wi_sco_v12_parcels, but
# Waukesha's PARCELID keeps the municipality code ("WAKC1333196", "BR C1014097"), which the
# statewide source's digits rule drops - so Waukesha gets this outline-only entry with the
# exact rule and the listing parcel respelled (row rule wi_waukesha_taxkey). Waukesha
# County's own layer answered HTTP 403 to TAXACQ's reader and is not used.
WI_V12_WAUKESHA_PARCELS = register(ParcelSourceConfig(
    source_id="wi_v12_waukesha_parcels", state="WI",
    agency=WI_SCO_V12.agency, dataset=WI_SCO_V12.dataset,
    landing_url=WI_SCO_V12.landing_url, layer_url=WI_SCO_V12.layer_url,
    id_field="PARCELID", id_rule="exact", id_query="normalized", row_id_rule="wi_waukesha_taxkey",
    field_map={}, licence=WI_SCO_V12.licence + " " + OWNER_2026_12_09_OUTLINES,
    publication_status="APPROVED", counties=("Waukesha",), county_field="CONAME",
    county_values={"Waukesha": "WAUKESHA"}, centroid=False, columns_verified=True, fill_blank_only=True,
    batch_size=50,
    notes="Read 2026-12-30: CONAME='WAUKESHA' holds 164,715 parcels; 8 of the 9 listings matched exactly one "
          "PARCELID. WAKC 1302.372.001 is a split newer than the layer (only its parent is published) and stays "
          "unmatched - never mapped to the parent."))

# Waukesha County WI (2026-12-30), seeded by migration 085.
OUTLINE_SOURCE_IDS_2026_12_30_WI = ("wi_v12_waukesha_parcels",)

OUTLINE_SOURCE_IDS_2026_12_30 = (
    "pa_monroe_pasda_parcels", "pa_schuylkill_county_parcels", "mo_jefferson_county_parcels", "wy_albany_county_parcels", "co_arapahoe_county_parcels", "la_orleans_parcels")

OUTLINE_SOURCE_IDS_2026_12_24_PA = (
    "pa_philadelphia_pwd_parcels", "pa_blair_pasda_parcels", "pa_dauphin_pasda_parcels", "pa_erie_pasda_parcels",
    "pa_mercer_pasda_parcels", "pa_venango_pasda_parcels")

OUTLINE_SOURCE_IDS_2026_12_09 = (
    "pa_allegheny_county_parcels", "mo_kcmo_parcels", "mi_saginaw_county_parcels", "mi_battle_creek_parcels",
    "tx_dallas_dcad_parcels", "tx_trinity_cad_parcels", "tx_orange_cad_parcels", "tx_san_patricio_cad_parcels",
    "tx_matagorda_cad_parcels", "tx_san_jacinto_cad_parcels", "tx_atascosa_cad_parcels", "tx_starr_cad_parcels",
    "tx_dimmit_cad_parcels", "tx_el_paso_cad_parcels", "tx_gregg_cad_parcels", "tx_lamar_cad_parcels",
    "tx_nueces_cad_parcels", "tx_tyler_cad_parcels", "tx_waller_cad_parcels")
# The ten Texas layers above it (seeded by migration 061).
OUTLINE_SOURCE_IDS_2026_12_09_TX = (
    "tx_navarro_cad_parcels", "tx_galveston_cad_parcels", "tx_jefferson_cad_parcels", "tx_liberty_cad_parcels",
    "tx_bexar_cad_parcels", "tx_hidalgo_rgv911_parcels", "tx_victoria_cad_parcels", "tx_mclennan_waco_parcels",
    "tx_cameron_brownsville_parcels", "tx_ector_cad_parcels")
