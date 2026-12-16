"""Alabama (2026-12-07, docs/alabama.md): the Department of Revenue's county
transcripts. Every PDF here is built in the test with the live layout (column
positions, title lines) and made-up values: no real property, no real person."""
from __future__ import annotations

import json
import sys
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

pytest.importorskip("pdfplumber")
REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(REPO / "scripts"))
import harvest_expansion as HE  # noqa: E402
from harvesters.governance import inventory_status as IS, states  # noqa: E402
from harvesters.ledgers import Ledger, ledgers_for_source_id  # noqa: E402
from harvesters.otc.adapters import alabama_transcripts as A, expansion as EX  # noqa: E402

T = datetime(2026, 12, 7, 12, 0, tzinfo=timezone.utc)
TODAY = T.date()
AGENCY = "STATE OF ALABAMA-DEPARTMENT OF REVENUE-PROPERTY TAX DIVISION DATE : {}"
HEADS = ((18, "NAME"), (243, "CO."), (266, "YR."), (284, "C/S#"), (329, "CLASS"), (358, "CODE"), (387, "PARCEL ID"), (477, "DESCRIPTION"))
CFG = {c.label: c for c in A.TRANSCRIPTS}


def pdf(pages: list[list[tuple[float, float, str]]]) -> bytes:
    """A minimal PDF: each page a list of (x, y from the top, text), 7 pt Helvetica."""
    esc = lambda t: t.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")  # noqa: E731
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for items in pages:
        body = "BT /F1 7 Tf " + " ".join(f"1 0 0 1 {x} {600 - y} Tm ({esc(t)}) Tj" for x, y, t in items) + " ET"
        objs.append(f"<< /Length {len(body)} >>\nstream\n{body}\nendstream")
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 612] /Contents {len(objs)} 0 R "
                    "/Resources << /Font << /F1 3 0 R >> >> >>")
        kids.append(f"{len(objs)} 0 R")
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"
    out, offs = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offs)
    return (out + f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF").encode("latin-1")


def page(rows=(), day="11/25/2026", extra=()):
    """rows: (co, yr, cs, class, code, parcel, [description lines])."""
    items = [(150, 20, AGENCY.format(day)), (200, 30, A.HEADER_TITLE)]
    if rows or extra:
        items += [(x, 60, t) for x, t in HEADS]
    y = 80
    for co, yr, cs, cls, code, parcel, desc in rows:
        items += [(18, y, "SAMPLE PERSON NAME"), (243, y, co), (266, y, yr), (284, y, cs), (329, y, cls), (375, y, code)]
        if parcel:
            items.append((387, y, parcel))
        items += [(18, y + 10, "1200"), (170, y + 10, "987.65")]
        for i, d in enumerate(desc):
            items.append((477, y + 10 * i, d))
        y += 10 * max(len(desc), 2) + 4
    return items + [(x, y + dy, t) for x, dy, t in extra]


def row(serial="0001", yr="09", co="28", parcel="280000000000001", desc=("LOT 1 BLK 2", "SAMPLE SUB"), cls="2"):
    return (co, yr, f"{co}{yr}{serial}", cls, "21", parcel, list(desc))


def read(*pages, label="DeKalb", today=TODAY):
    p = A.read_file(CFG[label], pdf(list(pages)), retrieved_at=T, document_url="https://www.revenue.alabama.gov/x.pdf")
    return p, A.read_outcome(p, today=today)


# ---- the document ----
def test_rows_are_read_and_the_name_and_amount_columns_never_are():
    p, (status, cat, detail) = read(page([row(), row("0002", yr="26", desc=("LOT 3",))]), page([row("0003", yr="83")]))
    assert (status, cat, detail) == ("COMPLETE", None, None) and p.list_as_of == date(2026, 11, 25) and p.pages == 2
    a, b, c = p.records
    assert (a.county, a.case_no, a.parcel, a.legal_desc) == ("DeKalb", "28090001", "280000000000001", "LOT 1 BLK 2 SAMPLE SUB")
    assert [r.provenance["year_sold_to_state"] for r in (a, b, c)] == [2009, 2026, 1983]
    assert a.amount is None and a.amount_kind.value == "QUOTED_ON_APPLICATION" and a.address is None and a.sale_date is None
    assert not a.validate()
    stored = json.dumps([r.to_properties_row() for r in p.records], default=str)
    assert "SAMPLE PERSON" not in stored and "987.65" not in stored and "owner_name" not in stored
    out = a.to_properties_row()
    assert out["inventory_type"] == "STATE_HELD_TAX_LAND" and out["purchase_amount"] is None and out["list_as_of"] == "2026-11-25"


def test_the_layout_cut_is_made_before_any_text_exists():
    pages = A.pdf_pages(pdf([page([row()])]))
    assert "SAMPLE PERSON" not in repr(pages) and "987.65" not in repr(pages)


def test_an_empty_county_file_is_empty_and_anything_else_without_rows_is_not():
    assert read(page())[1][0] == "EMPTY"
    assert read(page() + [(50, 90, "PLEASE CALL THE OFFICE")])[1][0] == "FAILED"          # a notice is not an empty list
    p, (status, cat, _) = read([(50, 20, "SOMETHING ELSE")])
    assert status == "FAILED" and cat == "PARSE_FORMAT_CHANGE" and not p.records
    with pytest.raises(ValueError):
        A.read_file(CFG["DeKalb"], b"<html>login</html>", retrieved_at=T, document_url=None)


@pytest.mark.parametrize("bad, counter", [
    (row("0002", co="29"), "county_mismatch"),                                # another county's row
    (("28", "10", "28090002", "2", "21", "280000000000002", ["X"]), "year_mismatch"),
    (row("0001"), "duplicate_identifier"),
    (("28", "09", "2809", "2", "21", "280000000000002", ["X"]), "unknown_lines"),
])
def test_a_row_that_does_not_fit_makes_the_read_incomplete(bad, counter):
    p, (status, cat, _) = read(page([row(), bad]))
    assert status == "INCOMPLETE" and cat == "PARSE_FORMAT_CHANGE" and getattr(p, counter) == 1 and len(p.records) == 1


def test_another_countys_file_is_failed_not_read_as_this_county():
    assert read(page([row(co="29", parcel="290000000000001")]))[1][0] == "FAILED"


def test_pages_of_two_dates_or_an_old_list_are_not_complete():
    assert read(page([row()]), page([row("0002")], day="11/18/2026"))[1][0] == "INCOMPLETE"
    assert read(page([row()]), today=date(2027, 2, 1))[1][0] == "INCOMPLETE"


def test_a_blank_parcel_and_class_na_are_still_rows():
    p, (status, *_rest) = read(page([row(parcel="", cls="NA")]))
    assert status == "COMPLETE" and p.records[0].parcel is None and p.parcel_dropped == 1 and not p.records[0].validate()


@pytest.mark.parametrize("text, withheld", [
    ("#SOLD FOR 2003 TAX TO #SAMPLE PERSON LOT 4", True), ("LOT 2 2002 TAX CERT ISSUED TO #SAMPLE P", True),
    ("LOT 25 (2008 OWNER-SAMPLE PERSON)", True), ("LOT 1 SAMPLE PERSON DECEASED 1-1-90", True),
    ("LOT 1 SAMPLE PERSON LIVES HERE", True), ("ASSESSED WITH: SAMPLE PERSON", True),
    ("LOT 1 SOLD @ 1990 TAX SALE TO STATE", False), ("LOT 8 BLK 3 2ND ADD TO SAMPLE CITY", False),
    ("BEG AT NE COR TH S 100 FT TO POB", False), ("LOT 4 OWNERSHIP IN CONFLICT", False)])
def test_a_description_with_a_note_about_a_person_is_withheld(text, withheld):
    p, (status, *_rest) = read(page([row(desc=(text,))]))
    r = p.records[0]
    assert status == "COMPLETE" and (r.legal_desc is None) is withheld and p.description_withheld == int(withheld)


# ---- the page's links ----
PAGE = ('<a href="/wp-content/uploads/property-tax-transcripts/WWW_TRANS_28.PDF">DeKalb</a>'
        '<a href="https://www.revenue.alabama.gov/wp-content/uploads/property-tax-transcripts/WWW_TRANS_59.PDF"><b>St. Clair</b></a>'
        '<a href="https://elsewhere.example/property-tax-transcripts/WWW_TRANS_58.PDF">Shelby</a>'
        '<a href="/wp-content/uploads/2022/06/CountyTranscriptInstructions.pdf">How to read</a>'
        '<a href="/wp-content/uploads/property-tax-transcripts/a.PDF">Clay</a>'
        '<a href="/wp-content/uploads/property-tax-transcripts/b.PDF">Clay</a>')


def test_links_come_from_the_page_by_county_label():
    links = A.transcript_links(PAGE)
    assert A.link_for(CFG["DeKalb"], links).endswith("/property-tax-transcripts/WWW_TRANS_28.PDF")
    assert A.link_for(CFG["St. Clair"], links).endswith("_59.PDF")
    assert A.link_for(CFG["Shelby"], links) is None and A.link_for(CFG["Clay"], links) is None   # off the host / ambiguous


def test_the_68_files_and_their_county_codes():
    assert len(A.TRANSCRIPTS) == 68 and len({c.code for c in A.TRANSCRIPTS}) == 68 and len({c.county for c in A.TRANSCRIPTS}) == 67
    codes = {c.label: c.code for c in A.TRANSCRIPTS}
    # Read from the documents themselves on 2026-12-07.
    assert [codes[x] for x in ("Jefferson-Birmingham", "Mobile", "Montgomery", "Autauga", "DeKalb", "Shelby", "St. Clair", "Winston",
                               "Jefferson-Bessemer")] == ["01", "02", "03", "04", "28", "58", "59", "67", "68"]


# ---- the runner ----
class Refused(Exception):
    def __init__(self, code):
        self.response = type("R", (), {"status_code": code})()


@pytest.fixture(autouse=True)
def fresh_page():
    HE._AL_PAGE.clear()
    yield
    HE._AL_PAGE.clear()


def src(label):
    return next(s for s in EX.SOURCES["AL"] if s.config.label == label)


def test_one_page_read_one_file_at_a_time_with_a_pause():
    asked, slept = [], []
    run = lambda label: HE.run_al_transcript(  # noqa: E731
        src(label), lambda u: asked.append(u) or PAGE, lambda u: asked.append(u) or pdf([page([row(co="28"), row("0002")])]),
        retrieved_at=T, sleep=slept.append)
    status, recs, *_rest = run("DeKalb")
    assert status == "COMPLETE" and len(recs) == 2 and recs[0].document_url.endswith("WWW_TRANS_28.PDF")
    assert run("Shelby")[0] == "FAILED" and run("St. Clair")[0] == "FAILED"          # no link; another county's file
    assert asked.count(A.LAND_SALES_URL) == 1 and len(asked) == 3 and slept == [HE.AL_PAUSE_SECONDS] * 2 and HE.AL_PAUSE_SECONDS >= 3


def test_a_refusal_stops_every_later_request_and_closes_nothing():
    asked = []

    def refuse(u):
        asked.append(u)
        raise Refused(403)
    run = lambda label: HE.run_al_transcript(src(label), lambda u: PAGE, refuse, retrieved_at=T, sleep=lambda s: None)  # noqa: E731
    first, second = run("DeKalb"), run("St. Clair")
    assert first[0] == second[0] == "FAILED" and first[2] == second[2] and len(asked) == 1 and "not requested" in second[3]
    HE._AL_PAGE.clear()
    pages = []

    def no_page(u):
        pages.append(u)
        raise Refused(500)
    assert HE.run_al_transcript(src("DeKalb"), no_page, refuse, retrieved_at=T, sleep=lambda s: None)[0] == "FAILED"
    assert HE.run_al_transcript(src("Clay"), no_page, refuse, retrieved_at=T, sleep=lambda s: None)[0] == "FAILED"
    assert len(pages) == 1


def test_offline_run_writes_rows_with_the_path_and_one_failed_jefferson_file_fails_the_county(tmp_path):
    d = tmp_path / "pdf"
    d.mkdir()
    (d / "28.pdf").write_bytes(pdf([page([row()])]))
    (d / "04.pdf").write_bytes(pdf([page()]))
    (d / "01.pdf").write_bytes(pdf([page([row(co="01", parcel="010000000000001")])]))       # 68.pdf is missing
    assert HE.main(["--state", "AL", "--fixture", f"al_ador_transcripts={d}", "--out-dir", str(tmp_path / "out")]) == 0
    st = {e["county"]: e["status"] for e in json.loads((tmp_path / "out/harvest_al_status.json").read_text(encoding="utf-8"))}
    assert (st["DeKalb"], st["Autauga"], st["Jefferson"], st["Baldwin"]) == ("COMPLETE", "EMPTY", "FAILED", "FAILED") and len(st) == 67
    rows = json.loads((tmp_path / "out/al_properties_rows.json").read_text(encoding="utf-8"))
    r = next(x for x in rows if x["county"] == "DeKalb")
    assert r["purchase_path_type"] == "county_instructions" and r["purchase_url"] == A.DIVISION_URL
    acq = r["otc_provenance"]["acquisition"]
    assert acq["application_url"] == A.APPLY_URL and acq["phone"] == "334-242-1525" and len(acq["steps"]) == 5


# ---- what a customer is told ----
def test_status_and_ledger():
    base = {"state": "AL", "source": "laft", "source_id": "al_ador_transcripts", "status": "active"}
    assert IS.status_for_row(base, today=TODAY).status == "state_held"
    assert IS.status_for_row({**base, "status": "notfound"}, today=TODAY).status == "closed"     # never "sold"
    assert ledgers_for_source_id("al_ador_transcripts") == frozenset({Ledger.AVAILABLE})
    assert "AL" in states.PRODUCTION_STATES


def test_permissions_are_an_owner_risk_acceptance_and_never_redistribute():
    import csv
    with open(REPO / "data/source_permissions.csv", newline="", encoding="utf-8") as fh:
        mine = [r for r in csv.DictReader(fh) if r["source_id"] == "al_ador_transcripts"]
    assert {r["operation"] for r in mine} == {"discover", "fetch", "parse", "store", "display", "link"}
    for r in mine:
        assert (r["status"], r["evidence_type"], r["effective_on"], r["expires_on"]) == (
            "OWNER_PERMISSION_REQUIRED", "INTERNAL_RISK_ACCEPTANCE", "2026-12-07", "2027-04-12")
        assert "not the State's permission and not a legal review" in r["reason"]


def test_the_workflow_reads_alabama_at_most_once_a_day():
    wf = (REPO / ".github/workflows/harvest-and-sync.yml").read_text(encoding="utf-8")
    assert "TN, AZ, AL, LA]" in wf and "al_last_read" in wf and "if: steps.daily.outputs.skip != 'true'" in wf
