"""New sources round (2026-12-28): Caddo Parish LA sealed-bid notices, Greene County MO post-third list, Manitowoc,
St. Croix and Wood County WI. Every row here is SYNTHETIC, in the live layout; no property, name or parcel is real."""
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]

import harvest_expansion as H  # noqa: E402
from harvesters.ledgers import SOURCE_LEDGERS, Ledger  # noqa: E402
from harvesters.otc.adapters import expansion as EX, tabular as T  # noqa: E402

AT = datetime(2026, 12, 28, 12, tzinfo=timezone.utc)

CADDO_TEXT = """The Parish of Caddo hereby announces that it has received a request to sell its tax title interest in certain properties due to
unpaid taxes. An opening of sealed bids for the purchase of these properties will begin at 9:30 a.m. on Friday, January
22, 2027, on the first floor of the Government Plaza Building. No minimum bid is set.
Certified funds for the following parcels must include the bid amount and costs shown below
Property 9001: - COSTS - $405.00, Lot 1, Sample Subdivision (100000-001-0001-00) (60 day notice)
Property 9002: - COSTS - $410.00, Lot 2 and one half of adj alley, Block A, Sample Subdivision (100000-002-
0002-00) (60 day notice)
Property 9003: - COSTS - $405.00, Lot 3, Block 4, Sample Subdivision (100000-003-0003-00) (60
day notice)
"""

MANITOWOC_TEXT = """FOR SALE BY MANITOWOC COUNTY
Class One Notice, 1st Round
TAX FORECLOSED REAL ESTATE
City of Sampletown 000-000-000-001.00 Appraised Value $10,000.00
Parcel IR2026-99 1 Sample Rd Sampletown
For further information contact the Manitowoc County Public Works Department.
Sealed bids will be received at the Manitowoc County Clerk's office at 1010 S 8th Street, Manitowoc until
9am on Monday, 01.11.2027. The parcel described will be sold to the person offering the highest bid.
"""

STCROIX_HTML = """<html><body><h2>Properties - With Bid Deadline</h2><p>There are currently no tax deeded properties open for bids</p>
<h2>Properties &ndash; No Bid Deadline</h2><h3>Town of Sample</h3><p><b>PIN# 000-0000-00-001:</b></p><p>Description:</p>
<p>SEC 1 T1N R1W SAMPLE PARCEL</p><p>Minimum Bid Required:</p><p>$175</p><p>To view parcel maps, visit our</p></body></html>"""

WOOD_HTML = """<html><body><h2>Sealed Bid Sales</h2><p>There are no sealed bids available at this time.</p>
<h2>Over the Counter Sales</h2><p>Offers may be turned in at any time.</p>
<div><span>0000001A</span><span>-</span><span>Village of Sample</span></div><div>Street Address:</div><div>1 SAMPLE DR</div>
<div>Description:</div><div>S1 T1 R1E LOT 1, SAMPLE CSM</div><div>Minimum Bid:</div><div>$1,000.00</div>
<div>Sale Form</div><footer>Wood County Information 400 Market Street 2026</footer></body></html>"""


def _blocks(cfg, text):
    missed = []
    rows = T.text_block_rows(text, cfg.block_start, cfg.line_pattern, cfg.line_columns, id_pattern=cfg.id_pattern,
                             unread=missed)
    return T.TabularListAdapter(cfg).parse_rows(rows, retrieved_at=AT), missed


def test_caddo_reads_every_property_including_a_number_broken_across_lines():
    cfg = EX.LA_CADDO_ADJUDICATED_BIDS
    recs, missed = _blocks(cfg, CADDO_TEXT)
    assert not missed
    assert [r.case_no for r in recs] == ["100000-001-0001-00", "100000-002-0002-00", "100000-003-0003-00"]
    assert all(r.amount is None and r.record_source == "auction" and not r.validate() for r in recs)
    assert T.text_sale_date(CADDO_TEXT, cfg).isoformat() == "2027-01-22"


def test_greene_skips_the_owner_before_the_parcel_and_keeps_tax_as_published():
    cfg = EX.MO_GREENE_POST_THIRD
    lines = ["Owner Parcel Location Description Tax", "00-00-00-000-001 N Sample Ave $600.85",
             "Sample, Person 00-00-00-000-002 E Sample St $538.90", "00-00-00-000-003 $9,999.99 *",
             "Updated: 10/9/2026 Sample"]
    rows = T.text_line_rows(lines, cfg.line_pattern, cfg.line_columns, id_pattern=cfg.id_pattern)
    recs = T.TabularListAdapter(cfg).parse_rows(rows, retrieved_at=AT)
    assert [(r.parcel, r.address, r.amount) for r in recs] == [("00-00-00-000-001", "N Sample Ave", 600.85),
                                                               ("00-00-00-000-002", "E Sample St", 538.90),
                                                               ("00-00-00-000-003", None, 9999.99)]
    assert not any("Person" in (r.address or "") for r in recs)
    assert all(r.owner_name is None and r.record_source == "laft" for r in recs)
    assert T.text_as_of("\n".join(lines), cfg).isoformat() == "2026-10-09"


def test_manitowoc_reads_the_parcel_and_its_bid_deadline():
    cfg = EX.WI_MANITOWOC_FORECLOSED
    recs, missed = _blocks(cfg, MANITOWOC_TEXT)
    assert not missed
    assert [(r.parcel, r.address, r.amount) for r in recs] == [("000-000-000-001.00", "1 Sample Rd Sampletown", 10000.0)]
    assert T.text_sale_date(MANITOWOC_TEXT, cfg).isoformat() == "2027-01-11"


def test_html_text_blocks_read_only_their_own_section(tmp_path):
    for cfg, html, want in ((EX.WI_STCROIX_TAX_DEED, STCROIX_HTML, [("000-0000-00-001", 175.0)]),
                            (EX.WI_WOOD_TAX_DEED_OTC, WOOD_HTML, [("0000001A", 1000.0)])):
        f = tmp_path / f"{cfg.source_id}.html"
        f.write_text(html, encoding="utf-8")
        src = next(s for s in EX.SOURCES["WI"] if s.config is cfg)
        status, recs, *_ = H.run_source(src, None, None, retrieved_at=AT, fixture=str(f))
        assert status == "COMPLETE" and [(r.parcel, r.amount) for r in recs] == want
        assert all(r.record_source == "laft" and not r.validate() for r in recs)


def test_html_text_blocks_without_the_section_heading_fail(tmp_path):
    f = tmp_path / "page.html"
    f.write_text("<html><body><p>Nothing here</p></body></html>", encoding="utf-8")
    src = next(s for s in EX.SOURCES["WI"] if s.config is EX.WI_WOOD_TAX_DEED_OTC)
    assert H.run_source(src, None, None, retrieved_at=AT, fixture=str(f))[0] == "FAILED"


def _caddo_run(monkeypatch, notices, page_links):
    """Run the hop reader over fake pages: notices = {pdf url: text}."""
    monkeypatch.setattr(T, "pdf_text", lambda data: notices[data.decode()[5:]])
    pages = {EX.LA_CADDO_ADJUDICATED_BIDS.list_url: "".join(f'<a href="{u}">Read More</a>' for u in page_links)}
    for i, u in enumerate(page_links):
        pdf = list(notices)[i]
        pages[u] = f'<a href="{pdf}">PROPERTY LIST</a><a href="https://www.google.com/x?{pdf}">cal</a>'
    src = next(s for s in EX.SOURCES["LA"] if s.config is EX.LA_CADDO_ADJUDICATED_BIDS)
    return H.run_hopped_documents(src, lambda u: pages[u], lambda u: b"%PDF-" + u.encode(), retrieved_at=AT,
                                  sleep=lambda s: None)


def test_caddo_reads_each_notice_with_its_own_date_and_skips_a_past_one(monkeypatch):
    past = CADDO_TEXT.replace("January\n22, 2027", "December\n1, 2026").replace("100000-", "200000-")
    later = CADDO_TEXT.replace("January\n22, 2027", "January 27, 2027").replace("100000-", "300000-")
    notices = {"https://caddo.gov/wp-content/uploads/2026/12/Public-Notice-1-for-1-22-2027.pdf": CADDO_TEXT,
               "https://caddo.gov/wp-content/uploads/2026/11/Public-Notice-0-for-12-1-2026.pdf": past,
               "https://caddo.gov/wp-content/uploads/2026/12/Public-Notice-2-for-1-27-2027.pdf": later}
    links = ["https://caddo.gov/event/adjudicated-property-sealed-bid-sale/",
             "https://caddo.gov/event/adjudicated-property-sealed-bid-sale-2/",
             "https://caddo.gov/event/adjudicated-property-sealed-bid-sale-3/"]
    status, recs, *_ = _caddo_run(monkeypatch, notices, links)
    assert status == "COMPLETE" and len(recs) == 6
    assert {str(r.sale_date) for r in recs} == {"2027-01-22", "2027-01-27"}
    assert not any(r.case_no.startswith("200000") for r in recs)


def test_caddo_with_no_notice_page_is_failed_never_empty(monkeypatch):
    src = next(s for s in EX.SOURCES["LA"] if s.config is EX.LA_CADDO_ADJUDICATED_BIDS)
    out = H.run_hopped_documents(src, lambda u: "<html></html>", lambda u: b"", retrieved_at=AT, sleep=lambda s: None)
    assert out[0] == "FAILED"


def test_the_round_is_wired_into_ledgers_and_runs():
    want = {"la_caddo_adjudicated_bids": Ledger.AUCTIONS, "mo_greene_post_third": Ledger.AVAILABLE,
            "wi_manitowoc_tax_foreclosed": Ledger.AUCTIONS, "wi_stcroix_tax_deed": Ledger.AVAILABLE,
            "wi_wood_tax_deed_otc": Ledger.AVAILABLE}
    for sid, ledger in want.items():
        assert SOURCE_LEDGERS[sid] == frozenset({ledger})
        assert sid in EX.NEW_SOURCE_IDS
    assert {c.source_id for c in EX.ROUND_1227_SOURCES} == set(want)
    run = {s.config.source_id for st in ("LA", "MO", "WI") for s in EX.SOURCES[st]}
    assert set(want) <= run
