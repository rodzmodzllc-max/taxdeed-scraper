"""Six-state expansion (2026-09-30): MI, WY, SC, CO, WI activated on live-read
evidence and the owner's publication decision; WV and UT registered, gated.

Every fixture under tests/python/fixtures/expansion/ is SYNTHETIC: the live
column names and identifier shapes (read value-free by the evidence job),
never a live value.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(1, str(REPO / "scripts"))

from harvesters.governance import states  # noqa: E402
from harvesters.governance import county_source_registry as csr  # noqa: E402
from harvesters.governance import publication as pub  # noqa: E402
from harvesters.ledgers import ledgers_for_source_id  # noqa: E402
from harvesters.otc.adapters import arcgis as AG, expansion as EX  # noqa: E402
from harvesters.otc.adapters.tabular import TabularListAdapter  # noqa: E402
import harvest_expansion as HX  # noqa: E402
import sync_state_inventory as SY  # noqa: E402

FIX = REPO / "tests/python/fixtures/expansion"
T = datetime(2026, 9, 30, 12, tzinfo=timezone.utc)
NEW = {"MI", "WY", "SC", "CO", "WI", "MO", "OK", "PA", "MN", "TN", "AZ", "AL"}   # + the 2026-10-04 AVAILABLE expansion
FIXTURES = {
    "MI": {"mi_eaton_treasurer_sale": "mi_eaton_page.json", "mi_lenawee_tax_sale": "mi_lenawee_page.json"},
    "WY": {"wy_albany_tax_sale": "wy_albany_page.json"},
    "SC": {"sc_york_tax_sale": "sc_york_page.json"},
    "CO": {"co_morgan_county_held_certificates": "co_morgan.html"},
    "WI": {"wi_green_tax_deed_sales": "wi_green.html"},
}
AZ_HOSTS = {   # Arizona (2026-11-30, docs/arizona.md)
    "az_maricopa_state_cp_list": "https://treasurer.maricopa.gov/",
    "az_maricopa_tax_deeded_land": "https://www.maricopa.gov/",
    "az_navajo_back_tax_auction": "https://www.navajocountyaz.gov/",
}
HOSTS = {
    "mi_eaton_treasurer_sale": "https://services2.arcgis.com/c9l1e4fKpsCnqD7H/",
    "mi_lenawee_tax_sale": "https://services6.arcgis.com/mjEvhc9AE3ceAXtG/",
    "wy_albany_tax_sale": "https://services1.arcgis.com/EmwrhKkmuQhTATzU/",
    "sc_york_tax_sale": "https://services1.arcgis.com/2AGLxyiJoNiVHKwq/",
    "co_morgan_county_held_certificates": "https://morgancounty.colorado.gov/",
    "wi_green_tax_deed_sales": "https://www.greencountywi.org/",
}

# Five-state sprint (2026-10-01): the sources added on that sprint's evidence.
# AVAILABLE implementation sprint (2026-10-02): the held AVAILABLE sources.
AVAILABLE_HOSTS = {
    "mi_detroit_landbank_lots": "https://services2.arcgis.com/qvkbeam7Wirps6zC/",
    "mi_detroit_landbank_programs": "https://services2.arcgis.com/qvkbeam7Wirps6zC/",
    "mi_oceana_landbank": "https://oceana.mi.us/",
    "sc_horry_forfeited_land": "https://horrycountysc.gov/",
    "sc_georgetown_forfeited_land": "https://www.gtcountysc.gov/",
}
AVAILABLE_FIVE_HOSTS = {   # AVAILABLE expansion 2026-10-04 (docs/available-expansion-2026-10.md)
    "mo_stl_lra_inventory": "https://static.stlouis-mo.gov/open-data/SLDC/REAL-ESTATE/",
    "ok_oklahoma_county_owned": "https://docs.oklahomacounty.org/treasurer/",
    "pa_fayette_repository": "https://www.fayettecountypa.org/",   # the Repository Sale page; the newest dated file is followed (2026-10-26)
    "mn_ramsey_tax_forfeit": "https://maps.co.ramsey.mn.us/arcgis/rest/services/PRR/TaxForfeitLand_PublicData/",
    "tn_shelby_landbank": "https://public-sctn.epropertyplus.com",     # Tennessee 2026-10-08 (docs/tennessee-survey.md)
}
NEW_SOURCE_HOSTS = {   # new-sources sprint 2026-10-26 (owner decision; docs/new-sources-2026-10-26.md)
    "ok_pittsburg_county_owned": "https://oktaxrolls.com/county/",   # oktaxrolls.com county-owned lists (2026-12-10)
    "ok_garvin_county_owned": "https://oktaxrolls.com/county/",   # oktaxrolls.com county-owned lists (2026-12-10)
    "ok_leflore_county_owned": "https://oktaxrolls.com/county/",   # oktaxrolls.com county-owned lists (2026-12-10)
    "ok_ottawa_county_owned": "https://oktaxrolls.com/county/",   # oktaxrolls.com county-owned lists (2026-12-10)
    "ok_caddo_county_owned": "https://oktaxrolls.com/county/",   # oktaxrolls.com county-owned lists (2026-12-10)
    "ok_mayes_county_owned": "https://oktaxrolls.com/county/",   # oktaxrolls.com county-owned lists (2026-12-10)
    "ok_rogers_county_owned": "https://oktaxrolls.com/county/",   # oktaxrolls.com county-owned lists (2026-12-10)
    "mo_kc_landbank": "https://public-kclb.epropertyplus.com",
    "pa_pittsburgh_city_property": "https://public-pgh.epropertyplus.com",
    "mi_wayne_county_landbank": "https://public-wclb.epropertyplus.com",
    "mi_saginaw_landbank": "https://public-sclb.epropertyplus.com",
    "mi_calhoun_landbank": "https://public-cclb.epropertyplus.com",
    "sc_horry_tax_sale": "https://www.horrycountysc.gov/departments/treasurer/delinquent-tax/",
    "co_saguache_tax_sale": "https://services1.arcgis.com/zH7gQ37AKcpvTX6d/",
    "mn_hubbard_tfl_otc": "https://services.arcgis.com/auNjCUvKlkSqV04X/",
    "mn_stpaul_hra_properties": "https://services1.arcgis.com/9meaaHE3uiba0zr8/",
    "mn_wright_tax_forfeit": "https://services2.arcgis.com/CiQCvRGImIxsaFnM/",
    "wi_sauk_tax_foreclosure_otp": "https://gis.co.sauk.wi.us/arcgis/rest/services/Sauk/",  # added 2026-12-01
    "mn_hennepin_tax_forfeit": "https://public-hennepin.epropertyplus.com",  # added 2026-12-10
    "sc_greenville_forfeited_land": "https://www.greenvillecounty.org/",      # added 2026-12-10
    "az_lapaz_tax_deeded_land": "https://www.lapaz.gov/DocumentCenter/",      # second batch 2026-12-10
    "pa_erie_repository": "https://eriecountypa.gov/wp-content/uploads/",
    "pa_schuylkill_repository": "https://schuylkillcountytaxclaim.com/wp-content/uploads/",
    "mn_stlouis_settlement_sale": "https://www.stlouiscountymn.gov/",
    "mn_itasca_tax_forfeited_otc": "https://www.itascacountymn.gov/DocumentCenter/",
    "mn_itasca_emv_auction": "https://www.itascacountymn.gov/DocumentCenter/",
    "mn_crowwing_otc": "https://www.crowwing.gov/DocumentCenter/",
    "mi_tax_sale_info_auction": "https://www.tax-sale.info/",
    "mi_tax_sale_info_surplus": "https://www.tax-sale.info/",
    "la_nora_uncommitted": "https://data.nola.gov/",                          # big-county lists 2026-12-16
    "pa_philadelphia_lama_available": "https://services.arcgis.com/fLeGjb7u4uXqeF9q/",
    "pa_beaver_repository": "https://taxclaimvbx.beavercountypa.gov/",
    "pa_blair_repository": "https://www.blaircountypa.gov/",
    "pa_delaware_repository": "https://www.delcopa.gov/",
    "pa_venango_repository": "https://www.venangocountypa.gov/",
    "pa_elk_repository": "https://countyofelkpa.gov/",
    "co_weld_county_held_liens": "https://www.weld.gov/",
    "co_clear_creek_county_held_liens": "https://clearcreekcounty.us/",
    "mn_polk_tax_forfeited": "https://www.polkcountymn.gov/",
    "co_el_paso_county_held_liens": "https://epc-assets.elpasoco.com/",       # county sweep 2026-12-16
    "co_arapahoe_county_held_liens": "https://www.arapahoeco.gov/",
    "co_alamosa_county_held_liens": "https://www.alamosacounty.org/",
    "co_lake_county_held_certificates": "https://www.lakecountyco.com/",
    "az_greenlee_otc_liens": "https://greenlee.az.gov/",
    "pa_dauphin_repository": "https://www.dauphincounty.gov/",
    "pa_monroe_repository_auction": "https://www.monroecountypa.gov/",
    "pa_mercer_repository": "https://www.mercercountypa.gov/",
    "la_caddo_adjudicated_bids": "https://caddo.gov/",                       # new sources round 2026-12-27
    "mo_greene_post_third": "https://greenecountymo.gov/",
    "wi_manitowoc_tax_foreclosed": "https://manitowoccountywi.gov/",
    "wi_stcroix_tax_deed": "https://sccwi.gov/",
    "wi_wood_tax_deed_otc": "https://woodcountywi.gov/",
    "mo_jefferson_county_trustee": "https://www.jeffcomo.gov/",
    "mi_lake_county_landbank": "https://lakecountymi.gov/",
    "wi_waukesha_county_owned": "https://www.waukeshacounty.gov/",
}
FIVE_STATE_HOSTS = {
    "co_douglas_county_held_liens": "https://services.arcgis.com/seTexOicoRXDvRsJ/",
    "co_douglas_tax_sale_list": "https://services.arcgis.com/seTexOicoRXDvRsJ/",
    "co_morgan_treasurer_deed_auctions": "https://morgancounty.colorado.gov/",
    "wi_dane_tax_deed_auction": "https://treasurer.danecounty.gov/",
    "sc_oconee_tax_sale_list": "https://oconeesc.com/",
}


def run(state: str, tmp_path: Path) -> dict:
    args = ["--state", state, "--out-dir", str(tmp_path)]
    for sid, name in FIXTURES[state].items():
        args += ["--fixture", f"{sid}={FIX / name}"]
    assert HX.main(args) == 0
    st = state.lower()
    return {
        "rows": json.loads((tmp_path / f"{st}_properties_rows.json").read_text()),
        "status": json.loads((tmp_path / f"harvest_{st}_status.json").read_text()),
    }


def units(status) -> dict:
    entries = status.get("counties") if isinstance(status, dict) else status
    if isinstance(entries, dict):
        return {k: v["status"] for k, v in entries.items()}
    return {e["county"]: e["status"] for e in entries}


# ==================== 1. states ====================

def test_s01_five_states_are_production_and_activated_two_stay_gated():
    assert NEW <= states.PRODUCTION_STATES
    for code in NEW:
        cfg = states.get_state(code)
        assert cfg.production and states.is_activated(code) and states.activation_blockers(code) == [], code
    # WV: the Auditor's statewide list needs a client-script flow no parser reads, and its
    # terms grant no reuse right. UT: no current inventory until the May 2027 sale.
    for code in ("WV", "UT"):
        assert code in states.supported_states() and not states.is_activated(code)
        assert code not in states.PRODUCTION_STATES and states.activation_blockers(code), code
    # The earlier gated states are untouched.
    for code in ("AR",):   # AZ activated 2026-11-30 (docs/arizona.md), AL 2026-12-07 (docs/alabama.md)
        assert not states.is_activated(code)


# ==================== 2. registry / governance ====================

def test_r01_one_production_row_per_source_with_the_owner_decision():
    rows = [r for r in csr.load_registry() if r.state in NEW and r.source_id in EX.SIX_STATE_SOURCE_IDS]
    assert sorted(r.source_id for r in rows) == sorted(HOSTS) == sorted(EX.SIX_STATE_SOURCE_IDS)
    for r in rows:
        assert r.is_production and r.runnable and r.governance_status == "APPROVED", r.source_id
        assert pub.effective_publication(r) == "APPROVED" and pub.publication_problems(r) == []
        assert "No explicit reuse licence" in r.restrictions and "owner on 2026-09-30" in r.restrictions
        assert r.publishing_unit == "COUNTY" and r.source_authority == "GOVERNMENT_DIRECT"
        assert r.ledger_set == {l.value for l in ledgers_for_source_id(r.source_id)}
        assert (r.document_url or r.canonical_url).startswith(HOSTS[r.source_id]) or r.canonical_url.startswith("https://www.arcgis.com/home/item.html?id=")
    assert csr.validate_registry(csr.load_registry()) == []


def test_r02_every_config_is_column_verified_and_pinned_to_its_host():
    for st, srcs in EX.SOURCES.items():
        assert st in NEW | {"LA"}      # LA: New Orleans (2026-12-16); its page is la.html, hand-kept
        for src in srcs:
            cfg = src.config
            assert cfg.columns_verified and cfg.state == st
            url = getattr(cfg, "layer_url", None) or src.url
            assert url.startswith({**HOSTS, **FIVE_STATE_HOSTS, **AVAILABLE_HOSTS, **AVAILABLE_FIVE_HOSTS, **NEW_SOURCE_HOSTS, **AZ_HOSTS, "al_ador_transcripts": "https://www.revenue.alabama.gov/"}[cfg.source_id]), (cfg.source_id, url)
    # Certificates only where the county itself publishes certificates.
    kinds = {src.config.source_id: src.config.record_source for srcs in EX.SOURCES.values() for src in srcs}
    certs = {"co_morgan_county_held_certificates", "co_douglas_county_held_liens", "az_maricopa_state_cp_list",
             "co_weld_county_held_liens", "co_clear_creek_county_held_liens",
             "co_el_paso_county_held_liens", "co_arapahoe_county_held_liens", "co_alamosa_county_held_liens",
             "co_lake_county_held_certificates", "az_greenlee_otc_liens"}   # + 2026-12-16
    assert {kinds[k] for k in certs} == {"certificate"}
    # AVAILABLE only where the source itself offers government-held property (the AVAILABLE sprint's sources).
    available = EX.AVAILABLE_SPRINT_SOURCE_IDS | EX.AVAILABLE_FIVE_SOURCE_IDS | EX.TN_SOURCE_IDS | {"az_maricopa_tax_deeded_land", "al_ador_transcripts"}
    assert {kinds[k] for k in available} == {"laft"}
    assert {v for k, v in kinds.items() if k not in certs | available | EX.NEW_SOURCE_IDS} == {"auction"}
    assert set(NEW_SOURCE_HOSTS) == set(EX.NEW_SOURCE_IDS)


# ==================== 3. adapters through the runner ====================

def test_a01_michigan_layers_parse_and_eaton_sold_flag_closes_only_that_row(tmp_path):
    out = run("MI", tmp_path)
    assert units(out["status"]) == {"Eaton": "COMPLETE", "Lenawee": "COMPLETE"}
    rows = {r["case_no"]: r for r in out["rows"]}
    assert len(rows) == 4 and all(r["source"] == "auction" and r["ledger_type"] == "auctions" for r in rows.values())
    sold = [r for r in rows.values() if r.get("inventory_status_raw") == "Sold: Yes"]
    assert len(sold) == 1 and sold[0]["status"] == "closed"
    # The flag closes the listing; it is not a published price or buyer.
    assert sold[0].get("result_amount") is None and "result_party" not in sold[0]
    for r in rows.values():
        assert r["min_bid"] == r["bid"] and r["url_auction_kind"] == "county"
        assert r["parcel"] == r["case_no"]                     # the published identifier, verbatim


def test_a02_wyoming_and_south_carolina_carry_only_published_fields(tmp_path):
    wy = run("WY", tmp_path / "wy")["rows"]
    assert len(wy) == 1 and wy[0]["case_no"] == "R0001234" and wy[0]["parcel"] == "12345678900000"
    assert wy[0]["market"] == 188000.0 and wy[0]["owner_name"] and wy[0]["tax_year"] == "2025"
    sc = run("SC", tmp_path / "sc")["rows"]
    assert len(sc) == 2
    # Coordinates are the centroid of York's own parcel polygon (the layer's Latitude /
    # Longitude attributes are empty); a feature without geometry gets none.
    geo = [r for r in sc if r.get("latitude") is not None]
    assert len(geo) == 1 and abs(geo[0]["latitude"] - 34.985) < 1e-6 and abs(geo[0]["longitude"] + 81.245) < 1e-6
    assert "derived" in geo[0]["otc_provenance"]["coordinates"]
    # York's CAMA columns, as published; zero is "not published", never a value.
    by = {r["case_no"]: r for r in sc}
    assert by["1234567890"]["market"] == 152000 and by["1234567890"]["land_value"] == 30000
    assert by["1234567890"]["improvement_value"] == 122000 and by["1234567890"]["assessed"] == 6080
    assert "improvement_value" not in by["1234567891"]
    # York's SOLD column is a web-display switch ("Hide On Public Site"), never an outcome.
    assert all(r["status"] == "active" for r in sc)
    # York publishes no amount: nothing is invented.
    assert all(not r.get("min_bid") and r.get("purchase_amount") is None for r in sc)


def test_a03_colorado_certificates_keep_the_published_purchase_amount_and_as_of_date(tmp_path):
    rows = run("CO", tmp_path)["rows"]
    assert len(rows) == 2
    for r in rows:
        assert r["source"] == "certificate" and r["certificate_no"] == r["case_no"]
        assert r["purchase_amount_kind"] == "FIXED_PURCHASE_PRICE" and r["purchase_amount"] > 0
        assert r["list_as_of"] == "2026-10-31" and r["parcel"].startswith("R")


def test_a04_wisconsin_current_empty_statement_and_previous_published_sales(tmp_path):
    out = run("WI", tmp_path)
    assert units(out["status"]) == {"Green": "COMPLETE"}
    rows = out["rows"]
    # Every Previous Sales row is a past listing: closed. A result only where the county
    # published a Sale Price; the row with a blank price stays closed with NO result.
    assert len(rows) == 3 and all(r["status"] == "closed" for r in rows)
    priced = [r for r in rows if r.get("result_amount")]
    assert len(priced) == 2 and all(r["result_date"] == r["sale_date"] for r in priced)
    blank = [r for r in rows if not r.get("result_amount")]
    assert len(blank) == 1 and "result_date" not in blank[0] and not blank[0].get("purchase_path_type")
    assert all(r["address"] != "N/A" for r in rows)                 # a "N/A" cell is no value
    # The current table alone: the county's own "no current sales" statement -> EMPTY.
    html = (FIX / "wi_green.html").read_text()
    a = TabularListAdapter(EX.WI_GREEN_CURRENT)
    assert a.parse_html_table(html, retrieved_at=T) == [] and a.empty_statement


# ==================== 4. failures ====================

def test_f01_error_payload_transport_failure_and_missing_table_are_failed_never_empty():
    # Albany WY's list is superseded (2026-10-26: never requested live), so a live ArcGIS source stands in.
    arc = next(s for s in EX.SOURCES["SC"] if s.kind == "arcgis")
    status, recs, cat, _, _ = HX.run_source(arc, lambda url: {"error": {"code": 500, "message": "x"}}, None, retrieved_at=T)
    assert status == "FAILED" and recs == []

    def boom(url):
        raise OSError("reset")
    status, _, cat, _, _ = HX.run_source(arc, boom, None, retrieved_at=T)
    assert status == "FAILED" and cat == "TRANSPORT_CONNECTION"
    tab = next(s for s in EX.SOURCES["CO"])
    status, _, cat, _, _ = HX.run_source(tab, None, lambda url: "<html><p>moved</p></html>", retrieved_at=T)
    assert (status, cat) == ("FAILED", "PARSE_NO_TABLE")
    status, _, cat, _, _ = HX.run_source(tab, None, boom, retrieved_at=T)
    assert (status, cat) == ("FAILED", "TRANSPORT_CONNECTION")


def test_f02_duplicate_identifiers_keep_the_first_listing():
    tab = next(s for s in EX.SOURCES["CO"])
    _, recs, _, _, _ = HX.run_source(tab, None, None, retrieved_at=T, fixture=str(FIX / "co_morgan.html"))
    out, dropped = HX.dedupe(recs + recs[:1])
    assert dropped == 1 and [r.case_no for r in out] == [r.case_no for r in recs]
    # Across ArcGIS pages a repeated identifier means unstable paging: FAILED, not deduped.
    cfg = EX.WY_ALBANY
    page = json.loads((FIX / "wy_albany_page.json").read_text())
    pages = [dict(page, exceededTransferLimit=True), dict(page, exceededTransferLimit=False)]
    res = AG.fetch_all(cfg, lambda url: pages.pop(0), retrieved_at=T)
    assert res.outcome == "FAILED" and res.error_category == "PARSE_FORMAT_CHANGE"


# ==================== 5. gates ====================

def test_g01_a_gated_state_is_refused_before_any_request(capsys):
    assert HX.gate("WV") and HX.gate("UT")
    assert HX.main(["--state", "WV"]) == 2
    assert "0 requests made" in capsys.readouterr().out
    for st in NEW:
        assert HX.gate(st) == [], st


def test_g02_a_missing_or_demoted_registry_row_blocks_the_state(tmp_path):
    rows = csr.load_registry()
    reg = tmp_path / "reg.csv"
    import csv
    with open(csr.REGISTRY_PATH, newline="", encoding="utf-8") as fh:
        data = list(csv.DictReader(fh))
    for d in data:
        if d["source_id"] == "sc_york_tax_sale":
            d["verification_status"] = "SEARCH_EVIDENCE_ONLY"
    with open(reg, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=csr.EXTENDED_COLUMNS)
        w.writeheader()
        w.writerows(data)
    assert any("sc_york_tax_sale" in p for p in HX.gate("SC", reg))
    assert rows  # the committed registry is untouched


def test_g03_sync_plan_stamps_publication_and_ledger_and_skips_unread_units(tmp_path):
    out = run("MI", tmp_path)
    reg = SY.registry_rows("MI")
    sent, counts = SY.plan("MI", out["rows"], reg, {"Eaton": "COMPLETE", "Lenawee": "FAILED"})
    assert counts["upsert"] == 2 and counts["skipped_unit_not_read"] == 2
    assert all(r["publication_status"] == "APPROVED" and r["ledger_type"] == "auctions" for r in sent)
    assert {r["harvester_source"] for r in sent} == {"mi_eaton_treasurer_sale"}
    co = run("CO", tmp_path / "co")["rows"]
    sent, _ = SY.plan("CO", co, SY.registry_rows("CO"), {"Morgan": "COMPLETE"})
    assert {r["ledger_type"] for r in sent} == {"lien"}
    with pytest.raises(ValueError, match="not activated"):
        SY.plan("WV", [], {}, {})
    # A row claiming a source that is not its state's production row is refused outright.
    bad = [dict(out["rows"][0], source_id="tx_lgbs")]
    with pytest.raises(ValueError, match="not a production"):
        SY.plan("MI", bad, reg, {"Eaton": "COMPLETE"})


# ==================== 6. the frontend follows the backend ====================

def test_u01_each_new_state_has_a_page_basemap_and_state_tables():
    import re
    app = (REPO / "public/app.js").read_text(encoding="utf-8")
    meta = re.search(r"const STATE_META = \{(.*?)\n\};", app, re.S).group(1)
    for code in NEW:
        page = re.search(r'%s: \{ name: "[A-Za-z ]+", page: "([a-z]+\.html)"' % code, meta).group(1)
        assert (REPO / "public" / page).exists() and (REPO / page).exists(), page
        html = (REPO / "public" / page).read_text(encoding="utf-8")
        assert f'data-state="{code}"' in html
        svg = f"{code.lower()}-counties.svg"
        assert (REPO / "public" / svg).exists()
        for mod in ("public/explore.js", "public/satellite-map.js"):
            assert re.search(r"\b%s:\s*\{" % code, (REPO / mod).read_text(encoding="utf-8")), (mod, code)
        assert f'"{page}"' in (REPO / "public/sw.js").read_text(encoding="utf-8") or f"/{page}" in (REPO / "public/sw.js").read_text(encoding="utf-8")
    cents = json.loads((REPO / "public/county-centroids.json").read_text())
    for code, county in (("MI", "Eaton"), ("MI", "Lenawee"), ("WY", "Albany"), ("SC", "York"), ("CO", "Morgan"), ("WI", "Green")):
        assert county in cents[code], (code, county)


# ==================== 7. statewide enrichment (FDOR equivalent) ====================

def test_e01_colorado_statewide_parcels_match_on_county_and_account_only():
    from harvesters.enrichment import parcels as P
    from harvesters.enrichment.sources import for_state
    import enrich_statewide_parcels as EN
    cfg = for_state("CO")
    assert cfg.source_id == "co_oit_public_parcels" and cfg.id_field == "account" and cfg.county_field == "countyName"
    assert P.enrichment_allowed(cfg)[0] and cfg.centroid
    assert "resale" in cfg.licence.lower()                    # the source's own restriction stays on record
    rows = [{"id": "a", "county": "Morgan", "parcel": "R012345", "field_provenance": None},
            {"id": "b", "county": "Morgan", "parcel": "R999999", "field_provenance": None, "owner_name": "SYNTHETIC TWO"}]
    ring = [[-103.80, 40.25], [-103.79, 40.25], [-103.79, 40.26], [-103.80, 40.26], [-103.80, 40.25]]
    feature = {"attributes": {"account": "R012345", "countyName": "MORGAN", "owner": "SYNTHETIC ONE", "situsAdd": "1 SYNTHETIC RD",
                              "legalDesc": "SYNTHETIC", "landAcres": 2.5, "landUseDsc": "RESIDENTIAL", "apprValTot": "150000",
                              "asedValTot": "10500"}, "geometry": {"rings": [ring]}}
    # A second feature with the unmatched row's OWNER NAME must never attach: matching is by id only.
    decoy = {"attributes": {"account": "R000001", "countyName": "MORGAN", "owner": "SYNTHETIC TWO"}}
    written, urls = {}, []

    def fetch(url):
        urls.append(url)
        return {"features": [feature, decoy]}
    report = EN.run("CO", rows, fetch, write=lambda i, f: written.setdefault(i, f), recorded_at="2026-09-30T12:00:00Z")
    assert report["matched"] == 1 and report["unmatched"] == 1 and set(written) == {"a"}
    f = written["a"]
    assert f["market"] == 150000 and f["taxable_value"] == 10500 and f["acreage"] == 2.5
    assert 40.25 < f["latitude"] < 40.26 and -103.80 < f["longitude"] < -103.79
    prov = f["field_provenance"]["market"]
    assert prov["source"] == "statewide_parcel" and prov["matched_parcel_id"] == "R012345" and prov["matched_id_field"] == "account"
    assert "UPPER(countyName) = 'MORGAN'" in urllib_unquote(urls[0])


def urllib_unquote(u):
    from urllib.parse import unquote_plus
    return unquote_plus(u)


def test_e02_utah_is_registered_but_its_state_is_not_activated(capsys):
    import enrich_statewide_parcels as EN
    from harvesters.enrichment.sources import for_state
    assert for_state("UT").licence.startswith("CC BY 4.0")
    assert EN.main(["--state", "UT"]) == 0 and "not activated" in capsys.readouterr().out
    # Nothing is fetched for a state without a cleared source.
    assert EN.run("MI", [{"id": "x", "county": "Eaton", "parcel": "1"}], lambda u: pytest.fail("fetched"),
                  recorded_at="2026-09-30T12:00:00Z")["skipped"]


# ==================== 8. lifecycle and acquisition ====================

def test_l01_absence_closes_only_after_a_complete_or_empty_read():
    stored = [{"id": "1", "state": "MI", "source": "auction", "county": "Eaton", "case_no": "A", "status": "active", "harvester_source": "mi_eaton_treasurer_sale"},
              {"id": "2", "state": "MI", "source": "auction", "county": "Eaton", "case_no": "B", "status": "active", "harvester_source": "mi_eaton_treasurer_sale"},
              {"id": "3", "state": "MI", "source": "auction", "county": "Lenawee", "case_no": "C", "status": "active", "harvester_source": "mi_lenawee_tax_sale"},
              {"id": "4", "state": "FL", "source": "auction", "county": "Eaton", "case_no": "Z", "status": "active", "harvester_source": "fl_realauction"}]
    harvested = [{"state": "MI", "source": "auction", "county": "Eaton", "case_no": "A"}]
    ids = {"mi_eaton_treasurer_sale", "mi_lenawee_tax_sale"}
    closes = SY.plan_close("MI", harvested, stored, {"Eaton": "COMPLETE", "Lenawee": "FAILED"}, ids)
    assert [{k: c[k] for k in ("id", "status")} for c in closes] == [{"id": "2", "status": "closed"}]   # never 'sold'; Lenawee (FAILED) and FL untouched
    assert all(c["delisted_at"] for c in closes) and set(closes[0]) == {"id", "status", "delisted_at"}
    assert [(c["id"], c["status"]) for c in SY.plan_close("MI", [], stored, {"Eaton": "EMPTY"}, ids)] == [("1", "closed"), ("2", "closed")]
    assert SY.plan_close("MI", [], stored, {"Eaton": "INCOMPLETE"}, ids) == []


def test_l02_verified_acquisition_paths_attach_only_to_active_rows(tmp_path):
    co = run("CO", tmp_path / "co")["rows"]
    assert all(r["purchase_path_type"] == "quoted_amount" and r["otc_provenance"]["acquisition"]["office"] == "Morgan County Treasurer"
               for r in co)
    assert all(r.get("purchase_url") is None for r in co)        # the list page is never a purchase link
    wi = run("WI", tmp_path / "wi")["rows"]
    assert all(r["status"] == "closed" and not r.get("purchase_path_type") for r in wi)   # completed sales: no path
    active = [dict(wi[0], status="active")]
    rows, n = HX.attach_purchase_paths("WI", active, harvest_date="2026-09-30")
    assert n == 1 and rows[0]["purchase_path_type"] == "application_download"
    assert rows[0]["purchase_url"] == "https://www.greencountywi.org/DocumentCenter/View/2103/Tax-Deed-Bid-Form"
    # MI (five-state sprint, 2026-10-01): verified county process text -> a path on ACTIVE rows only.
    mi = run("MI", tmp_path / "mi")["rows"]
    assert not any(r.get("purchase_path_type") for r in mi if r["status"] != "active")
    eaton = [r for r in mi if r["source_id"] == "mi_eaton_treasurer_sale" and r["status"] == "active"]
    assert eaton and all(r["purchase_path_type"] == "in_person" and r["otc_provenance"]["acquisition"]["address"].startswith("Eaton County Governmental Complex")
                         for r in eaton)
    # WY: no verified acquisition text (its list is for a sale that is over) -> no path.
    wy = run("WY", tmp_path / "wy")["rows"]
    assert not any(r.get("purchase_path_type") for r in wy)


# ==================== 9. workflow ====================

def test_w01_expansion_job_is_a_matrix_in_the_existing_slot_and_touches_no_schedule():
    import yaml
    wf = yaml.safe_load((REPO / ".github/workflows/harvest-and-sync.yml").read_text(encoding="utf-8"))
    job = wf["jobs"]["expansion"]
    assert job["strategy"]["matrix"]["state"] == ["MI", "WY", "SC", "CO", "WI", "MO", "OK", "PA", "MN", "TN", "AZ", "AL", "LA"] and job["strategy"]["fail-fast"] is False
    assert "github.event.schedule == '37 11 * * *'" in job["if"] and "'expansion'" in job["if"]
    runs = " ".join(s.get("run", "") for s in job["steps"])
    assert "harvest_expansion.py" in runs and "--close-absent" in runs and "enrich_statewide_parcels.py" in runs
    assert "texas" not in runs.lower() and "lgbs" not in runs.lower()
    on = wf.get("on") or wf.get(True)
    assert on["schedule"] == [{"cron": "13 10 * * *"}, {"cron": "13 4 * * *"}, {"cron": "37 11 * * *"}, {"cron": "37 3 * * *"}]
    assert "expansion" in on["workflow_dispatch"]["inputs"]["job"]["options"]


def test_a05_an_amount_of_unstated_kind_is_never_a_minimum_bid(tmp_path):
    # Albany WY publishes a bare "Total": it keeps its kind and is never written to min_bid.
    wy = run("WY", tmp_path)["rows"]
    assert all(r["min_bid"] is None and r["purchase_amount_kind"] == "PUBLISHED_AMOUNT_KIND_UNSPECIFIED" and r["purchase_amount"] > 0 for r in wy)
    # Opening bids (MI) are the auction's own column and carry no purchase-amount fields.
    mi = run("MI", tmp_path / "mi")["rows"]
    assert all(r["min_bid"] > 0 and "purchase_amount" not in r for r in mi)
    app = (REPO / "public/app.js").read_text(encoding="utf-8")
    # 2026-10-05: one label function on every surface; Michigan county lists' column is an opening bid.
    # 2026-11-03 (audit F104): Tax-Sale.info's Michigan catalogs publish a "Minimum Bid" column, so that
    # source joins LGBS as a minimum-bid source; the county lists (Lenawee / Eaton) stay opening bids.
    assert "function auctionBidLabel(p, titleCase)" in app and 'var MINIMUM_BID_SOURCES = ["tx_lgbs", "mi_tax_sale_info_auction"];' in app
    assert "Published amount (kind not stated)" in app


def test_l03_every_row_states_its_path_so_a_closed_listing_sheds_one(tmp_path):
    rows = run("WI", tmp_path)["rows"]
    for r in rows:
        for k in ("purchase_path_type", "purchase_path_scope", "purchase_path_evidence", "purchase_path_observed_on"):
            assert k in r and r[k] is None, k            # sent as NULL on a closed listing
        assert r["purchase_url"] is None and r["purchase_url_kind"] is None
    # The sync never prints PostgREST's `details` (it can echo a row) to the public log.
    src = (REPO / "scripts/sync_state_inventory.py").read_text(encoding="utf-8")
    assert "details" in src and "err.get('message')" in src and "err.get('details')" not in src


def test_e03_a_harvest_placeholder_address_is_blank_for_enrichment_a_real_one_is_not():
    import enrich_statewide_parcels as EN
    assert EN.blank_for({"address": "Parcel R012345", "parcel": "R012345"}, "address")
    assert EN.blank_for({"address": "Case 2023-00123", "case_no": "2023-00123"}, "address")
    assert not EN.blank_for({"address": "1 REAL ST", "parcel": "R012345"}, "address")
    assert not EN.blank_for({"owner_name": "Parcel R012345", "parcel": "R012345"}, "owner_name")
