"""Big-county lists (2026-12-16): New Orleans (NORA), Philadelphia, five more
Pennsylvania repositories, Weld and Clear Creek county-held liens (CO), Polk
MN - and the two reader changes that came with them (an XLS list, a list
printed at fixed column positions, a county's own posts). Every row here is
SYNTHETIC, in the live layouts; no property, name or account is real."""
import csv
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts"), str(Path(__file__).resolve().parent)]

import harvest_expansion as HE  # noqa: E402
from harvesters.governance import permissions as P  # noqa: E402
from harvesters.governance.inventory_status import AVAILABLE_OFFERED_WORDINGS  # noqa: E402
from harvesters.ledgers import SOURCE_LEDGERS, Ledger  # noqa: E402
from harvesters.otc.adapters import expansion as EX  # noqa: E402
from harvesters.otc.adapters.tabular import (  # noqa: E402
    TabularListAdapter, column_rows, find_document_link, labelled_posts_rows, text_block_rows, text_line_rows)
from harvesters.otc.model import AmountKind  # noqa: E402
from test_laft_harvester_gates import _minimal_pdf  # noqa: E402

AT = datetime(2026, 12, 16, 12, tzinfo=timezone.utc)
SRC = {s.config.source_id: s for v in EX.SOURCES.values() for s in v}
NAME = "SYNTHETIC PERSON"


def _parse(cfg, rows):
    a = TabularListAdapter(cfg)
    return a, a.parse_rows(rows, retrieved_at=AT)


def _no_owner(recs):
    assert recs and all(r.owner_name is None and not r.validate() for r in recs)
    assert NAME not in json.dumps([r.to_harvest_row() for r in recs], default=str)


def test_registry_permissions_ledgers_and_no_redistribution():
    reg = {r["source_id"]: r for r in csv.DictReader((ROOT / "data/county_source_registry.csv").open(encoding="utf-8"))}
    terms = {r["source_id"] for r in csv.DictReader((ROOT / "data/available_financial_terms.csv").open(encoding="utf-8"))}
    for cfg in EX.BIG_COUNTY_SOURCES:
        sid, row = cfg.source_id, reg[cfg.source_id]
        assert (row["verification_status"], row["governance_status"], row["publication_status"]) == ("PRODUCTION_VERIFIED", "APPROVED", "APPROVED")
        want = Ledger.LIENS_CERTIFICATES if cfg.record_source == "certificate" else Ledger.AUCTIONS if cfg.record_source == "auction" else Ledger.AVAILABLE
        assert SOURCE_LEDGERS[sid] == frozenset({want})
        assert cfg.record_source in ("certificate", "auction") or sid in terms
        for op in ("discover", "fetch", "parse", "store", "display", "link"):
            d = P.authorize(sid, op, state=cfg.state, county=cfg.county)
            assert d.allowed, (sid, op, d.reason_code)
            assert d.documented is (sid == "la_nora_uncommitted")      # only NORA's dataset states a licence (CC0)
        assert not P.authorize(sid, "redistribute", state=cfg.state, county=cfg.county).allowed
        assert sid == "pa_philadelphia_lama_available" or cfg.project_user_agent is True


def test_only_orleans_is_read_by_the_louisiana_expansion_leg():
    # 2026-12-28: Caddo Parish's sealed-bid notices joined the leg (East Baton Rouge stays in the laft job).
    assert [(s.config.source_id, s.config.county) for s in EX.SOURCES["LA"]] == [("la_nora_uncommitted", "Orleans"),
                                                                                  ("la_caddo_adjudicated_bids", "Caddo")]
    wf = (ROOT / ".github/workflows/harvest-and-sync.yml").read_text(encoding="utf-8")
    assert "TN, AZ, AL, LA]" in wf and wf.count("pdfplumber openpyxl xlrd") == 2


def test_nora_csv():
    text = ("identifier,property_address,geopin_2,property_type,zoning\nORA700001,1 Synthetic St,41000001,VACANT LOT,HU-RD2\n"
            "SAF900002,2 Synthetic St,41000002,STRUCTURE,HU-RD2\n")
    recs = TabularListAdapter(EX.LA_NORA_UNCOMMITTED).parse_csv(text, retrieved_at=AT)
    assert [(r.case_no, r.parcel, r.land_use) for r in recs] == [("ORA700001", "41000001", "VACANT LOT"), ("SAF900002", "41000002", "STRUCTURE")]
    assert all(r.amount is None and r.amount_kind is AmountKind.NOT_PUBLISHED for r in recs)
    assert recs[0].purchase_url == "https://www.noraworks.org/opportunities"


def test_philadelphia_offered_wordings_are_the_configured_statuses():
    assert AVAILABLE_OFFERED_WORDINGS["pa_philadelphia_lama_available"] == EX.PHL_AVAILABLE_STATUSES
    for s in EX.PHL_AVAILABLE_STATUSES:
        assert f"'{s}'" in EX.PA_PHILADELPHIA_LAMA.where
    assert "agency" not in str(EX.PA_PHILADELPHIA_LAMA.fields)        # the holding agency is an owner column


def _w(text, x, top):
    return {"text": text, "x0": float(x), "top": float(top)}


def _beaver(*rows):
    head = [_w("PARID", 52, 10), _w("Owner", 106, 10), _w("Name", 130, 10), _w("PADDR1", 350, 10), _w("PADDR3", 457, 10),
            _w("Legal", 547, 10), _w("1", 570, 10), _w("COST_TOTAL", 683, 10)]
    return [head + [w for r in rows for w in r]]


def test_beaver_owner_is_cut_by_position_and_an_overrun_is_blank_not_guessed():
    ok = [_w("010010001000", 52, 30), _w("SYNTHETIC", 106, 30), _w("PERSON", 150, 30), _w("12", 350, 30), _w("TEST", 363, 30),
          _w("ST", 390, 30), _w("X", 457, 30), _w("LOT", 547, 30), _w("1", 565, 30), _w("1841.00", 683, 30)]
    overrun = [_w("010010002000", 52, 50), _w("SYNTHETIC", 106, 50), _w("PERSON", 356, 50), _w("LOT", 547, 50), _w("1702.00", 683, 50)]
    leased = [_w("010010003000", 52, 70), _w("9", 350, 70), _w("LEASED", 547, 70), _w("LAND", 575, 70), _w("MH", 600, 70)]
    rows = column_rows(_beaver(ok, overrun, leased), EX.PA_BEAVER_REPOSITORY.pdf_columns)
    a, recs = _parse(EX.PA_BEAVER_REPOSITORY, rows)
    _no_owner(recs)
    assert [(r.case_no, r.address, r.amount) for r in recs] == [("010010001000", "12 TEST ST", 1841.0), ("010010002000", None, 1702.0)]
    assert a.excluded_status == 1 and recs[0].amount_kind is AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED


def test_beaver_changed_layout_and_scanned_page_are_errors():
    with pytest.raises(ValueError):
        column_rows([[_w("PARCEL", 52, 10), _w("COST_TOTAL", 683, 10)]], EX.PA_BEAVER_REPOSITORY.pdf_columns)
    with pytest.raises(ValueError):
        column_rows([[]], EX.PA_BEAVER_REPOSITORY.pdf_columns)


def test_blair_trailers_are_not_land():
    rows = [["CAMA #", "Reputed Owner", "Property Desc./SITUS", "Map Number", "Land Use", "Year"],
            ["ALTOONA CITY", "", "", "", "", ""],
            ["02000001", NAME, "1 TEST AVE", "0 1 . 0 5-16..-001.00-000", "L1", "2020"],
            ["02000002", NAME, "2 TEST AVE", "01.05-16..-002.00-000", "T", "2020"],
            ["02000003", NAME, "3 TEST AVE (TRAILER)", "01.05-16..-003.00-000", "R", "2020"]]
    a, recs = _parse(EX.PA_BLAIR_REPOSITORY, rows)
    _no_owner(recs)
    assert [(r.case_no, r.parcel, r.land_use) for r in recs] == [("02000001", "01.05-16..-001.00-000", "L1")]
    assert a.excluded_status == 2 and recs[0].amount is None


def test_delaware_lines_read_through_the_linked_document_runner():
    src = SRC["pa_delaware_repository"]
    page = ('<a href="/sites/default/files/media/RepositoryInstructions2026.pdf">Repository Instructions</a>'
            '<a href="/sites/default/files/2026-09/RepositorySaleList_9-25-2026.pdf">Repository List</a>')
    pdf = _minimal_pdf(["REPOSITORY LIST OF UNSOLD PROPERTIES", "UPDATED 9/25/2026", "ALDAN",
                        "01-00-00001-00 1 TEST RD (GRD)", "49-01-00002-00 2 TEST ST"])
    asked = []
    out = HE.run_linked_document(src, lambda u: page, lambda u: asked.append(u) or pdf, retrieved_at=AT, sleep=lambda s: None)
    assert out[0] == "COMPLETE" and asked == ["https://www.delcopa.gov/sites/default/files/2026-09/RepositorySaleList_9-25-2026.pdf"]
    assert [(r.case_no, r.address, str(r.list_as_of)) for r in out[1]] == [
        ("01-00-00001-00", "1 TEST RD (GRD)", "2026-09-25"), ("49-01-00002-00", "2 TEST ST", "2026-09-25")]
    missed = []
    text_line_rows(["01-00-00001-00"], src.config.line_pattern, src.config.line_columns, id_pattern=src.config.id_pattern, unread=missed)
    assert len(missed) == 1                                   # a folio line it cannot split is counted, never dropped


def test_venango_owner_never_leaves_the_block_even_when_it_wraps():
    cfg = EX.PA_VENANGO_REPOSITORY
    text = "\n".join([f"{NAME} 07,001.-001A.-000 TEST ROAD", "2.00 ACRES VACANT LAND",
                      f"{NAME} & 08,002.-002..-000 12 TEST DR", f"{NAME} JR 0.14 ACRES IMP",
                      f"* {NAME} 16,003.-003..-000 3 TEST ST", "0.05 ACRES",
                      f"{NAME} 16,004.-004..-000 4 TEST ST", "MOBILE HOME",
                      f"{NAME} 16,005.-005..-000 5 TEST ST", f"{NAME} 0.10 ACRES IMP W/O LAND"])
    missed = []
    rows = text_block_rows(text, cfg.block_start, cfg.line_pattern, cfg.line_columns, id_pattern=cfg.id_pattern, unread=missed)
    a, recs = _parse(cfg, rows)
    _no_owner(recs)
    assert not missed and NAME not in json.dumps(rows)
    assert [(r.case_no, r.address, r.legal_desc) for r in recs] == [
        ("07,001.-001A.-000", "TEST ROAD", "2.00 ACRES VACANT LAND"), ("08,002.-002..-000", "12 TEST DR", "0.14 ACRES IMP")]
    assert a.excluded_status == 3                             # bids closed, mobile home, building without land


def test_venango_link_resolves_against_the_page_base():
    html = ('<base href="https://www.venangocountypa.gov/"><a href="Documents/Tax Claim/Repositary List 11.09-2026.pdf">x</a>'
            '<a href="Documents/Tax Claim/Tax Claim Repository Bid Form.pdf">Bid Form</a>')
    link = find_document_link(html, EX.PA_VENANGO_REPOSITORY.list_url, EX.PA_VENANGO_REPOSITORY)
    assert link and link[0].startswith("https://www.venangocountypa.gov/Documents/")


def _post(title, body):
    return {"title": {"rendered": title}, "content": {"rendered": body}}


def test_elk_posts():
    src = SRC["pa_elk_repository"]
    posts = [_post("VACANT LAND &#8211; 40X IRR", f"<p>Ref: 09-12-001-0001 /010001</p><p>Address: 1 TEST ST</p><p>Parcel Number: 09-12-001-0001 /010001</p><p>Owner: {NAME}</p><p>Assessed Value: 5</p>"),
             _post("LAND ONLY", f"Ref : 05-19 Address : Test Rd Details : LAND – Test Rd Parcel Number 05-19-018-0002.00E School District: X Owner: {NAME} Minimum Bid: $500"),
             _post("BUILDING ONLY", f"Address: 3 TEST RD Parcel Number: 05-19-018-0003.001 Owner: {NAME}"),
             _post("Located on property at 4 TEST DR", f"Address: 4 TEST DR Parcel Number: 09-12-018-0004.009 Owner: {NAME}")]
    rows = labelled_posts_rows(posts, src.config.line_columns, ("Address", "Parcel Number"))
    assert rows[0] == ["Title", "Address", "Parcel Number"] and NAME not in json.dumps(rows)
    out = HE.run_source(src, lambda u: posts, None, retrieved_at=AT)
    _no_owner(out[1])
    assert out[0] == "COMPLETE" and [(r.case_no, r.parcel) for r in out[1]] == [
        ("09-12-001-0001/010001", "09-12-001-0001/010001"), ("05-19-018-0002.00E", "05-19-018-0002.00E")]
    assert HE.run_source(src, lambda u: posts + [_post("X", "no labels here")], None, retrieved_at=AT)[0] == "INCOMPLETE"
    assert HE.run_source(src, lambda u: posts * 25, None, retrieved_at=AT)[0] == "INCOMPLETE"     # a full page: more may exist
    assert HE.run_source(src, lambda u: {"code": "x"}, None, retrieved_at=AT)[0] == "FAILED"


class _Sheet:
    def __init__(self, rows):
        self.rows, self.nrows = rows, len(rows)

    def row_values(self, i):
        return self.rows[i]


def test_weld_workbook_reads_real_property_accounts_only(monkeypatch):
    rows = [["", "", "", "", ""], ["Certificate #", "Tax Account(s)", "Situs Address", "Owners", "Lien Amount"],
            ["2024-00001", "R0000001", "1 TEST ST", NAME, 92.08], ["2024-00002", "M0000002", "2 TEST ST", NAME, 10.0]]
    book = type("B", (), {"nsheets": 1, "sheet_by_index": lambda self, i: _Sheet(rows)})()
    monkeypatch.setitem(sys.modules, "xlrd", type("X", (), {"open_workbook": staticmethod(lambda file_contents: book)}))
    src = SRC["co_weld_county_held_liens"]
    page = '<a href="/files/december.xls">DECEMBER 2026, COUNTY HELD LIENS AVAILABLE FOR ASSIGNMENT (XLS, 101KB)</a>'
    out = HE.run_linked_document(src, lambda u: page, lambda u: HE.XLS_MAGIC + b"x", retrieved_at=AT, sleep=lambda s: None)
    _no_owner(out[1])
    assert out[0] == "COMPLETE" and [(r.case_no, r.parcel, r.amount, r.amount_kind) for r in out[1]] == [
        ("2024-00001", "R0000001", 92.08, AmountKind.PUBLISHED_AMOUNT_KIND_UNSPECIFIED)]
    assert HE.run_linked_document(src, lambda u: page, lambda u: b"<html>", retrieved_at=AT, sleep=lambda s: None)[0] == "FAILED"


def test_clear_creek_price_column_keeps_the_sources_word():
    rows = [["TxDate", "TAX CERT #", "AccountId", "Parcel ID", "LEGAL", "ASSESSED OWNER", "ORIG Amount", "PURCHASE PRICE (DEC 2026)"],
            ["Nov 14 2026", "2026-00001", "R1", "183700000001", "MINE: SYNTHETIC UND 1/4 INT", NAME, "$60.23", "$66.64"]]
    _, recs = _parse(EX.CO_CLEAR_CREEK_COUNTY_HELD, rows)
    _no_owner(recs)
    assert (recs[0].case_no, recs[0].amount, recs[0].amount_kind) == ("2026-00001", 66.64, AmountKind.FIXED_PURCHASE_PRICE)


def test_polk_states_when_nothing_is_for_sale():
    head = "<table><tr><th>Parcel Number</th><th>City or Township</th><th>Purchase Price</th><th>Forfeited Year</th></tr>"
    src = SRC["mn_polk_tax_forfeited"]
    assert HE.run_source(src, None, lambda u: head + "<tr><td>None available at this time.</td></tr></table>", retrieved_at=AT)[0] == "EMPTY"
    out = HE.run_source(src, None, lambda u: head + "<tr><td>80.00001.00</td><td>Test</td><td>$500.00</td><td>2025</td></tr></table>", retrieved_at=AT)
    assert out[0] == "COMPLETE" and (out[1][0].case_no, out[1][0].amount) == ("80.00001.00", 500.0)


def test_horry_list_taken_down_after_its_sale_is_no_list_yet_and_before_it_a_failure():
    src = SRC["sc_horry_tax_sale"]
    run = lambda at: HE.run_latest_dated_document(src, lambda u: "<html>Tax Sale</html>", None, retrieved_at=at)  # noqa: E731
    assert run(AT)[0] == "EMPTY" and run(AT)[4] == "past_cycle"
    assert run(datetime(2026, 11, 20, tzinfo=timezone.utc))[:3] == ("FAILED", [], "PARSE_NO_TABLE")


def test_the_new_orleans_read_never_closes_an_east_baton_rouge_row():
    import sync_state_inventory as SYNC
    row = lambda i, sid, county, case: {"id": i, "state": "LA", "source": "laft", "county": county, "case_no": case,  # noqa: E731
                                        "status": "active", "harvester_source": sid, "source_id": sid}
    stored = [row(1, "la_nora_uncommitted", "Orleans", "ORL1"), row(2, "la_nora_uncommitted", "Orleans", "ORL2"),
              row(3, "la_ebr_adjudicated", "East Baton Rouge", "1")]
    units = {("la_nora_uncommitted", "Orleans"): "COMPLETE"}
    closed = SYNC.plan_close("LA", [stored[0]], stored, units, {"la_nora_uncommitted", "la_ebr_adjudicated"})
    assert [r["id"] for r in closed] == [2]
    failed = {("la_nora_uncommitted", "Orleans"): "FAILED"}
    assert SYNC.plan_close("LA", [], stored, failed, {"la_nora_uncommitted", "la_ebr_adjudicated"}) == []
