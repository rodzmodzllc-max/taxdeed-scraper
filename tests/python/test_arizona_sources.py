"""Arizona (owner, 2026-11-30: "add arizona"; docs/arizona.md).

Three county sources read live on 2026-11-30, configured in
harvesters/otc/adapters/expansion.py (AZ_*):
  * Maricopa County Treasurer's available State CP list (LIENS & CERTIFICATES),
    a CSV the Treasurer's Blazor page builds in the browser (browser_csv);
  * Maricopa County's unsold tax-deeded land list (AVAILABLE, a PDF table);
  * Navajo County's back-tax land auction list (AUCTIONS, a PDF printed as lines).
Fixtures carry the LIVE column names / line shapes with synthetic values.
"""
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(REPO / "scripts"))

from harvesters.governance import permissions as P  # noqa: E402
from harvesters.governance import states  # noqa: E402
from harvesters.governance.county_source_registry import load_registry  # noqa: E402
from harvesters.otc.adapters import expansion as EX  # noqa: E402
from harvesters.otc.adapters.tabular import TabularListAdapter  # noqa: E402
import harvest_expansion as H  # noqa: E402

FIX = REPO / "tests" / "python" / "fixtures" / "arizona"
NOW = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)
AZ_IDS = {"az_maricopa_state_cp_list", "az_maricopa_tax_deeded_land", "az_navajo_back_tax_auction"}


def _source(sid):
    return next(s for s in EX.SOURCES["AZ"] if s.config.source_id == sid)


def test_arizona_is_a_production_state_with_three_sources():
    assert "AZ" in states.PRODUCTION_STATES and states.is_activated("AZ")
    # + La Paz County's tax-deeded land (2026-12-10; tests/python/test_new_county_lists_2026_12_10_b.py).
    assert {s.config.source_id for s in EX.SOURCES["AZ"]} - {"az_lapaz_tax_deeded_land", "az_greenlee_otc_liens"} == AZ_IDS == set(EX.AZ_SOURCE_IDS)
    assert {s.kind for s in EX.SOURCES["AZ"]} == {"browser_csv", "pdf_table", "pdf_text_lines", "linked_document"}


def test_state_cp_list_reads_certificates_never_the_owner():
    status, recs, *_ = H.run_source(_source("az_maricopa_state_cp_list"), None, None, retrieved_at=NOW,
                                    fixture=str(FIX / "maricopa_state_cp.csv"))
    assert status == "COMPLETE" and len(recs) == 3
    rows = [r.to_properties_row() for r in recs]
    assert {r["source"] for r in rows} == {"certificate"}
    assert [r["case_no"] for r in rows] == ["22000001", "23000002", "2100003"]
    assert rows[0]["certificate_no"] == "22000001" and rows[0]["parcel"] == "10100001A"
    assert rows[0]["address"] == "100 S EXAMPLE DR"
    # "SITUS NOT AVAILABLE" is the source's no-value token, never an address.
    assert "SITUS" not in (rows[2]["address"] or "")
    assert rows[0]["purchase_amount"] == 19.63 and rows[0]["purchase_amount_kind"] == "PUBLISHED_AMOUNT_KIND_UNSPECIFIED"
    blob = repr(rows)
    assert "SYNTHETIC OWNER" not in blob and "FAKE MAILING" not in blob


def test_state_cp_list_without_its_columns_is_not_a_read(tmp_path):
    f = tmp_path / "other.csv"
    f.write_text("Parcel Number,Year,Certificate Number\n10100001A,2022,22000001\n", encoding="utf-8")
    status, recs, *_ = H.run_source(_source("az_maricopa_state_cp_list"), None, None, retrieved_at=NOW, fixture=str(f))
    assert status == "FAILED" and recs == []


def test_unsold_tax_deeded_land_table():
    # The live PDF table: a title row, a header split over two rows, then one row per parcel.
    rows = [
        ["LIST OF PARCELS CURRENTLY HELD BY STATE BY TAX DEED and eligible for sale 10-05-2026"] + [""] * 8,
        ["PARCEL\nNUMBER", "YEAR\nFORECLOSE\nDONE", "PREVIOUS OWNER", "PROPERTY DESCRIPTION", "BASE TAX", "INTEREST/FEES",
         "TOTAL TAX AT\nCONVEYANCE TO", "TOTAL COST TO", "TOTAL DUE AT\nCONVEYANCE TO"],
        ["", "", "", "", "", "", "STATE", "FORECLOSE", "STATE"],
        ["100-00-001C", "2021", "SYNTHETIC OWNER", "SEC 1 T1N R1E SYNTHETIC", "$1.00", "$2.00", "$3.00", "$4.00", "$7.00"],
        ["100-00-002", "2021", "SYNTHETIC OWNER", "SEC 2 T1N R1E SYNTHETIC", "$1.00", "$2.00", "$3.00", "$4.00", "$1,824.05"],
    ]
    recs = TabularListAdapter(EX.AZ_MARICOPA_TAX_DEEDED).parse_rows(rows, retrieved_at=NOW)
    out = [r.to_properties_row() for r in recs]
    assert [r["parcel"] for r in out] == ["100-00-001C", "100-00-002"]
    assert out[1]["purchase_amount"] == 1824.05
    assert out[0]["purchase_amount_kind"] == "PUBLISHED_AMOUNT_KIND_UNSPECIFIED"
    assert out[0]["inventory_type"] == "POST_SALE" and out[0]["source"] == "laft"
    assert "SYNTHETIC OWNER" not in repr(out)


def test_navajo_lines_take_the_apn_and_the_minimum_due_only():
    rx = re.compile(EX.AZ_NAVAJO_BACK_TAX.line_pattern)
    lines = [
        "105-11-079 SYNTHETIC OWNER RANCHO #14 LOT 100 $741.12",
        "104-23-004F Synthetic Owner FOR 2010 ROLL $408.84",
        "104-23-004 FOR08ROLL OUT OF 104-23-004A",          # a legal-description continuation: not a row
        "SECTION 23,T20N,R20E:E2 SE4 NW4 SE4 OUT OF",
        "PARCEL # Previous Owner Legal Description Minimum Due Notes",
    ]
    cells = [list(m.groups()) for m in (rx.fullmatch(x) for x in lines) if m]
    assert cells == [["105-11-079", "741.12"], ["104-23-004F", "408.84"]]
    recs = TabularListAdapter(EX.AZ_NAVAJO_BACK_TAX).parse_rows([list(EX.AZ_NAVAJO_BACK_TAX.line_columns)] + cells,
                                                               retrieved_at=NOW)
    out = [r.to_properties_row() for r in recs]
    assert [r["parcel"] for r in out] == ["105-11-079", "104-23-004F"]
    assert out[0]["min_bid"] == 741.12 and out[0]["sale_date"] == "2027-01-25" and out[0]["source"] == "auction"


def test_registry_rows_are_production_and_approved():
    reg = {r.source_id: r for r in load_registry() if r.state == "AZ" and r.source_id in AZ_IDS}
    assert set(reg) == AZ_IDS
    for r in reg.values():
        assert getattr(r.verification_status, "value", r.verification_status) == "PRODUCTION_VERIFIED"
        assert getattr(r.publication_status, "value", r.publication_status) == "APPROVED"
    assert getattr(reg["az_maricopa_state_cp_list"].access_method, "value", reg["az_maricopa_state_cp_list"].access_method) == "HEADLESS_BROWSER"


def test_permissions_are_interim_and_never_redistribution():
    for sid in AZ_IDS:
        for op in ("fetch", "parse", "store", "display", "link"):
            d = P.authorize(sid, op, state="AZ")
            assert d.allowed, (sid, op)
            assert not d.documented
        assert not P.authorize(sid, "redistribute", state="AZ").allowed


def test_the_lien_sale_platform_is_never_configured():
    # The counties' February lien sales run on RealAuction, which refused automated collection.
    for s in EX.SOURCES["AZ"]:
        assert "arizonataxsale" not in (s.url + (s.config.list_url or "")).lower()
