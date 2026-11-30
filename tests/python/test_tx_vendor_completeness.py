"""PBFCM / MVBA read completeness (2026-11-30).

Production's county_source_registry showed tx_mvba / tx_pbfcm counties stuck
at INCOMPLETE with no error category ("reason not recorded" on the admin
panel), and roster counties never attempted. Reading the live documents
locally showed the causes; each test below is a synthetic table of the
same SHAPE (no real name, address or account), no network:

* one list entry drawn over several table rows (bid / adjudged value /
  account on the rows under the item number - Harris Pct 4, Brazoria,
  Calhoun);
* a data row wrapped onto the next page taken for a header (Chambers);
* several-property packages ('Accounts #R1 and #R2' - Grimes, Bandera,
  Nacogdoches, Chambers resale) counted as unread;
* a tax year read as an account ('Judgment Through Tax Year: 2025');
* columns drawn one off (Brazoria);
* headers 'Property Number' (Hunt) / 'GEO CODE' (Donley, Hall);
* 'Texas.R00907' / 'R847' trailing accounts (Haskell, Dawson),
  'ACCOUNTT NUMBER' (Smith), '***** PULLED *****' (Trinity);
* INCOMPLETE units carried no error_category; roster counties a vendor
  stopped listing were never attempted again.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "harvesters"))

from harvesters import texas_vendors as V  # noqa: E402
from harvesters import tx_sale_tables as T  # noqa: E402

HARRIS_HEAD = ["", "Cause No:\nCourt No:\nJudgment Date:", "Style of Case:",
               "Legal Description:\nProperty Address:", "Adjudged\nValue:", "Estimated\nMinimum:", "Account #\nAccount"]
SALE_HEAD = ["TRACT", "SUIT #", "STYLE", "PROPERTY DESCRIPTION, APPROXIMATE ADDRESS, ACCT #", "MIN BID"]
CASE_HEAD = ["Case No.", "Legal Description/Address (if available)", "Estimated\nMinimum Bid"]


# --- entries drawn over several rows --------------------------------------------

def test_bid_on_the_row_under_the_entry_joins_it():
    r = T.read_tables([[HARRIS_HEAD,
                        ["1.", "202500001\n151st\n1-Jan-26", "Synth County vs\nSynth Owner", "Lot 1 Block 2\n100 Synth St", "", "", "0421420000196"],
                        ["", "", "", "", "$120,284.00", "$42,537.10", ""],
                        ["2.", "202500002\n11th\n2-Feb-26", "Synth County vs\nOther", "Lot 3 Block 4\n200 Synth St", "$90,000.00", "$5,000.00", "1065610000012"]]])
    assert [x.account for x in r.rows] == ["0421420000196", "1065610000012"]
    assert r.rows[0].min_bid == 42537.10 and r.rows[0].value == 120284.0 and r.rows[0].cause == "202500001"
    assert r.skipped_no_account == 0


def test_account_and_bid_under_an_entry_that_has_neither_join_it():
    r = T.read_tables([[HARRIS_HEAD,
                        ["6.", "202500003\n295th\n1-Jan-26", "Synth County vs\nOwner", "Lot 13 Block 5\n300 Synth Rd", "", "", ""],
                        ["", "", "", "", "$263,803.00", "$22,386.93", "1442820050013"]]])
    assert len(r.rows) == 1
    row = r.rows[0]
    assert (row.account, row.cause, row.min_bid) == ("1442820050013", "202500003", 22386.93)
    assert "Lot 13" in row.legal


def test_a_cancel_note_under_the_entry_is_that_entrys_status():
    r = T.read_tables([[HARRIS_HEAD,
                        ["7.", "202500004\n1st\n1-Jan-26", "Synth County vs\nOwner", "Lot 9 Block 6", "", "", "0991850000009"],
                        ["", "", "", "", "$0.00", "CANCEL\n$0.00", ""]]])
    assert r.rows == [] and r.skipped_status == 1 and r.skipped_no_account == 0


def test_adjudged_value_on_its_own_row_is_not_an_unread_property():
    head = ["Item\nNo.", "Cause No.", "Legal Description", "Geographic\nID", "Minimum\nBid"]
    r = T.read_tables([[head,
                        ["1", "120785-T\nSynth Owner", "LOT 14, BLOCK 116, SYNTH ADDITION", "4200-1162-000", "$9,370.87"],
                        ["", "", "SYNTH COUNTY, TEXAS", "", ""],
                        ["", "", "Adjudged Value: $99,800.00", "", ""]]])
    assert [x.account for x in r.rows] == ["4200-1162-000"]
    assert r.rows[0].value == 99800.0 and r.skipped_no_account == 0


def test_account_on_a_fragment_row_under_the_entry_is_found():
    r = T.read_tables([[SALE_HEAD,
                        ["2", "2025-TX-7303-DT", "Synth County vs\nOwner", "", "$11,912.12"],
                        ["", "", "", "Lot 8, Synth Subdivision", ""],
                        ["", "", "", "Account #00000001940", ""],
                        ["", "", "", "Judgment Through Tax Year: 2025", ""],
                        ["3", "2026-TX-7318-DT", "Synth County vs\nOther", "Lot 4 Account #000000030485", "$10,492.84"]]])
    assert [x.account for x in r.rows] == ["00000001940", "000000030485"]
    assert r.rows[0].min_bid == 11912.12 and r.rows[0].cause == "2025-TX-7303-DT"
    assert r.skipped_no_account == 0


def test_a_tax_year_is_never_an_account():
    r = T.read_tables([[SALE_HEAD,
                        ["1", "2021-TX-7129-DT", "Synth County vs Owner", "Lot 7 Block 41 Account #000000056427", "$20,358.88"],
                        ["", "", "", "Judgment Through Tax Year: 2023", ""]]])
    assert [x.account for x in r.rows] == ["000000056427"]


def test_a_tract_with_its_own_account_stays_its_own_row():
    r = T.read_tables([[SALE_HEAD,
                        ["4", "A25-5463-87", "Synth County vs Owner", "TRACT 1: Lot 3, Block 62 Account #R11111", "$16,720.00"],
                        ["", "", "", "TRACT 2: Lot 4, Block 62 Account #R22222", ""],
                        ["", "", "", "TRACT 3: Lot 5, Block 62 Account #R33333", "$4,931.37"]]])
    assert [x.account for x in r.rows] == ["R11111", "R22222", "R33333"]
    assert [x.min_bid for x in r.rows] == [16720.0, None, 4931.37]


def test_the_next_tracts_pulled_line_is_not_absorbed():
    r = T.read_tables([[CASE_HEAD,
                        ["26-08-27970\nSynth County vs Owner", "Tract 10. Lot 2, Block 30, Synth Addition, Synth County, Texas. R15870", "$461.62"],
                        ["", "Tract 11. PULLED", ""],
                        ["", "Tract 12. Lot 3, Block 19, Synth Addition, Synth County, Texas. R15231", "$5,400.00"]]])
    assert [x.account for x in r.rows] == ["R15870", "R15231"]
    assert "PULLED" not in (r.rows[0].legal or "") and "PULLED" not in (r.rows[1].legal or "")
    assert r.skipped_status == 1


def test_a_zip_code_line_is_never_an_account():
    r = T.read_tables([[HARRIS_HEAD,
                        ["1.", "202500009\n1st", "Synth vs Owner", "Lot 1\n100 Synth St", "$1,000.00", "$500.00", "0421420000001"],
                        ["", "", "", "75401", "", "", ""]]])
    assert [x.account for x in r.rows] == ["0421420000001"]


# --- headers --------------------------------------------------------------------

def test_a_wrapped_data_row_on_the_next_page_is_not_a_header():
    head = ["Item\nNo.", "Cause No:\nCourt:\nJudgment Date:", "Style of Case:", "Legal Description:",
            "Adjudged\nValue:", "Estimated\nMinimum Bid:", "Geographic Account #\nProperty ID #"]
    page1 = [head, ["2", "23T0989\n344th\n04/14/2026", "Synth County vs Owner", "TRACT 1: LOT 8, BLOCK 10",
                    "$25,850.00", "$2,195.81", "63030-00303-01000-000800\n13096"]]
    page2 = [["", "", "", "TRACT 2: LOT 9, BLOCK 16, deed of 02/15/1960, CAUSE #4733", "", "",
              "63030-00303-01600-000900\n16039"],
             ["3", "24T0036\n344th\n06/16/2026", "Synth County vs Other", "TRACT 1: 3.90 ACRES", "$37,620.00",
              "$11,777.34", "00224-05600-00102-330001\n12888"]]
    r = T.read_tables([page1, page2])
    assert [x.account for x in r.rows] == ["63030-00303-01000-000800", "00224-05600-00102-330001"]
    assert r.rows[1].min_bid == 11777.34 and r.rows[1].cause == "24T0036"
    assert "TRACT 2" in r.rows[0].legal   # the page-2 rest joined its entry, never a bogus row
    assert r.skipped_no_account == 0


@pytest.mark.parametrize("header", ["Property\nNumber", "GEO CODE"])
def test_property_number_and_geo_code_headers_name_the_account(header):
    head = ["Case No.", "Legal Description/Address (if available)", "Estimated\nMinimum Bid", header]
    r = T.read_tables([[head, ["24-065-07889\nSynth County", "Lot 63, Synth Addition", "$1,283.00",
                               "13-01-0160-0630-0001"]]])
    assert [x.account for x in r.rows] == ["13-01-0160-0630-0001"] and r.rows[0].min_bid == 1283.0


def test_columns_drawn_one_off_are_read_with_the_offset():
    head = ["Item\nNo.", "Cause No.", "", "", "Legal Description", "", "", "Geographic\nID", "Minimum\nBid"]
    shifted = ["22", "", "TRACT 11: LOT 7, BLOCK 1, SYNTH ADDITION", "", "", "5400-0005-000", "$30,549.91\n2026 TAXES", "", ""]
    r = T.read_tables([[head, ["1", "120785-T", "", "", "LOT 14, BLOCK 116", "", "", "4200-1162-000", "$9,370.87"], shifted]])
    accounts = [x.account for x in r.rows]
    assert "2026" not in accounts and "5400-0005-000" in accounts
    row = next(x for x in r.rows if x.account == "5400-0005-000")
    assert row.min_bid == 30549.91 and "TRACT 11" in row.legal


# --- in-cell labels -------------------------------------------------------------------

@pytest.mark.parametrize("legal,account", [
    ("Tract 2. Lot 12, Block 4, Synth Addition, Synth County, Texas.R00907", "R00907"),
    ("Tract 1. Lot 2, Block 5, Synth Addition, Synth County, Texas R847", "R847"),
    ("LOT 5, BLOCK 128, SYNTH ADDITION, SYNTH COUNTY TEXAS ACCOUNTT NUMBER 150000012800005000", "150000012800005000"),
])
def test_trailing_and_misspelled_account_labels(legal, account):
    r = T.read_tables([[CASE_HEAD, ["26-10-21650\nSynth County", legal, "$1,976.31"]]])
    assert [x.account for x in r.rows] == [account] and r.skipped_no_account == 0


def test_starred_status_after_the_description_skips_the_entry():
    r = T.read_tables([[CASE_HEAD, ["", "Tract 3. Lot 15, Synth Addition, Synth County, Texas, R32238 ***** PULLED *****",
                                    "$8,192.00"]]])
    assert r.rows == [] and r.skipped_status == 1 and r.skipped_no_account == 0


# --- packages -------------------------------------------------------------------------

@pytest.mark.parametrize("legal", [
    "Lot 5, Block 6, Synth Addition, Synth County, Texas, Accounts #R21199 and #R58604 Judgment Through Tax Year: 2025",
    # the account column carries the description too (> 80 characters), as in the list read
    "PARCEL 15906 AND 15907\nLOT 48, and Lot 49 of the Synth Addition, Volume 527, Page 316 of the Deed Records\n"
    "of Synth County, Texas",
])
def test_a_several_property_package_is_counted_never_stored(legal):
    r = T.read_tables([[SALE_HEAD, ["5", "GR04226", "Synth County vs Owner", legal, "$8,000.00"]]])
    assert r.rows == [] and r.skipped_package == 1 and r.skipped_no_account == 0


def test_a_package_does_not_keep_the_document_incomplete():
    res = T.TableReadResult(rows=[T.SaleTableRow("R1", None, None, None, 1.0, None)], skipped_package=2,
                            tables_used=1, chars=100)
    assert V.document_status(res) == (V.COMPLETE, "ROWS_WITH_PACKAGES")
    only = T.TableReadResult(skipped_package=1, tables_used=1, chars=100)
    assert V.document_status(only) == (V.COMPLETE, "PACKAGES_ONLY")
    unread = T.TableReadResult(rows=[T.SaleTableRow("R1", None, None, None, 1.0, None)], skipped_no_account=1,
                               skipped_package=1, tables_used=1, chars=100)
    assert V.document_status(unread) == (V.INCOMPLETE, "ROWS_WITH_UNREAD")


# --- status entries -------------------------------------------------------------------

def _book(*docs):
    b = V.UnitBook()
    for county, ledger, status, signal, rows in docs:
        b.record(county, ledger, status, url="https://www.pbfcm.com/x.pdf", rows=rows, signal=signal)
    return b


@pytest.mark.parametrize("signal,category", [
    ("IMAGE_ONLY", "PARSE_UNREADABLE_DOCUMENT"), ("NOT_A_PDF", "PARSE_UNREADABLE_DOCUMENT"),
    ("PARSE_ERROR:PDFSyntaxError", "PARSE_UNREADABLE_DOCUMENT"), ("ROWS_WITH_UNREAD", "PARSE_UNREAD_ROWS"),
    ("UNREAD_ROWS", "PARSE_UNREAD_ROWS"), ("UNRECOGNISED_LAYOUT", "PARSE_NO_TABLE"),
    ("NO_LISTING_TABLE", "PARSE_NO_TABLE"),
])
def test_an_incomplete_unit_records_why(signal, category):
    entries = _book(("Falls", "auction", V.INCOMPLETE, signal, 0)).county_entries("tx_pbfcm")
    assert entries[0]["status"] == V.INCOMPLETE and entries[0]["error_category"] == category


def test_an_unread_index_downgrade_names_its_category():
    entries = _book(("Bastrop", "auction", V.COMPLETE, "ROWS", 2)).county_entries(
        "tx_mvba", index_errors={"https://www.mvbataxsales.com": "TRANSPORT_EMPTY_BODY"})
    assert entries[0]["status"] == V.INCOMPLETE and entries[0]["error_category"] == "SOURCE_INDEX_UNREAD"


def test_a_roster_county_the_vendor_no_longer_lists_is_empty_only_after_a_full_index_read():
    book = _book(("Bastrop", "auction", V.COMPLETE, "ROWS", 2))
    entries = {e["county"]: e for e in book.county_entries("tx_mvba", roster=["Bastrop", "Cherokee", "Gregg"])}
    assert entries["Bastrop"]["status"] == V.COMPLETE
    for c in ("Cherokee", "Gregg"):
        assert entries[c]["status"] == V.EMPTY and entries[c]["row_count"] == 0
        assert entries[c]["empty_signal"].startswith("NOT_LISTED_BY_VENDOR")
    failed = {e["county"]: e for e in book.county_entries("tx_mvba", roster=["Bastrop", "Cherokee"],
                                                          index_errors={"x": "TRANSPORT"})}
    assert failed["Cherokee"]["status"] == V.INCOMPLETE
    assert failed["Cherokee"]["error_category"] == "SOURCE_INDEX_UNREAD"


def test_the_roster_reader_names_the_vendor_counties():
    mvba = V.vendor_roster("tx_mvba")
    assert {"Cherokee", "Comal", "Gregg", "Calhoun"} <= set(mvba)
    assert "Hidalgo" in V.vendor_roster("tx_pbfcm")
    assert V.vendor_roster("tx_unknown") == []


def test_every_vendor_error_category_has_plain_words_on_the_admin_panel():
    js = (ROOT / "public" / "admin.js").read_text(encoding="utf-8")
    m = re.search(r"const ATTENTION_READ_REASONS = \{(.*?)\n\};", js, re.S)
    keys = set(re.findall(r"^\s+([A-Z_0-9]+):", m.group(1), re.M))
    cats = set(V._INCOMPLETE_CATEGORIES.values()) | {V.INDEX_UNREAD_CATEGORY, V.incomplete_category("x"),
                                                     V.incomplete_category("PARSE_ERROR:x")}
    assert cats <= keys
    assert (ROOT / "admin.js").read_bytes() == (ROOT / "public" / "admin.js").read_bytes()
