"""Texas lot sizes from appraisal-district parcel layers (owner, 2026-11-30:
"lets find the sizes there has to be property records and gis maps").

Seven counties outside StratMap, each read live 2026-11-30; every sampled
account matched exactly (the live check lives in the PR notes). Offline here:
the configs, the identifier rules on the sampled accounts, the size columns
and the permission records.
"""
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))

from harvesters.enrichment import parcels as P  # noqa: E402
from harvesters.enrichment import sources as S  # noqa: E402
from harvesters.governance import permissions as PERM  # noqa: E402

CFG = {c.source_id: c for c in S._ALL if c.source_id in S.TX_COUNTY_SIZE_SOURCE_IDS}


def test_seven_counties_none_on_stratmap():
    assert {c.counties[0] for c in CFG.values()} == {"Tarrant", "Hunt", "Harrison", "Grimes", "Bandera", "Smith", "Bowie"}
    assert not {c.counties[0] for c in CFG.values()} & set(S.TX_STRATMAP_COUNTY_ID)


def test_each_is_scoped_cleared_and_fill_blank_only():
    for sid, c in CFG.items():
        assert c.state == "TX" and c.row_id_column == "case_no" and c.row_source_ids == S.TX_CAD_ACCOUNT_ROW_SOURCES, sid
        assert c.fill_blank_only and c.centroid and c.columns_verified and c.publication_status == "APPROVED", sid
        assert P.enrichment_allowed(c)[0], sid
        for op in ("fetch", "enrich"):
            d = PERM.authorize(sid, op, state="TX")
            assert d.allowed and not d.documented, (sid, op)
        assert not PERM.authorize(sid, "redistribute", state="TX").allowed, sid


def test_sizes_are_the_layers_own_acreage_columns_or_a_labelled_outline_area():
    assert {sid: c.field_map.get("acreage") for sid, c in CFG.items()} == {
        "tx_tarrant_parcels": "LAND_ACRE", "tx_hunt_cad_parcels": "legal_acreage", "tx_harrison_cad_parcels": "legal_acreage",
        "tx_grimes_cad_parcels": "legal_acreage", "tx_bandera_cad_parcels": "legal_acreage", "tx_smith_parcels": None,
        "tx_bowie_parcels": "ACRES"}
    # Smith publishes only "Acres (Approximate)" computed by its GIS office: never mapped as acreage.
    assert CFG["tx_smith_parcels"].derived_lot_area and not any(c.derived_lot_area for s, c in CFG.items() if s != "tx_smith_parcels")
    for c in CFG.values():
        assert not {"owner_name"} & set(c.field_map)


def test_the_sampled_accounts_normalize_to_the_layer_ids():
    cases = {
        "tx_tarrant_parcels": ("07050127", "07050127"),          # leading zeros kept
        "tx_hunt_cad_parcels": ("114808", "114808"),
        "tx_harrison_cad_parcels": ("R000027871", "27871"),      # digits after the R, zeros dropped
        "tx_grimes_cad_parcels": ("R11720", "11720"),
        "tx_bandera_cad_parcels": ("180295", "180295"),
        "tx_smith_parcels": ("100000099300010000", "100000099300010000"),
        "tx_bowie_parcels": ("07980010500", "07980010500"),
    }
    for sid, (raw, key) in cases.items():
        assert P.normalize_id(raw, CFG[sid].id_rule) == key, sid
    # A mineral ('N') or personal-property ('P') account never meets a parcel.
    assert P.normalize_id("N000027871", CFG["tx_harrison_cad_parcels"].id_rule) is None


def test_queries_ask_for_numbers_where_the_layer_stores_numbers():
    url = P.query_urls(CFG["tx_harrison_cad_parcels"], "Harrison", ["R000027871", "R000025749"])[0]
    assert "prop_id+IN+%2825749%2C27871%29" in url or "prop_id IN (25749,27871)" in url
    url = P.query_urls(CFG["tx_tarrant_parcels"], "Tarrant", ["07050127"])[0]
    assert "07050127" in url and "outSR=4326" in url
