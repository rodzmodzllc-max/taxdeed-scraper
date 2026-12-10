"""Oklahoma county-owned lists on oktaxrolls.com (2026-12-10).

The county page's Menu links a "County Owned" file whose name changes with
each upload; the harvester finds that link on every run and reads the PDF as
tables or as text blocks (Pittsburg). Every fixture here is SYNTHETIC: the
county page in the live menu shape (fixtures/oktaxrolls/) and PDFs generated
in the test from invented lines in the live layouts."""
import csv
import sys
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import harvest_expansion as HE  # noqa: E402
from harvesters.governance import permissions as P  # noqa: E402
from harvesters.ledgers import SOURCE_LEDGERS, Ledger  # noqa: E402
from harvesters.otc.adapters import expansion as EX  # noqa: E402
from harvesters.otc.adapters.tabular import TabularListAdapter, find_document_link, text_block_rows  # noqa: E402
from harvesters.otc.model import AmountKind, InventoryType  # noqa: E402
from test_laft_harvester_gates import _minimal_pdf  # noqa: E402

AT = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)
PAGE = (ROOT / "tests/python/fixtures/oktaxrolls/pittsburg_page_SYNTHETIC.html").read_text(encoding="utf-8")
LINK = "https://oktaxrolls.com/public/custom/upload/document/county_owned_property9.pdf"
CFG = {c.county: c for c in EX.OKTR_COUNTY_OWNED}
SRC = {s.config.county: s for s in EX.SOURCES["OK"] if s.kind == "linked_document"}

PITTSBURG_LINES = [
    "COUNTY OWNED PROPERTY LIST UPDATED: 11/20/2026",
    "RESEARCH SITE: EXAMPLE.TEST",
    "6/2026", "12345", "0000-15-09N-17E-0-107-02 (SYNTHETIC PERSON NAME)", "TR IN SE NE SEC 15-9-17 SYNTHETIC",
    "6/2025", "23456", "0000-22-07N-15E-0-002-00", "LOT 1 BLK 2 SYNTHETIC ADDITION", "CONTINUED SYNTHETIC LEGAL",
    "5/2024", "3456", "A001-00-048-001-0-001-0",
]


def _live(page_html, files, sleeps=None):
    """Fake transport: a county page and its files; records every pause."""
    calls = []

    def fetch_text(url):
        calls.append(url)
        return page_html

    def fetch_bytes(url):
        calls.append(url)
        return files[url]
    return fetch_text, fetch_bytes, calls


def _run_live(county, page_html, files):
    fetch_text, fetch_bytes, calls = _live(page_html, files)
    pauses = []
    out = HE.run_linked_document(SRC[county], fetch_text, fetch_bytes, retrieved_at=AT, sleep=pauses.append)
    return out, calls, pauses


# ==================== link finding ====================

def test_the_county_owned_file_is_found_on_the_page_never_a_form_or_another_host():
    assert find_document_link(PAGE, CFG["Pittsburg"].list_url, CFG["Pittsburg"]) == (LINK, "County Owned")


def test_two_different_county_owned_files_are_never_a_guess():
    page = PAGE.replace("June Sale Information", "County Owned Property (older)")
    with pytest.raises(ValueError):
        find_document_link(page, CFG["Pittsburg"].list_url, CFG["Pittsburg"])


def test_a_page_without_the_link_fails_and_makes_no_file_request():
    page = PAGE.replace("county_owned_property9.pdf", "excess_funds.pdf").replace(">County Owned<", ">Excess Funds<") \
               .replace("County Owned List", "Excess Funds")
    (status, recs, cat, _detail, _), calls, _ = _run_live("Pittsburg", page, {})
    assert (status, recs, cat) == ("FAILED", [], "PARSE_NO_TABLE") and len(calls) == 1


# ==================== Pittsburg: text blocks ====================

def test_pittsburg_blocks_are_read_with_the_lists_own_date_and_never_the_parenthesised_name(capsys):
    (status, recs, *_), calls, pauses = _run_live("Pittsburg", PAGE, {LINK: _minimal_pdf(PITTSBURG_LINES)})
    assert status == "COMPLETE" and calls == [CFG["Pittsburg"].list_url, LINK]
    assert pauses and all(p >= 1 for p in pauses) and len(pauses) == 2        # spaced requests
    by_id = {r.case_no: r for r in recs}
    assert set(by_id) == {"0000-15-09N-17E-0-107-02", "0000-22-07N-15E-0-002-00", "A001-00-048-001-0-001-0"}
    assert by_id["0000-22-07N-15E-0-002-00"].legal_desc == "LOT 1 BLK 2 SYNTHETIC ADDITION CONTINUED SYNTHETIC LEGAL"
    assert by_id["A001-00-048-001-0-001-0"].legal_desc is None
    for r in recs:
        assert not r.validate()
        assert r.parcel == r.case_no and r.county == "Pittsburg" and r.state == "OK"
        assert r.record_source == "laft" and r.inventory_type is InventoryType.POST_SALE
        assert r.amount is None and r.amount_kind is AmountKind.NOT_PUBLISHED
        assert r.list_as_of == date(2026, 11, 20) and r.document_url == LINK
        assert r.list_url == "https://oktaxrolls.com/county/Pittsburg"
        assert "SYNTHETIC PERSON NAME" not in repr(vars(r))
    log = capsys.readouterr().out
    assert "SYNTHETIC" not in log and "0000-" not in log                  # counts and the file name only


def test_a_block_that_does_not_match_in_full_is_never_a_row_and_the_read_is_incomplete():
    lines = PITTSBURG_LINES[:6] + ["6/2025", "23456", "0000-22-07N-15E-0-002-00 (SYNTHETIC NAME RUNS", "ONTO A SECOND LINE)"]
    (status, recs, cat, detail, _), *_ = _run_live("Pittsburg", PAGE, {LINK: _minimal_pdf(lines)})
    assert status == "INCOMPLETE" and cat == "PARSE_FORMAT_CHANGE" and "listed row" in detail
    assert [r.case_no for r in recs] == ["0000-15-09N-17E-0-107-02"]


def test_a_parcel_number_printed_but_not_read_makes_the_read_incomplete():
    lines = PITTSBURG_LINES[:6] + ["SEE ALSO 0000-30-09N-17E-0-200-00 SYNTHETIC"]
    (status, recs, *_), *_ = _run_live("Pittsburg", PAGE, {LINK: _minimal_pdf(lines)})
    assert status == "INCOMPLETE" and len(recs) == 1


def test_block_reader_unit():
    rows = text_block_rows("\n".join(PITTSBURG_LINES), CFG["Pittsburg"].block_start, CFG["Pittsburg"].line_pattern,
                           CFG["Pittsburg"].line_columns, id_pattern=CFG["Pittsburg"].id_pattern, unread=[])
    assert rows[0] == ["PARCEL", "LEGAL DESCRIPTION"] and len(rows) == 4


def test_a_scanned_or_changed_file_is_failed_never_empty():
    (status, recs, cat, *_), *_ = _run_live("Pittsburg", PAGE, {LINK: _minimal_pdf(["COUNTY OWNED PROPERTY LIST"])})
    assert (status, recs, cat) == ("FAILED", [], "PARSE_FORMAT_CHANGE")
    (status, _, cat, *_), *_ = _run_live("Pittsburg", PAGE, {LINK: b"PK\x03\x04 a word file"})
    assert (status, cat) == ("FAILED", "PARSE_FORMAT_CHANGE")


def test_a_transport_failure_is_failed():
    def boom(url):
        raise ConnectionError("down")
    status, recs, cat, *_ = HE.run_linked_document(SRC["Pittsburg"], boom, boom, retrieved_at=AT, sleep=lambda s: None)
    assert status == "FAILED" and recs == [] and cat.startswith("TRANSPORT")


# ==================== Rogers: the county's own empty statement ====================

def test_rogers_statement_that_it_holds_nothing_is_empty():
    page = PAGE.replace("county_owned_property9.pdf", "County_Owned_Property.pdf")
    url = LINK.replace("county_owned_property9.pdf", "County_Owned_Property.pdf")
    pdf = _minimal_pdf(["COUNTY OWNED PROPERTY", "Currently, we do not have any county", "owned property."])
    (status, recs, _, _, empty), *_ = _run_live("Rogers", page, {url: pdf})
    assert (status, recs, empty) == ("EMPTY", [], "empty_marker")
    # The same words beside a printed parcel number are not an empty list.
    pdf = _minimal_pdf(["Currently, we do not have any county owned property.", "0000-01-20N-14E-0-001-00"])
    (status, *_), *_ = _run_live("Rogers", page, {url: pdf})
    assert status != "EMPTY"


# ==================== table counties ====================

def _table(county, rows):
    return TabularListAdapter(CFG[county]).parse_rows(rows, retrieved_at=AT, document_name="list.pdf")


def test_caddo_reads_the_account_and_beginning_bid_never_the_previous_owner():
    recs = _table("Caddo", [["ACCT #", "Previous Owner Name", "Legal Description", "Year County\nAcquired", "Beginning\nBid"],
                            ["1234", "SYNTHETIC, OWNER", "LOT 1 BLK 2 SYNTHETIC", "2019 RESALE", "$250"],
                            ["56", "SYNTHETIC, OTHER", "N 50' LOT 3 SYNTHETIC", "2021 RESALE", "300.00"]])
    assert [(r.case_no, r.amount, r.amount_kind) for r in recs] == [("1234", 250.0, AmountKind.OPENING_BID),
                                                                     ("56", 300.0, AmountKind.OPENING_BID)]
    assert all("SYNTHETIC, O" not in repr(vars(r)) for r in recs) and all(r.owner_name is None for r in recs)


def test_mayes_amount_due_is_unspecified_and_previous_owner_is_never_read():
    recs = _table("Mayes", [["SALE YR", "TAX ID", "PARCEL ID", "SD", "TOWN", "ACRES / LOTS", "AMT DUE AT SALE", "EXPENSES",
                             "LIENS", "PREVIOUS OWNER"],
                            ["1999", "1238", "0000-11-19N-20E-3-023-00", "R17", "LG", "0.1 ACRE (STRIP)", "$ 125.67", "", "",
                             "SYNTHETIC OWNER"]])
    (r,) = recs
    assert (r.case_no, r.legal_desc, r.amount, r.amount_kind) == ("0000-11-19N-20E-3-023-00", "0.1 ACRE (STRIP)", 125.67,
                                                                  AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED)
    assert "SYNTHETIC OWNER" not in repr(vars(r))


def test_garvin_le_flore_and_ottawa_map_only_their_own_columns():
    (g,) = _table("Garvin", [["Parcel", "Legal Description", "Town", "Amount", "Resale Date"],
                             ["0000-05-01N-01E-0-014-00", "E24' OF N984' SYNTHETIC", "RURAL", "$ 158.34", "7/6/1994"]])
    assert (g.amount, g.amount_kind, g.legal_desc) == (158.34, AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED, "E24' OF N984' SYNTHETIC")
    (lf,) = _table("Le Flore", [["SCHOOL\nDISTRICT", "PARCEL NUMBER", "BOOK PAGE", "TAXES", "LIENS", "TOTAL", "MAP"],
                                ["I-2", "0000-07-09N-26E-0-047-00", "B2006 P615", "$334.57", "$0.00", "$334.57", "YES"]])
    assert (lf.case_no, lf.amount, lf.county) == ("0000-07-09N-26E-0-047-00", 334.57, "Le Flore")
    (o,) = _table("Ottawa", [["Tax ID", "Parcel", "Address/Lot", "LOT(S)/AC", "Legal Description", "Location"],
                             ["123", "0000-12-28N-23E-0-001-00", "", "1 AC", "SYNTHETIC LEGAL", "RURAL"]])
    assert (o.case_no, o.legal_desc, o.amount) == ("0000-12-28N-23E-0-001-00", "SYNTHETIC LEGAL", None)


def test_ottawa_dates_its_list_by_the_file_name():
    recs = TabularListAdapter(CFG["Ottawa"]).parse_rows(
        [["Tax ID", "Parcel", "Legal Description"], ["1", "0000-12-28N-23E-0-001-00", "SYNTHETIC"]],
        retrieved_at=AT, document_name="COUNTY_OWNED_PROPERTIES_LIST_10-01-2026.pdf")
    assert recs[0].list_as_of == date(2026, 10, 1)


# ==================== registration / governance ====================

def test_every_county_is_an_owner_published_available_source_read_from_its_county_page():
    assert set(CFG) == {"Pittsburg", "Garvin", "Le Flore", "Ottawa", "Caddo", "Mayes", "Rogers"}
    for county, cfg in CFG.items():
        assert SRC[county].url == cfg.list_url and cfg.list_url.startswith("https://oktaxrolls.com/county/")
        assert cfg.document_url is None                                 # never a pinned file
        assert SOURCE_LEDGERS[cfg.source_id] == frozenset({Ledger.AVAILABLE})
        assert EX.PUBLICATION[cfg.source_id][0] == "APPROVED" and cfg.source_id in EX.NEW_SOURCE_IDS
        for op in ("discover", "fetch", "parse", "store", "display", "link"):
            d = P.authorize(cfg.source_id, op, state="OK", county=county)
            assert d.allowed and not d.documented, (cfg.source_id, op)      # INTERIM, never documented permission
        assert not P.authorize(cfg.source_id, "redistribute", state="OK", county=county).allowed


def test_registry_and_terms_rows_exist():
    with open(ROOT / "data/county_source_registry.csv", newline="", encoding="utf-8") as f:
        reg = {r["source_id"]: r for r in csv.DictReader(f)}
    with open(ROOT / "data/available_financial_terms.csv", newline="", encoding="utf-8") as f:
        terms = {r["source_id"] for r in csv.DictReader(f)}
    for cfg in CFG.values():
        row = reg[cfg.source_id]
        assert row["state"] == "OK" and row["county"] == cfg.county and row["canonical_url"] == cfg.list_url
        assert row["document_url"] == "" and row["machine_format"] == "PDF" and row["publication_status"] == "APPROVED"
        assert row["verification_status"] == "PRODUCTION_VERIFIED" and row["ledgers"] == "AVAILABLE"
        assert cfg.source_id in terms
