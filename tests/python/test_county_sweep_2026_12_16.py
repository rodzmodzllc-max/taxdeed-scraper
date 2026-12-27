"""County sweep (2026-12-16): nine lists found on the counties' own websites. Every row here is SYNTHETIC, in the live
layouts; no property, name or account is real."""
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]

from harvesters.otc.adapters import expansion as EX, tabular as T  # noqa: E402

AT = datetime(2026, 12, 16, 12, tzinfo=timezone.utc)
CFG = {c.source_id: c for c in EX.COUNTY_SWEEP_SOURCES}


def _lines(sid, lines):
    cfg, missed = CFG[sid], []
    rows = T.text_line_rows(lines, cfg.line_pattern, cfg.line_columns, id_pattern=cfg.id_pattern, unread=missed)
    a = T.TabularListAdapter(cfg)
    recs = a.parse_rows(rows, retrieved_at=AT)
    assert all(r.owner_name is None and not r.validate() for r in recs)
    return recs, len(missed), a


def _table(sid, rows):
    a = T.TabularListAdapter(CFG[sid])
    recs = a.parse_rows(rows, retrieved_at=AT)
    assert all(r.owner_name is None and not r.validate() for r in recs)
    return recs, a


def test_el_paso_reads_both_certificate_shapes_and_leaves_mineral_accounts_out():
    recs, missed, _ = _lines("co_el_paso_county_held_liens", [
        "120-100- R4300000001 10/24/13 10.00% Outstanding $1,105.99 $7.00 $0.00 $0.00", "4300000001",
        "2025000002 R5300000002 10/20/25 12.00% Outstanding $2,279.74 $7.00 $0.00 $0.00",
        "2025000003 R9900000003 10/20/25 12.00% Outstanding $15.00 $7.00 $0.00 $0.00"])
    assert [(r.case_no, r.parcel, r.amount) for r in recs] == [("120-100", "4300000001", 1105.99), ("2025000002", "5300000002", 2279.74)]
    assert missed == 0


def test_arapahoe_reads_only_certificates_printed_with_their_pin():
    recs, _, _ = _lines("co_arapahoe_county_held_liens", [
        "031100001 / 2021 222001 145 11/3/2022 $39.64 No Situs Address / 12", "Real Estate LOT 1",
        "2020 212002 145 11/4/2021 $40.16 No Situs Address / 9"])
    assert [(r.case_no, r.parcel, r.amount) for r in recs] == [("222001", "031100001", 39.64)]


def test_lake_co_reads_the_current_price_and_drops_mobile_homes():
    recs, missed, _ = _lines("co_lake_county_held_certificates", [
        "200800001 - R000001 11/13/09 1 SYNTHETIC $261.62 $9,111.86", "2026-00002 N000002 10/30/26 2 SYNTHETIC $30.00 $31.50",
        "201900003 - M000003 11/01/20 3 SYNTHETIC $100.00 $293.18"])
    assert [(r.case_no, r.amount) for r in recs] == [("200800001", 9111.86), ("2026-00002", 31.5)] and missed == 0


def test_greenlee_never_keeps_the_owner():
    recs, _, _ = _lines("az_greenlee_otc_liens", ["20000001 SYNTHETIC PERSON Section: 00 Range: 1 LOT 1 123.99 *",
                                                  "20000002A SYNTHETIC PERSON (BD) SOME RANCHETTES LOT 2 1,174.61 *"])
    assert [(r.parcel, r.legal_desc, r.amount) for r in recs] == [
        ("20000001", "Section: 00 Range: 1 LOT 1", 123.99), ("20000002A", None, 1174.61)]


def test_dauphin_row_with_a_bid_is_not_offered():
    recs, a = _table("pa_dauphin_repository", [
        ["Parcel", "Site", "Municipality", "Property", "Hbg City", "Year entered", "Bid"],
        ["01-000-001", "1 Synthetic St", "City", "Land", "", "1997", ""], ["01-000-002", "2 Synthetic St", "City", "Land", "", "2026", "Bid"]])
    assert [(r.parcel, r.address) for r in recs] == [("01-000-001", "1 Synthetic St")] and a.excluded_status == 1


def test_lake_mi_leaves_out_what_the_public_cannot_buy():
    head = ["# of Prop", "PID #", "Township", "Legal", "BUILDABLE (B) OR\nNON BUILDABLE (NB)", "Address", "Price"]
    recs, a = _table("mi_lake_county_landbank", [
        head, ["1", "11-000-001-00", "", "LOT 1", "NB", "", "5 0.00"], ["2", "11-000-002-00", "", "LOT 2", "NB", "", "NFS"],
        ["3", "11-000-003-00", "", "LOT 3. ONLY PARCEL 11-000-009-00 CAN BUY.", "NB", "", "50.00"],
        ["4", "11-000-004-00", "", "LOT 4", "NB", "", "-"]])
    assert [(r.parcel, r.amount) for r in recs] == [("11-000-001-00", 50.0)] and a.excluded_status == 3


def test_waukesha_reads_the_key_and_the_lowest_offer():
    recs, _, _ = _lines("wi_waukesha_county_owned", ["TAX KEY: ABCV 0001.002 Map Link 2023 $28,800", "YEAR VALUE"])
    assert [(r.parcel, r.amount) for r in recs] == [("ABCV 0001.002", 28800.0)]


def test_a_coloured_row_is_marked_and_yellow_is_not(monkeypatch):
    words = [{"text": t, "x0": 1, "x1": 9, "top": y, "bottom": y + 8} for t, y in (("01000000000001", 10), ("01000000000002", 30), ("01000000000003", 50))]
    rects = [{"fill": True, "non_stroking_color": c, "height": 12, "top": y, "bottom": y + 12}
             for c, y in (((1.0, 1.0, 0.0), 8), ((0.57, 0.81, 0.31), 28), ((0.0, 0.69, 0.94), 48))]

    class Page:
        def __init__(self): self.rects = rects
        def extract_words(self): return words

    class Pdf:
        pages = [Page()]
        def __enter__(self): return self
        def __exit__(self, *a): return False
    pdfplumber = pytest.importorskip("pdfplumber")
    monkeypatch.setattr(pdfplumber, "open", lambda *_: Pdf())
    cfg = CFG["mo_jefferson_county_trustee"]
    assert T.pdf_marked_ids(b"", cfg.id_pattern, cfg.offered_fills) == {"01000000000002", "01000000000003"}


def test_monroe_keeps_every_parcel_its_sale_date_and_never_the_owner():
    recs, _ = _table("pa_monroe_repository_auction", [
        ["Parcel id", "Owner", "Legal Description", "Map #"], ["01.21.1.45", "SYNTHETIC PERSON", "", "00000000000000"],
        ["05-4.1.14.12-9", "SYNTHETIC PERSON", "LOT 68", "00000000000001"]])
    # 2026-12-27: the parcel is the list's Map # (the county PIN, joinable to its parcel map); the tax code stays case_no.
    assert [(r.case_no, r.parcel, r.legal_desc, str(r.sale_date), r.amount) for r in recs] == [
        ("01.21.1.45", "00000000000000", None, "2027-02-10", None), ("05-4.1.14.12-9", "00000000000001", "LOT 68", "2027-02-10", None)]
    assert all(r.record_source == "auction" and r.owner_name is None for r in recs)
