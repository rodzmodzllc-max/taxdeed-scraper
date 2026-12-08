"""Reader safety (2026-12-08): a read that lost rows is never COMPLETE or EMPTY,
a cell that is not one figure is no amount, and one read never closes most of a
county. Every value here is SYNTHETIC."""
import csv
import json
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(REPO / "scripts"), str(REPO)]

try:
    import playwright.sync_api  # noqa: F401
except ImportError:   # only parsing is tested here (same stub as test_data_accuracy_fl.py)
    import types
    _pw, _sa = types.ModuleType("playwright"), types.ModuleType("playwright.sync_api")
    _sa.sync_playwright, _sa.TimeoutError = None, TimeoutError
    sys.modules.setdefault("playwright", _pw)
    sys.modules.setdefault("playwright.sync_api", _sa)

import harvest_expansion as HE  # noqa: E402
import harvest_laft_hillsborough as HB  # noqa: E402
import harvest_laft_html as WEB  # noqa: E402
import harvest_laft_leon as LEON  # noqa: E402
import harvest_laft_pdfs as PDF  # noqa: E402
import harvest_laft_portals as PORTALS  # noqa: E402
import harvest_laft_realtdm as RTDM  # noqa: E402
import harvest_laft_stlucie as STL  # noqa: E402
import harvest_tx_county_sales as TXC  # noqa: E402
import laft_lifecycle as LC  # noqa: E402
import laft_status as LS  # noqa: E402
import sync_state_inventory as SI  # noqa: E402
from harvesters import texas_vendors as V, tx_sale_tables as T  # noqa: E402
from harvesters.money import FIGURE, acres, figure  # noqa: E402
from harvesters.otc.adapters import expansion as EX, tabular as TB, tax_sale_info as TSI  # noqa: E402

NOW = datetime(2026, 12, 8, tzinfo=timezone.utc)


# ---------------------------------------------------------------- 1. GovEase

class Fetcher:
    requests = 0

    def __init__(self, pages):
        self.pages = pages

    def request(self, url, data=None, **_):
        for key, body in self.pages:
            if key in url:
                if isinstance(body, Exception):
                    raise body
                return body if isinstance(body, bytes) else body.encode()
        raise V.FetchError(url, "TRANSPORT", "x")


def govease(parcels, unreadable=(), page="<div>Property Description</div><div>Account Number: R00{0} Suit No. T-2019-{0}</div>"):
    row = ('<tr role="row" class="odd"><td>{1}</td><td>12 OAK</td><td>$5,000.00</td>'
           '<td><a href="/tx/txsmith/99/openparcel/{0}">v</a></td></tr>')
    table = ('<table id="dt-auctions"><thead><tr><th>Parcel #</th><th>Parcel Address</th><th>Minimum Bid</th><th></th></tr></thead>'
             "<tbody>" + "".join(row.format(i, p) for i, p in enumerate(parcels)) + "</tbody></table>")
    pages = [(V.GOVEASE_SEED, '<option value="tx|txsmith|99">TX - Smith</option>'), ("99/browse", table)]
    pages += [(f"openparcel/{i}", V.FetchError("u", "TRANSPORT", "x") if i in unreadable else page.format(i))
              for i in range(len(parcels))]
    stats = {}
    rows = V.harvest_govease(Fetcher(pages), stats, county_slugs=["txsmith"])
    return [(r["account_number"], r["cause_number"]) for r in rows], stats["county_entries"][0]


def test_govease_unread_parcel_page_makes_no_row_and_an_incomplete_county():
    assert govease(["DC-19-001", "DC-19-002"])[1]["status"] == "COMPLETE"
    rows, unit = govease(["DC-19-001", "DC-19-002"], unreadable={1})
    assert rows == [("R000", "T-2019-0")]            # the suit number is never stored as the account
    assert (unit["status"], unit["error_category"]) == ("INCOMPLETE", "PARSE_UNREAD_ROWS")
    assert govease(["T-2019-0"], unreadable={0})[1]["status"] == "INCOMPLETE"      # never EMPTY
    assert govease(["T-2019-0"], page="<div>Address</div><div>1 OAK</div>")[1]["status"] == "INCOMPLETE"   # no account


def test_govease_page_limit_is_incomplete(monkeypatch):
    monkeypatch.setattr(V, "GOVEASE_PAGE_LIMIT", 1)
    assert govease([f"T-2019-{i}" for i in range(50)])[1]["status"] == "INCOMPLETE"


# ---------------------------------------------------------------- 4. one money parser

FIGURES = {"$3,521.44": 3521.44, " 3521.44 ": 3521.44, "$ 1,200": 1200.0, "$3,521.44*": 3521.44, "0": 0.0, "800": 800.0}
NOT_FIGURES = ("", "8 N 93 62 28", "$5,000 plus 2025 taxes", "Call 904-555-0100", "SOLD 05/12/2026", "($500.00)", "66 x 132",
               "$1,200.00 + $10.00", "1,200-1,500", "12,34", "See note 3", "2 parcels")


def test_a_figure_is_the_whole_cell_or_nothing():
    assert {k: figure(k) for k in FIGURES} == FIGURES
    assert [figure(t) for t in NOT_FIGURES] == [None] * len(NOT_FIGURES)
    assert figure(12) == 12.0 and figure(True) is None and figure(float("nan")) is None and figure(-1) is None
    assert (acres("2.5 AC"), acres("0.25 +/-"), acres("66 x 132")) == (2.5, 0.25, None)


PS_FILES = ("harvest_all_counties.ps1", "harvest_okaloosa_bid4assets.ps1", "sync-laft-to-supabase.ps1",
            "sync-certificates-to-supabase.ps1")


def _tonum(name):
    text = (REPO / "scripts" / name).read_text(encoding="utf-8")
    return re.search(r"function ToNum\(\$s\) \{.*?\n\}", text, re.S).group(0)


@pytest.mark.parametrize("name", PS_FILES)
def test_powershell_tonum_carries_the_same_pattern(name):
    assert f"'^{FIGURE}$'" in _tonum(name)


@pytest.mark.skipif(not shutil.which("pwsh"), reason="pwsh not installed")
def test_powershell_tonum_answers_the_same():
    cells = list(FIGURES) + [t for t in NOT_FIGURES]
    quoted = ",".join("'" + c.replace("'", "''") + "'" for c in cells)
    for name in PS_FILES:
        script = _tonum(name) + f"\nConvertTo-Json -Compress @(@({quoted}) | ForEach-Object {{ $n = ToNum $_; if ($null -eq $n) {{ 'none' }} else {{ [string]$n }} }})"
        out = subprocess.run(["pwsh", "-NoProfile", "-Command", script], capture_output=True, text=True, timeout=120)
        got = [None if x == "none" else float(x) for x in json.loads(out.stdout)]
        assert got == [figure(c) for c in cells], name


# ---------------------------------------------------------------- close-out backstop

JUNK = ("OR3371PG1861", "5.00FTTHS88DEG38'10", "PAGE1", "T10RB757PG1282", "1/2SEC12DESCASEAS")
REAL = ("042S306001005014", "01-44-26-06-00061.0060", "R01754-410", "484115-AK-7180", "19E17S35 2B0E0 0330", "2026-4131TD",
        "2023 TD 000654", "20-07S-04W-4212-0100-0010", "94-30164-T-D", "00000420976000000", "560", "7809")


def test_identifier_gate():
    for kind in ("parcel", "case_no"):
        assert [x for x in REAL if not LS.plausible_identifier(x, kind=kind)] == []
        assert [x for x in JUNK if LS.plausible_identifier(x, kind=kind)] == []


def test_identifier_gate_passes_every_parcel_in_the_data_files():
    bad = 0
    for path in sorted((REPO / "data").glob("*.csv")):
        with path.open(newline="", encoding="utf-8", errors="replace") as f:
            for row in csv.DictReader(f):
                bad += sum(1 for k in ("parcel", "parcel_id", "case_no") if row.get(k) and re.search(r"\d", row[k])
                           and not LS.plausible_identifier(row[k], kind="case_no"))
    assert bad == 0


def fl_plan(observed_n, stored, *, status="COMPLETE", signal=None):
    gate = {"status": status, "observed_ok": True, "closeout_ok": True, "units": {"fl_laft_pdfs": status},
            "entry": {"source_id": "fl_laft_pdfs", "county": "Synth", "status": status, "empty_signal": signal}}
    seen = {f"2099XX{i:06d}TDAX": {"case_no": f"2099XX{i:06d}TDAX", "parcel": f"01-02-03-{i:04d}"} for i in range(observed_n)}
    db = [{"id": i, "county": "Synth", "status": "active", "source_id": "fl_laft_pdfs", **r} for i, r in enumerate(stored)]
    return LC.plan_lifecycle({"Synth": gate}, {"Synth": seen}, db)


def numbered(n):
    return [{"case_no": f"2099XX{i:06d}TDAX", "parcel": f"01-02-03-{i:04d}"} for i in range(n)]


def test_florida_junk_rows_close_beside_the_real_ones():
    """5 real rows read of 22 stored: the 17 pieces of legal descriptions close."""
    # Pieces the identifier gate knows, and pieces it cannot tell from a parcel:
    # those are keyed by 'parcel' in a list whose properties are all numbered.
    pieces = [{"case_no": re.sub(r"[^A-Z0-9]", "", j), "parcel": j} for j in JUNK]
    pieces += [{"case_no": f"964{i}", "parcel": f"96-4{i}"} for i in range(12)]
    plan = fl_plan(5, numbered(5) + pieces)
    assert len(plan.close) == 17 and not plan.refused_counties


def test_florida_backstop():
    plan = fl_plan(4, numbered(10))
    assert plan.close == [] and plan.refused_counties == {"Synth": 6}
    assert len(fl_plan(5, numbered(10)).close) == 5               # half is not more than half
    assert len(fl_plan(1, numbered(4)).close) == 3                # a small county is not guarded
    assert len(fl_plan(0, numbered(10), status="EMPTY", signal="empty_marker").close) == 10
    assert fl_plan(0, numbered(10), status="EMPTY", signal="empty_table").close == []   # a bare table states nothing


def test_state_backstop(capsys):
    sid = "wi_green_tax_deed_sales"
    stored = [{"id": i, "state": "WI", "county": "Green", "source": "auction", "harvester_source": sid, "status": "active",
               "case_no": f"23-100 {i:04d}.0000"} for i in range(8)]
    harvested = [{k: r[k] for k in ("state", "source", "county", "case_no")} for r in stored]

    def close(n, rows=stored, source=sid):
        units = {f"{source}|Green": "COMPLETE", (source, "Green"): "COMPLETE"}
        return SI.plan_close("WI", harvested[:n], rows, units, {source}, today="2026-12-08")
    assert len(close(4)) == 4
    assert close(3) == []
    assert "close-out refused for 1 list(s) - 5 row(s)" in capsys.readouterr().out      # counts only
    past = [dict(r, sale_date="2026-11-01") for r in stored]
    assert len(close(0, past)) == 8                                # a past sale day leaves every list
    junk = stored[:3] + [dict(r, case_no="PAGE 1") for r in stored[3:]]
    assert len(close(3, junk)) == 5
    assert {"wi_dane_tax_deed_auction", "pa_fayette_repository", "tx_lgbs"} <= SI.row_status_sources()
    assert sid not in SI.row_status_sources()


# ---------------------------------------------------------------- 6. rejected rows

class Recorder:
    def __init__(self):
        self.calls = []

    def __getattr__(self, name):
        return lambda *a, **k: self.calls.append(name)


def test_portal_rows_without_a_mapped_identifier_are_never_empty():
    data = [{"Status": "LANDS AVAILABLE FOR TAXES", "CaseNumber": f"2099-{i}TD", "ParcelId": f"12-34-{i:04d}"} for i in range(3)]
    rows, meta = PORTALS.kendo_rows({"Data": data, "Total": 3}, "Synth", "u")
    meta["read"] = 3
    assert rows == [] and PORTALS.classify(meta)[0] == "INCOMPLETE"


def test_leon_entries_without_the_mapped_fields_are_counted():
    feed = {"data": [{"New_Cert": "12", "ParcelNumber": "1122"}] * 4}
    rows = LEON.parse_payload(feed)
    assert rows == [] and LEON.unread_entries(feed, rows) == 4


def test_st_lucie_unread_rows_and_second_page():
    table_id = re.search(r"#([\w\-]+)", STL.RESULTS_TABLE_SELECTOR).group(1)
    head = "<tr>" + "".join(f"<th>{h}</th>" for h in ("Case #", "Parcel ID", "Certificate #", "Current Status")) + "</tr>"

    def read(body):
        rows, out = STL._parse_results_with_outcome(f"<table id='{table_id}'>{head}{body}</table>")
        rec = Recorder()
        STL.record_outcome(rec, rows, out)
        return len(rows), rec.calls
    row = "<tr><td>99-101</td><td>3422-101</td><td>101</td><td>LA</td>{}</tr>"
    pager = "<tr><td colspan=4>{}</td></tr>"
    assert read(row.format("")) == (1, ["complete"])
    assert read(row.format("") + pager.format("<a>1</a>")) == (1, ["complete"])
    assert read(row.format("") + pager.format("<a>1</a> <a>2</a>"))[1] == ["incomplete"]
    assert "empty" not in read(row.format("<td>View</td>"))[1] and "complete" not in read(row.format("<td>View</td>"))[1]


@pytest.mark.parametrize("body", [[["Loading..."]], [["99-1", "U-1", "5", "x"]]])
def test_hillsborough_unread_table_is_never_empty(body):
    rows, out = HB._parse_results_with_outcome(["Case Number", "Parcel ID", "Opening Bid"], body, "x")
    rec = Recorder()
    HB.record_outcome(rec, rows, out)
    assert rows == [] and not {"empty", "complete"} & set(rec.calls)


def test_mvba_online_item_without_an_account_is_incomplete():
    auction = {"id": 1, "item_count": 2, "completed": 0, "title": "SMITH COUNTY ONLINE AUCTION", "starts": "2099-01-05 10:00"}

    def read(*descriptions, **over):
        items = [{"auction_id": 1, "description": d, "minimum_bid": "5000.00"} for d in descriptions]
        book = V.UnitBook()
        rows, info = V.harvest_mvba_online(Fetcher([("api/auctions", json.dumps({"data": [dict(auction, **over)]})),
                                                    ("getitems", json.dumps({"total_pages": 1, "items": items})), ("", b"<html>")]), book)
        return len(rows), {c: u["status"] for c, u in book.units.items()}, info.get("error")
    good = "Account No. R1234, Lot 1, Smith County, Texas"
    assert read(good) == (1, {"Smith": "COMPLETE"}, None)
    assert read(good, "** WITHDRAWN FROM SALE ** " + good) == (1, {"Smith": "COMPLETE"}, None)
    assert read(good, "Acct. R1, Lot 1, Smith County, Texas") == (1, {"Smith": "INCOMPLETE"}, None)
    assert read("Acct. R1, Lot 1, Smith County, Texas") == (0, {"Smith": "INCOMPLETE"}, None)
    assert read("Account No. R1, Lot 1", title="PUBLIC SALE") == (0, {}, "ITEMS_WITHOUT_COUNTY")


def test_tax_sale_info_lot_without_a_parcel_is_incomplete():
    cfg = next(c for c in EX.MI_TSI_AUCTIONS if c.county == "Bay")
    index = ('UPCOMING AUCTIONS<div class="entry"><div class="entry-meta">August 4, 2099</div>'
             '<a href="/listings/catalog/7">Bay</a></div>PAST AUCTIONS')

    def read(body):
        TSI._PAGE_CACHE.clear()
        res = TSI.fetch_county(cfg, lambda u: index if u == TSI.AUCTIONS_URL else ",".join(TSI.HEADER) + "\n" + body, retrieved_at=NOW)
        return res.outcome, len(res.records)
    good, bad = '2,"$900",09-1,Bay,2 OAK,LOT,,\n', '1,"$5,000.00",TBD,Bay,1 OAK,LOT,,\n'
    assert (read(good), read(good + ",,,,,,,\n"), read(bad), read(bad + good)) == (
        ("COMPLETE", 1), ("COMPLETE", 1), ("INCOMPLETE", 0), ("INCOMPLETE", 1))


# ---------------------------------------------------------------- 2, 3, 8. Florida PDFs

X = (40, 190, 290, 390, 560)
HEAD = ["Tax Deed #", "Sale Date", "Initial Bid", "Parcel #"]


def grid_pdf(*pages):
    """A hand-built PDF: each page (text lines, table rows) with ruled cells; a
    line break in a cell is a second text line."""
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for lines, rows in pages:
        y, text, rules = 750, [], []
        for ln in lines:
            text.append((40, y, ln))
            y -= 20
        for row in rows:
            for k, cell in enumerate(row):
                text += [(X[k] + 4, y - 10 - 11 * i, part) for i, part in enumerate(cell.split("\n"))]
            rules += [(a, y, b, y - 28) for a, b in zip(X, X[1:])]
            y -= 28
        body = "BT /F1 9 Tf " + " ".join(f"1 0 0 1 {a} {b} Tm ({t}) Tj" for a, b, t in text) + " ET " + " ".join(
            f"{a} {b} {c - a} {d - b} re S" for a, b, c, d in rules)
        objs.append(f"<< /Length {len(body)} >>\nstream\n{body}\nendstream")
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {len(objs)} 0 R /Resources << /Font << /F1 3 0 R >> >> >>")
        kids.append(f"{len(objs)} 0 R")
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"
    out, offs = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offs)
    return (out + f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF").encode("latin-1")


def pdf_rows(a, b):
    return [[f"2099-{i:05d}", "01/02/2099", f"${i},000.00", f"12-25-16-{i:04d}"] for i in range(a, b)]


def read_pdf(*pages):
    return PDF.extract_rows_with_outcome(grid_pdf(*pages), "Pasco", "https://example.gov/l.pdf")


def test_pdf_second_page_without_a_header_is_read():
    rows, out = read_pdf((["LIST OF LANDS AVAILABLE"], [HEAD] + pdf_rows(1, 6)), ([], pdf_rows(6, 11)))
    assert [r["case_no"] for r in rows] == [f"2099-{i:05d}" for i in range(1, 11)] and not out.get("unread")


def test_pdf_wrapped_parcel_is_joined_and_an_unnumbered_row_is_counted():
    body = pdf_rows(1, 4)
    body[1][3] = "12-25-16-0002-\n00100-0010"
    rows, out = read_pdf((["LIST"], [HEAD] + body))
    assert [r["parcel"] for r in rows] == ["12-25-16-0001", "12-25-16-0002-00100-0010", "12-25-16-0003"] and not out.get("unread")
    body = pdf_rows(1, 4)
    body[1][0] = ""
    rows, out = read_pdf((["LIST"], [HEAD] + body))
    assert len(rows) == 2 and out["unread"] == 1                # a real property left out: not COMPLETE


def test_pdf_empty_wording_beside_rows_keeps_the_rows_and_is_not_complete():
    rows, out = read_pdf((["If there are no properties listed below, check again next month."], [HEAD] + pdf_rows(1, 4)))
    assert len(rows) == 3 and not out["empty_marker"]
    assert out["unread"]


# ---------------------------------------------------------------- 5. RealTDM price

def test_realtdm_price_is_only_the_figure_after_its_own_label():
    price = RTDM._extract_purchase_price
    assert price(b"<div><div><span>Purchase Price</span><span></span></div><div><span>Surplus</span><span>$48,120.55</span></div></div>") in (None, "")
    assert price(b"<table><tr><td>Purchase Price</td><td>Contact Clerk</td></tr><tr><td>Assessed Value</td><td>$91,000.00</td></tr></table>") in (None, "")
    got = price(b"<table><tr><td>OPENING BID</td><td>$2,000.00</td><td>PURCHASE PRICE</td><td>$4,829.88</td></tr></table>")
    assert "4,829.88" in str(got) or got == 4829.88


# ---------------------------------------------------------------- 7, 8, 10. Florida web pages

def table(heads, rows):
    return ("<table><tr>" + "".join(f"<th>{h}</th>" for h in heads) + "</tr>"
            + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows) + "</table>")


def web(html, county="Indian River"):
    rows, out = WEB.extract_rows_with_outcome(html.encode(), county, "https://example.gov/")
    return [r.get("case_no") or r.get("parcel") for r in rows], out


H3 = ["Case #", "Parcel ID", "Opening Bid"]


def test_web_empty_wording_of_another_section_does_not_hide_the_list():
    html = ("<h2>Tax Deed Sales</h2><p>There are no properties scheduled for sale at this time.</p>"
            "<h2>List of Lands Available for Taxes</h2>" + table(H3, [["2099-5TD", "01-2S-03-0001", "$3,000.00"]]))
    ids, out = web(html)
    assert ids == ["2099-5TD"] and not out["empty_marker"]


def test_web_coming_sale_is_not_a_listing():
    html = ("<h2>Upcoming Tax Deed Sales</h2>"
            + table(["Case #", "Sale Date", "Parcel ID", "Opening Bid"], [["2099-5TD", "01/20/2099", "01-2S-03-0001", "$3,000.00"]])
            + "<h2>List of Lands Available</h2><p>The list is currently empty.</p>")
    assert web(html, "Wakulla")[0] == []


def test_web_every_table_with_the_list_header_is_read():
    html = "".join(f"<h3>{y}</h3>" + table(H3, [[f"{y}-1TD", f"01-2S-03-{y}", "$3,000.00"]]) for y in (2098, 2099))
    assert web(html)[0] == ["2098-1TD", "2099-1TD"]


def test_web_parcel_id_number_header_and_an_unreadable_row():
    ids, out = web(table(["Parcel ID Number", "Sale Date", "Opening Bid"], [["01-2S-03-0001", "01/02/2020", "$3,000.00"]]))
    assert len(ids) == 1 and not out.get("unread")
    long = "01-2S-03-0002, 01-2S-03-0003 and 01-2S-03-0004 (three parcels sold together as one)"
    ids, out = web(table(H3, [["2099-1TD", "01-2S-03-0001", "$3,000.00"], ["2099-2TD", long, "$3"]]))
    assert ids == ["2099-1TD"] and out["unread"] == 1


# ---------------------------------------------------------------- 9, 10. tabular lists

def source(sid):
    return next(s for group in EX.SOURCES.values() for s in group if s.config.source_id == sid)


def run_html(sid, html, tmp_path):
    f = tmp_path / "list.html"
    f.write_text(html, encoding="utf-8")
    status, recs, *_ = HE.run_source(source(sid), None, None, retrieved_at=NOW, fixture=str(f))
    return status, [r.case_no for r in recs]


MORGAN = (REPO / "tests/python/fixtures/expansion/co_morgan.html").read_text(encoding="utf-8")


def test_lists_without_an_id_pattern_refuse_totals_and_notes(tmp_path):
    cert = ["2023-00123", "2023-00124"]
    assert run_html("co_morgan_county_held_certificates", MORGAN, tmp_path) == ("COMPLETE", cert)
    note = "<tr>" + "<td></td>" * 4 + "<td>{}</td><td></td><td>$123,456.78</td></tr></table>"
    for text in ("TOTAL", "Page 2 of 3", "Certificates marked * were redeemed", "12/01/2026", "$1,329.23"):
        html = MORGAN.replace("</table>", note.format(text))
        assert run_html("co_morgan_county_held_certificates", html, tmp_path) == ("COMPLETE", cert), text
    for good in REAL:
        assert TB.identifier_like(good), good


def test_a_second_table_of_the_same_list_is_incomplete(tmp_path):
    own = re.search(r"<table.*?</table>", MORGAN, re.S).group(0)
    html = MORGAN + own.replace("2023-00123", "2023-00999")
    assert run_html("co_morgan_county_held_certificates", html, tmp_path)[0] == "INCOMPLETE"
    assert run_html("co_morgan_county_held_certificates", MORGAN + own, tmp_path)[0] == "COMPLETE"   # the same rows twice


def test_a_rejected_identifier_that_is_one_is_counted():
    adapter = TB.TabularListAdapter(EX.PA_FAYETTE_REPOSITORY)
    recs = adapter.parse_rows([["PARCEL", "DESCRIPTION", "Comments", "Min. Bid"], ["01-02-0003", "x", "", "$500.00"],
                               ["01-02-0004 & 01-02-0005", "x", "", "$600.00"], ["Bids are taken until noon 2026", "", "", ""],
                               ["PARCEL", "DESCRIPTION", "Comments", "Min. Bid"]], retrieved_at=NOW)
    assert [r.case_no for r in recs] == ["01-02-0003"] and (adapter.rejected_ids, adapter.unread_rows) == (2, 1)


def test_navajo_line_that_opens_with_a_parcel_and_does_not_match_is_incomplete(tmp_path):
    def read(*lines):
        f = tmp_path / "list.pdf"
        f.write_bytes(grid_pdf((lines, [])))
        status, recs, *_ = HE.run_source(source("az_navajo_back_tax_auction"), None, None, retrieved_at=NOW, fixture=str(f))
        return status, len(recs)
    good = ("PARCEL # Minimum Due", "103-12-001 SYNTH LOT 1 $1,250.00", "Page 1 of 1")
    assert read(*good) == ("COMPLETE", 1)
    assert read(*good, "103-12-002 SYNTH", "LOT 2 $2,000.00") == ("INCOMPLETE", 1)


# ---------------------------------------------------------------- 11. Texas sale documents

TX_HEAD = ["Cause No.", "Style", "Legal Description", "Account Number", "Adjudged Value", "Minimum Bid"]


def tx(**over):
    row = dict(zip(TX_HEAD, ["T-2099-101", "COUNTY VS DOE", "LOT 1 BLK 2 SYNTH ADDN", "R000121", "$20,000.00", "$5,000.00"]))
    row.update({{"style": "Style", "legal": "Legal Description", "value": "Adjudged Value", "bid": "Minimum Bid"}[k]: v
                for k, v in over.items()})
    res = T.read_tables([[TX_HEAD, list(row.values())]])
    res.chars = 100
    return res, V.document_status(res)[0]


def test_tx_status_word_inside_a_name_is_not_a_status():
    res, status = tx(style="COUNTY VS REDEEMED SYNTH CHURCH")
    assert len(res.rows) == 1 and status == "COMPLETE"
    for mark in (dict(style="PULLED"), dict(bid="SOLD"), dict(legal="LOT 1 BLK 2 - WITHDRAWN"), dict(legal="LOT 1\nREDEEMED"),
                 dict(style="COUNTY VS DOE CANCELLED"), dict(legal="*** SOLD 1/5 ***")):
        res, status = tx(**mark)
        assert res.rows == [] and res.skipped_status == 1 and status == "EMPTY", mark
    res, status = tx(legal="LOT 5 STAYED ACRES")
    assert res.rows == [] and status == "INCOMPLETE"             # the row does not say: never EMPTY


def test_tx_mvba_party_name_is_not_a_withdrawal():
    item = {"description": "Account No. R1234, Lot 1 ::::: Suit No. 22-1, County vs Redeemed Synth Church", "minimum_bid": "5000.00"}
    row, why = V.mvba_item_row(item, auction={"title": "SMITH COUNTY ONLINE AUCTION"})
    assert why == "row" and row["min_bid"] == 5000.0


def test_tx_amounts():
    assert T.money("$12, 345.00") == 12345.0 and T.money("$1\n2,345.67") is None and T.money("$ 1 2,345.67") is None
    assert T.money("$48,000 2024 taxes") == 48000.0 and T.money("CANCEL\n$16,626.38") == 16626.38
    assert tx(value="N/A - see 2023 CAD")[0].rows[0].value is None and tx(value="See Tract 2")[0].rows[0].value is None
    assert tx(value="175110")[0].rows[0].value == 175110.0


def test_tx_pages_past_the_limit_are_incomplete():
    page = (["Delinquent tax sale"], [HEAD])
    res = T.read_pdf(grid_pdf(page, page, page), max_pages=2)
    assert res.pages_unread == 1 and V.document_status(res) == ("INCOMPLETE", "PAGES_UNREAD")
    assert V.incomplete_category("PAGES_UNREAD") == "PARSE_UNREAD_ROWS"


# ---------------------------------------------------------------- 12. Randall

def test_randall_account_never_takes_digits_of_the_description():
    text = ("STRUCK OFF PROPERTY: Account Number Description Minimum Bid at Sale\n1. 117823 40 ft of Lot 7 $5,000.00\n"
            "2. 1 17824 2.5 acres Sec 4 $6,000.00\nBID SUBMISSION")
    rows, _ = TXC.parse_randall_text(text, "u")
    assert [(r["account_number"], r["legal_description"]) for r in rows] == [("117823", "40 ft of Lot 7"), ("117824", "2.5 acres Sec 4")]
