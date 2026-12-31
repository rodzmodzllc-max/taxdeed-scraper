"""The parcel-boundary sources and their gates.

Each is the SAME source id the approval register and the permission records
use (data/source_approvals.csv, data/source_permissions.csv); there is no
second permission matrix for boundaries. A boundary source is runnable only
when:

* the approval register has the source and maps it (covered_datasets),
* permissions.authorize() allows `fetch` and `store` for it (and, for the
  read path, `display`),
* its identifier join is configured from the source's own documentation.

Florida DOR (fl_dor_pto_parcel_gis): the county parcel shapefiles DOR
publishes on its PTO Data Portal, read from local files a person downloaded
(no download URL is configured or guessed). The join follows the Parcel
Shapefiles Readme, reviewed by the product owner on 2026-10-20: PIN files,
PARCELNO read as DBF text, matched to the record's VALIDATED NAL PARCEL_ID
exactly, condominium and right-of-way records never attached - see
harvesters/boundary/fl_dor.py.

Utah UGRC (ut_ugrc_lir_saltlake): the Salt Lake County LIR layer whose fields
were read live on 2026-09-30 (harvesters/enrichment/sources.py UT_UGRC_LIR):
PARCEL_ID is the identifier, matched to the record's `parcel` with the same
`alnum` rule the attribute enrichment uses. Utah is not an activated state,
so no Utah property exists to match today.
"""
from __future__ import annotations

from dataclasses import dataclass

from harvesters.enrichment import sources as enrichment_sources
from harvesters.enrichment.parcels import APPROVED_PUBLICATION
from harvesters.enrichment.sources import UT_UGRC_LIR
from harvesters.governance import permissions, source_approvals


@dataclass(frozen=True)
class BoundarySource:
    source_id: str
    state: str
    provider: str
    dataset: str                 # the dataset as the source names it (stored as source_dataset)
    permission_dataset: str | None   # dataset key of the permission records ('*' records when None)
    counties: tuple[str, ...]    # counties this source's layer covers; () = every county of the state
    layer_url: str | None
    feature_key_field: str | None    # the source's parcel identifier field
    feature_id_field: str | None     # the source's own feature identifier (kept as provenance)
    record_key: str                  # the record field matched against feature_key_field
    id_rule: str                     # harvesters/enrichment/parcels.py ID_RULES key, or "exact" (no reformatting)
    join_configured: bool
    not_configured_reason: str = ""
    location: str = "arcgis"         # arcgis (layer_url) | files (local shapefiles given per run)
    # A boundary source built from an attribute-enrichment parcel layer
    # (harvesters/enrichment/sources.py): its identifier query, county filter
    # and exact join are that layer's own (scripts/parcel_boundary_refresh.py
    # layer_read / layer_records). None for the two original sources.
    enrichment: object = None


FL_DOR = BoundarySource(
    # Join from the Parcel Shapefiles Readme (reviewed 2026-10-20, recorded in
    # data/source_approvals.csv): PIN files only (FID, Shape, PARCELNO - no tax-roll
    # attributes), PARCELNO in the shapefile to the record's VALIDATED NAL PARCEL_ID
    # (harvesters/boundary/fl_dor.py). Files are read locally, one county at a time;
    # FID is the feature's position in its file (the dataset names the file).
    source_id="fl_dor_pto_parcel_gis", state="FL",
    provider="Florida Department of Revenue, Property Tax Oversight",
    dataset="DOR PTO Data Portal county GIS parcel files (PIN variant)",
    permission_dataset="county_parcel_geometry",
    counties=(), layer_url=None, feature_key_field="PARCELNO", feature_id_field="FID",
    record_key="join_key", id_rule="exact", join_configured=True, location="files",
)

# Florida DOR county PIN files, as the product owner copied them from the
# portal (2026-10-20). Broward is the ONLY county recorded here: no other county
# link is assumed from this pattern. The folder is 2025F, so this is a 2025 file,
# not "current year". Read only by the manual Broward loader
# (scripts/load_florida_broward_boundaries.py), dry run by default.
FL_DOR_PIN_FILES = {
    "Broward": {
        "url": ("https://floridarevenue.com/property/dataportal/Documents/PTO%20Data%20Portal/"
                "Map%20Data/2025F/2025F%20PIN/broward_2025pin.zip"),
        "tax_year": 2025,
        "variant": "PIN",
        "copied_on": "2026-10-20",
        "copied_by": "product owner (from the DOR PTO Data Portal, Map Data / 2025F / 2025F PIN)",
    },
}

UT_UGRC = BoundarySource(
    source_id=UT_UGRC_LIR.source_id, state="UT",
    provider="Utah Geospatial Resource Center (UGRC)",
    dataset="Parcels_SaltLake_LIR",
    permission_dataset=None,
    counties=("Salt Lake",), layer_url=UT_UGRC_LIR.layer_url,
    feature_key_field=UT_UGRC_LIR.id_field, feature_id_field="OBJECTID",
    record_key="parcel", id_rule=UT_UGRC_LIR.id_rule, join_configured=True,
)

# ---------------------------------------------------------------------------
# Outlines on every state (product owner, 2026-12-09, verbatim: "Yes outlines
# on all properties"). The official government parcel layers the attribute
# enrichment already reads become boundary sources too, with the SAME exact
# join (identifier attribute(s), identifier rule, county filter, row scope).
# Only layers whose geometry type was read live on 2026-12-09 as
# esriGeometryPolygon (or, for Socrata, whose geometry column the dataset
# defines as the parcel's shape) are listed; point layers (Horry address
# points), tables (Douglas CO account tables), UNREVIEWED layers (Jim Wells
# CAD; WI V12 only through OWNER_DISPLAY_APPROVED, 2026-12-09) and the per-county StratMap files (no feature identifier in
# the file read, one download per county) are not. Florida keeps the DOR files.
# Permission: data/source_permissions.csv records fetch / store / display for
# dataset parcel_boundary_geometry (owner's interim risk acceptance, excluded
# from the paid tier, expires 2027-04-12); approval rows in
# data/source_approvals.csv (basis OWNER_INTERIM_ACCEPTANCE).
# ---------------------------------------------------------------------------
LAYER_DATASET = "parcel_boundary_geometry"
LAYER_DECIDED_ON = "2026-12-09"
# source_id -> county scope override (None = the layer's own scope).
LAYER_SOURCE_IDS: dict[str, tuple | None] = {
    "co_oit_public_parcels": None,
    # The dataset is East Baton Rouge Parish's own tax parcels (registered
    # without a county scope because the parish rows are its only rows).
    "la_ebr_tax_parcels": ("East Baton Rouge",),
    "mo_stl_parcels_coordinates": None,
    "mi_wayne_county_parcels": None,
    "mi_detroit_assessor_parcels": None,
    "ok_oklahoma_county_parcels": None,
    "ok_okc_government_owned_parcels": None,
    "az_maricopa_assessor_parcels": None,
    "pa_fayette_pasda_parcels": None,
    "sc_horry_county_parcels": None,
    "sc_horry_assessor_parcels": None,
    "sc_oconee_county_parcels": None,
    "tx_hcad_parcels": None,
    "tx_tarrant_parcels": None,
    "tx_hunt_cad_parcels": None,
    "tx_harrison_cad_parcels": None,
    "tx_grimes_cad_parcels": None,
    "tx_bandera_cad_parcels": None,
    "tx_smith_parcels": None,
    "tx_bowie_parcels": None,
    # Outlines in all states (product owner, 2026-12-09, verbatim: "Outlines
    # in all states"). Alabama: the counties' own layers PR 366 registered for
    # locations, and more counties read live and sample-matched the same day.
    "al_jefferson_county_parcels": None,
    "al_montgomery_county_parcels": None,
    "al_mobile_revenue_parcels": None,
    "al_calhoun_county_parcels": None,
    "al_etowah_county_parcels": None,
    "al_talladega_county_parcels": None,
    "al_houston_county_parcels": None,
    "al_morgan_county_parcels": None,
    "al_baldwin_county_parcels": None,
    "al_shelby_county_parcels": None,
    "al_russell_county_parcels": None,
    "al_dallas_county_parcels": None,
    "al_macon_county_parcels": None,
    "al_barbour_county_parcels": None,
    "al_dekalb_county_parcels": None,
    "al_madison_county_parcels": None,
    # Tennessee: Shelby County Assessor (the state Comptroller layer omits Shelby).
    "tn_shelby_assessor_parcels": None,
    # South Carolina: York County's own layer.
    "sc_york_county_parcels": None,
    # Minnesota: MnGeo's open-county compilation (Ramsey, Wright) and Hubbard County.
    "mn_mngeo_open_parcels": None,
    "mn_hubbard_county_parcels": None,
    # Wisconsin: the statewide V12 layer, for the counties with listings.
    "wi_sco_v12_parcels": ("Dane", "Sauk"),
    # Outlines in all states (owner, 2026-12-09, verbatim: "Outlines in all
    # states"): official county / city / appraisal-district polygon layers
    # registered for their outlines only (harvesters/enrichment/sources.py
    # OUTLINE_SOURCE_IDS_2026_12_09 - no attribute column, no '*' permission).
    **{sid: None for sid in enrichment_sources.OUTLINE_SOURCE_IDS_2026_12_09},
    **{sid: None for sid in enrichment_sources.OUTLINE_SOURCE_IDS_2026_12_09_TX},
    # Pennsylvania gaps (owner, 2026-12-24: outlines on all properties):
    # county parcel layers on PASDA whose published terms set no access or
    # reuse constraint (enrichment_sources.OUTLINE_SOURCE_IDS_2026_12_24_PA).
    **{sid: None for sid in enrichment_sources.OUTLINE_SOURCE_IDS_2026_12_24_PA},
    # Outlines on every state (owner 2026-12-30): counties that had none
    # (enrichment_sources.OUTLINE_SOURCE_IDS_2026_12_30).
    **{sid: None for sid in enrichment_sources.OUTLINE_SOURCE_IDS_2026_12_30},
    **{sid: None for sid in enrichment_sources.OUTLINE_SOURCE_IDS_2026_12_30_WI},
    # Texas gaps (owner, 2026-12-24: "We need outlines on texas now"): TxGIO
    # StratMap Land Parcels, published under CC0 1.0 (data/source_approvals.csv),
    # read one county file at a time. Only the counties no appraisal-district
    # layer above outlines: the CAD layers stay first where they match
    # (TX_STRATMAP_OUTLINE_COUNTIES, computed below).
    "tx_txgio_stratmap_parcels": "TX_GAPS",
}

# Owner display approvals for a layer whose ATTRIBUTE publication stays
# unreviewed (product owner, 2026-12-09, verbatim: "Outlines in all states" -
# official government parcel layers approved for display while the product is
# free). Outlines only: the attribute enrichment still refuses the layer
# (harvesters/enrichment/parcels.py enrichment_allowed reads publication_status).
OWNER_DISPLAY_APPROVED: dict[str, str] = {
    "wi_sco_v12_parcels": "2026-12-09: the Wisconsin State Cartographer's Office V12 statewide parcel layer (official "
                          "state compilation of the counties' parcels) approved by the product owner for parcel "
                          "outlines (\"Outlines in all states\"); its attributes stay UNREVIEWED.",
}


# The StratMap file carries the parcel polygon only when its .prj is
# geographic WGS 84 (harvesters/enrichment/county_file.py); any other
# projection gives no geometry, so nothing is drawn for that county.
COUNTY_FILE_OUTLINE_SOURCES = frozenset({"tx_txgio_stratmap_parcels"})


def layer_qualifies(cfg) -> str:
    """'' when an enrichment layer may be a boundary source, else why not."""
    if cfg.publication_status not in APPROVED_PUBLICATION and cfg.source_id not in OWNER_DISPLAY_APPROVED:
        return "PUBLICATION_NOT_APPROVED"
    if not cfg.columns_verified:
        return "COLUMNS_NOT_VERIFIED"
    if cfg.transport == "arcgis":
        return ""
    if cfg.transport == "socrata" and cfg.geometry_field:
        return ""
    if cfg.transport == "county_file" and cfg.source_id in COUNTY_FILE_OUTLINE_SOURCES:
        return ""
    return "NO_POLYGON_READ_PATH"


def _from_layer(cfg, counties) -> BoundarySource:
    return BoundarySource(
        source_id=cfg.source_id, state=cfg.state, provider=cfg.agency, dataset=cfg.dataset,
        permission_dataset=LAYER_DATASET, counties=tuple(counties if counties is not None else cfg.counties),
        layer_url=cfg.layer_url, feature_key_field="_bkey", feature_id_field="_fid",
        record_key="_bkey", id_rule="exact", join_configured=True,
        location={"socrata": "socrata", "county_file": "county_file"}.get(cfg.transport, "arcgis"), enrichment=cfg)


def _tx_gap_counties(by_id) -> tuple[str, ...]:
    """StratMap's measured counties minus every county a Texas
    appraisal-district outline layer covers."""
    covered: set[str] = set()
    for sid, counties in LAYER_SOURCE_IDS.items():
        cfg = by_id.get(sid)
        if cfg is None or cfg.state != "TX" or counties == "TX_GAPS" or layer_qualifies(cfg):
            continue
        covered.update(counties if counties is not None else cfg.counties)
    stratmap = by_id.get("tx_txgio_stratmap_parcels")
    return tuple(sorted(c for c in (stratmap.counties if stratmap else ()) if c not in covered))


def _layer_sources() -> list[BoundarySource]:
    by_id = {c.source_id: c for c in enrichment_sources.all_sources()}
    out = []
    for sid, counties in LAYER_SOURCE_IDS.items():
        if counties == "TX_GAPS":
            counties = _tx_gap_counties(by_id)
        cfg = by_id.get(sid)
        if cfg is not None and not layer_qualifies(cfg):
            out.append(_from_layer(cfg, counties))
    return out


LAYER_SOURCES: tuple[BoundarySource, ...] = tuple(_layer_sources())

SOURCES: dict[str, BoundarySource] = {s.source_id: s for s in (FL_DOR, UT_UGRC, *LAYER_SOURCES)}


def authorize(src: BoundarySource, operation: str, *, county: str | None = None, today=None):
    kw = {"state": src.state, "county": county, "dataset": src.permission_dataset}
    if today is not None:
        kw["today"] = today
    return permissions.authorize(src.source_id, operation, **kw)


def readiness(src: BoundarySource, *, today=None) -> dict:
    """Whether a refresh may run, and every reason it may not. Nothing here
    makes a request."""
    reasons: list[str] = []
    approval = source_approvals.get(src.source_id)
    if approval is None:
        reasons.append("NOT_IN_APPROVAL_REGISTER")
    elif not any(d.startswith(src.source_id + " <- ") and "MAPPED" in d for d in approval.covered_datasets):
        reasons.append("DATASET_NOT_MAPPED")
    if src.enrichment is not None and layer_qualifies(src.enrichment):
        reasons.append("LAYER_" + layer_qualifies(src.enrichment))
    # A layer is requested (fetch); local shapefiles a person downloaded are
    # read (parse). Either way the result is stored.
    for op in (("parse", "store") if src.location == "files" else ("fetch", "store")):
        d = authorize(src, op, today=today)
        if not d.allowed:
            reasons.append(f"{op.upper()}_{d.reason_code}")
    if not src.join_configured:
        reasons.append(src.not_configured_reason.split(":", 1)[0] or "JOIN_NOT_CONFIGURED")
    if src.location not in ("files", "county_file") and not src.layer_url:
        reasons.append("NO_SOURCE_LOCATION_CONFIGURED")
    display = authorize(src, "display", today=today)
    return {"source_id": src.source_id, "runnable": not reasons, "reasons": reasons,
            "display_allowed": display.allowed, "display_reason": display.reason_code}


def attribution(source_id: str) -> dict:
    """What every surface showing this source's geometry carries: credit,
    licence, change notice, disclaimer and metadata (from the approval
    register - never retyped here)."""
    a = source_approvals.get(source_id)
    if a is None:
        return {}
    return {"credit": a.credit, "license_name": a.license_name, "license_url": a.license_url,
            "change_notice": a.change_notice, "disclaimer": a.disclaimer, "disclaimer_url": a.disclaimer_url,
            "metadata_url": a.metadata_url, "expected_refresh_cadence": a.expected_refresh_cadence}
