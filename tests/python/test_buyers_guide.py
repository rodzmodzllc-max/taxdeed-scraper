"""Buyer's Guide data (harvesters/sources/buyers_guide.py, docs/buyers-guide-contract.md):
the researched answers follow the rules, an answer is VERIFIED in the published
file only after a capture run found its quote, county answers replace statewide
ones, and public/buyers-guide.json is current and mirrored."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from harvesters.sources import buyers_guide as G

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))


def ans(**kw) -> G.Answer:
    base = dict(state="FL", county="", ledger="AUCTIONS", question="what_you_get", status="VERIFIED",
                answer="The clerk issues a tax deed.", quote="the clerk shall execute a tax deed",
                source_url="https://www.leg.state.fl.us/statutes/x", source_title="197.552", citation="F.S. 197.552",
                office="", verified_on="2026-10-29", where_to_look="", note="", line=2)
    base.update(kw)
    return G.Answer(**base)


def cap(a: G.Answer, result="FOUND", on="2026-10-30", run="1") -> dict:
    return {"answer_key": a.key, "quote_sha256": G.quote_sha(a.quote), "source_url": a.source_url, "result": result,
            "http_status": "200", "run_id": run, "captured_on": on}


def test_repository_files_have_no_problems():
    assert G.problems() == []


def test_public_json_is_current_and_mirrored():
    out = subprocess.run([sys.executable, "scripts/build_buyers_guide.py", "--check"], cwd=REPO, capture_output=True, text=True)
    assert out.returncode == 0, out.stdout + out.stderr
    assert (REPO / "buyers-guide.json").read_text() == (REPO / "public" / "buyers-guide.json").read_text()


def test_contract_shape():
    g = json.loads((REPO / "public" / "buyers-guide.json").read_text())
    assert set(g["ledgers"]) == {"AUCTIONS", "AVAILABLE", "LIENS_CERTIFICATES"}
    assert set(g["statuses"]) == {"VERIFIED", "PARTIALLY_VERIFIED", "NOT_VERIFIED", "SOURCE_RESTRICTED"}
    from harvesters.governance import states as S
    assert set(g["states"]) == set(S.PRODUCTION_STATES)
    assert g["states"]["LA"]["unit"] == "Parish" and g["states"]["FL"]["unit"] == "County"
    for st in g["states"].values():
        for led, b in st["ledgers"].items():
            assert b["offered"] in ("OFFERED", "NOT_OFFERED", "COUNTY_DEPENDENT", "NOT_VERIFIED", "SOURCE_RESTRICTED")
            ids = {q["id"] for q in g["questions"][led]}
            for a in b["answers"]:
                assert a["q"] in ids
                if a["status"] in ("VERIFIED", "PARTIALLY_VERIFIED"):
                    assert a["quote"] and a["source_url"].startswith("https://") and a["verified_on"]
                else:
                    assert "answer" not in a and "quote" not in a and a["where_to_look"]


def test_researched_answer_is_not_verified_without_a_capture():
    a = ans()
    e = G.published(a, {}, "where")
    # 2026-11-09: the official page is a link, never text inside where_to_look; why it is unconfirmed is the note
    assert e["status"] == "NOT_VERIFIED" and "answer" not in e and a.source_url not in e["where_to_look"]
    assert e["links"] == [{"title": "197.552", "url": a.source_url}] and "capture run" in e["note"]
    assert e["where_to_look"] == "See 197.552."


@pytest.mark.parametrize("text,where,links,note", [
    ("Tax Deeds | Clay County Clerk of Court: https://clayclerk.com/tax-deeds/",
     "See Tax Deeds | Clay County Clerk of Court.", ["https://clayclerk.com/tax-deeds/"], None),
    ("Bay County Tax Collector - https://baycountyfltax.gov/ (page blocked from the research network (HTTP 403 Cloudflare challenge))",
     "See Bay County Tax Collector.", ["https://baycountyfltax.gov/"], "HTTP 403"),
    ("State Land Bank - https://www.michigan.gov/x (michigan.gov answered 403 to the capture runner; the Land Bank Fast "
     "Track Act does not state this - each land bank sets its own terms)",
     "See State Land Bank. The Land Bank Fast Track Act does not state this - each land bank sets its own terms.",
     ["https://www.michigan.gov/x"], "capture runner"),
    ("Hubbard - https://www.hubbardcounty.gov/tfl (names the links but no form; the FAQ at "
     "https://www.hubbardcounty.gov/tax_forfeited_faq names none either)",
     "See Hubbard. The page names the links but no form. The FAQ names none either.",
     ["https://www.hubbardcounty.gov/tfl", "https://www.hubbardcounty.gov/tax_forfeited_faq"], None),
    ("Option Auctions - https://m.gov/a and the Key Packet - https://m.gov/b.pdf (page blocked from the research network (HTTP 403))",
     "See Option Auctions and the Key Packet.", ["https://m.gov/a", "https://m.gov/b.pdf"], "HTTP 403"),
    ("Statute - https://s.gov/x (statute gives buyers no due-diligence instruction; see county rows)",
     "See Statute. The statute gives buyers no due-diligence instruction. See county answers.", ["https://s.gov/x"], None),
    ("The county office's tax sale page.", "The county office's tax sale page.", [], None),
])
def test_customer_where_splits_researcher_text(text, where, links, note):
    w = G.customer_where(text)
    assert w["where_to_look"] == where and [x["url"] for x in w["links"]] == links
    assert (note in w["note"]) if note else "note" not in w
    assert not G.CUSTOMER_FORBIDDEN.search(w["where_to_look"] + " ".join(x["title"] for x in w["links"]))


def test_published_guide_has_no_operator_wording_in_unanswered_rows():
    g = json.loads((REPO / "public" / "buyers-guide.json").read_text())
    rows = [a for st in g["states"].values()
            for b in list(st["ledgers"].values()) + [x for c in st["counties"].values() for x in c.values()]
            for a in b["answers"] if a["status"] != "VERIFIED"]
    assert rows
    for a in rows:
        text = a["where_to_look"] + " " + " ".join(x["title"] for x in a.get("links", []))
        assert not G.CUSTOMER_FORBIDDEN.search(text), a
        assert all(x["url"].startswith("https://") for x in a.get("links", [])), a


def test_journey_covers_every_question_and_orders_the_ledgers():
    g = json.loads((REPO / "public" / "buyers-guide.json").read_text())
    j = g["journey"]
    assert [s["label"] for s in j["steps"]] == ["Find", "Check", "Buy", "After", "Risks"]
    assert j["ledger_order"] == ["AVAILABLE", "AUCTIONS", "LIENS_CERTIFICATES"]
    steps = {s["id"] for s in j["steps"]}
    for led, qs in g["questions"].items():
        assert {q["id"] for q in qs} == set(j["map"][led]), led
        assert set(j["map"][led].values()) <= steps


def test_a_question_with_no_step_is_refused():
    qs = G.load_questions() + [G.Question("AUCTIONS", "brand_new", 999, "Risks", "beginner", "New?", "The county.")]
    assert any("brand_new has no journey step" in p for p in G.problems([], qs, []))


def test_js_default_journey_equals_the_json_journey():
    import re as _re
    js = (REPO / "public" / "buyers-guide.js").read_text()
    m = _re.search(r"const DEFAULT_JOURNEY = (\{.*?\});\n", js, _re.S)
    assert m, "DEFAULT_JOURNEY not found"
    g = json.loads((REPO / "public" / "buyers-guide.json").read_text())
    assert json.loads(m.group(1)) == g["journey"]


def test_found_capture_publishes_the_answer_with_the_capture_date():
    a = ans()
    e = G.published(a, G.capture_index([cap(a)]), "")
    assert e["status"] == "VERIFIED" and e["answer"] == a.answer and e["verified_on"] == "2026-10-30"


def test_later_read_wins_a_failed_read_never_undoes_one_and_blocked_is_source_restricted():
    a = ans()
    caps = G.capture_index([cap(a, "FOUND", "2026-10-30", "1"), cap(a, "BLOCKED", "2026-11-05", "2")])
    assert G.published(a, caps, "")["status"] == "VERIFIED"
    assert G.published(a, G.capture_index([cap(a, "BLOCKED", "2026-11-05", "2")]), "")["status"] == "SOURCE_RESTRICTED"
    caps = G.capture_index([cap(a, "FOUND", "2026-10-30", "1"), cap(a, "NOT_FOUND", "2026-11-05", "2")])
    assert G.published(a, caps, "")["status"] == "NOT_VERIFIED"
    caps = G.capture_index([cap(a, "NOT_FOUND", "2026-10-30", "1"), cap(a, "FOUND", "2026-11-05", "2")])
    assert G.published(a, caps, "")["status"] == "VERIFIED"


def test_capture_of_another_quote_or_url_does_not_count():
    a = ans()
    other = cap(ans(quote="a different sentence"))
    assert G.published(a, G.capture_index([other]), "")["status"] == "NOT_VERIFIED"
    moved = {**cap(a), "source_url": "https://www.leg.state.fl.us/old"}
    assert G.published(a, G.capture_index([moved]), "")["status"] == "NOT_VERIFIED"


def test_partial_capture_is_partially_verified():
    a = ans(quote="the clerk shall execute ... a tax deed")
    assert G.published(a, G.capture_index([cap(a, "PARTIAL")]), "")["status"] == "PARTIALLY_VERIFIED"


@pytest.mark.parametrize("page,expected", [
    ("Then THE CLERK  shall execute\na tax deed to the buyer.", "FOUND"),
    ("the clerk shall execute a tax deed", "FOUND"),
    ("the clerk shall execute", "NOT_FOUND"),
])
def test_match_quote(page, expected):
    assert G.match_quote("The clerk shall execute a tax deed", page) == expected


def test_match_quote_pieces_and_typography():
    q = "Bidders must register … a deposit of 5%"
    assert G.match_quote(q, "Bidders must register online. A deposit of 5% is due.") == "FOUND"
    assert G.match_quote(q, "Bidders must register online.") == "PARTIAL"
    assert G.match_quote("the owner’s “right”", "The owner's \"right\"") == "FOUND"


@pytest.mark.parametrize("change,needle", [
    (dict(answer="Pay 10% now."), "number '10'"),
    (dict(answer="You should hire a lawyer."), "advice wording"),
    (dict(quote=""), "needs answer, quote and source_url"),
    (dict(source_url="http://x.gov"), "must be https"),
    (dict(verified_on=""), "research read date"),
    (dict(status="NOT_VERIFIED", verified_on=""), "carry no answer"),
    (dict(question="made_up"), "unknown question"),
    (dict(ledger="ALL"), "ALL row may only answer"),
    (dict(quote="parcel 123456789012 the clerk shall execute a tax deed"), "long digit run"),
    (dict(quote="x" * 601), "longer than"),
])
def test_rules_refuse(change, needle):
    assert any(needle in p for p in G.problems([ans(**change)], captures=[])), needle


def test_number_written_as_in_the_quote_passes():
    a = ans(answer="A deposit of five % is due.", quote="Deposit must be five % of the final bid")
    assert G.problems([a], captures=[]) == []
    a = ans(answer="Documentary stamps are $.70 per $100.", quote="documentary stamps (.70 cents per $100)")
    assert G.problems([a], captures=[]) == []


def test_county_answer_replaces_statewide_and_all_rows_yield_to_ledger_rows():
    rows = [ans(question="pay_after_win", answer="State rule.", quote="state rule"),
            ans(county="Lee", question="pay_after_win", answer="Lee rule.", quote="lee rule", citation="", line=3),
            ans(county="Lee", ledger="ALL", question="office", answer="Clerk.", quote="clerk", citation="", line=4),
            ans(county="Lee", ledger="AUCTIONS", question="office", answer="Lee clerk.", quote="lee clerk", citation="", line=5)]
    caps = [cap(a) for a in rows]
    g = G.build(answers=rows, captures=caps)
    assert G.answer_for(g, "FL", "Lee", "AUCTIONS", "pay_after_win")["answer"] == "Lee rule."
    assert G.answer_for(g, "FL", "Polk", "AUCTIONS", "pay_after_win")["answer"] == "State rule."
    assert G.answer_for(g, "FL", "Lee", "AUCTIONS", "office")["answer"] == "Lee clerk."
    assert G.answer_for(g, "FL", "Lee", "AVAILABLE", "office")["answer"] == "Clerk."   # ALL -> each tracked ledger


def test_record_captures_from_a_log(tmp_path):
    import record_buyers_guide_captures as R
    a = ans()
    log = f"2026-10-30T01:00:00Z BGCAP\t{a.key}\t{G.quote_sha(a.quote)}\tFOUND\t200\nnoise\n" \
          f"2026-10-30T01:00:01Z BGCAP\tXX||AUCTIONS|gone\t{'0' * 64}\tFOUND\t200\n"
    p = tmp_path / "c.csv"
    p.write_text(",".join(G.CAPTURE_COLUMNS) + "\n")
    assert R.record(log, "77", "2026-10-30", path=p, answers=[a]) == 1
    assert R.record(log, "77", "2026-10-30", path=p, answers=[a]) == 1   # same run replaced, not doubled
    rows = G.load_captures(p)
    assert len(rows) == 1 and rows[0]["source_url"] == a.source_url and rows[0]["result"] == "FOUND"


def test_capture_script_prints_no_page_text(monkeypatch, capsys):
    import capture_buyers_guide as C
    a = ans()
    monkeypatch.setattr(G, "load_answers", lambda *x, **k: [a])
    monkeypatch.setattr(C, "fetch", lambda s, u: ("", 200, "SECRET PAGE WORDS ... the clerk shall execute a tax deed"))
    import permission_gate
    monkeypatch.setattr(permission_gate, "install_discovery_guard", lambda label: None)
    assert C.main([]) == 0
    out = capsys.readouterr().out
    assert f"BGCAP\t{a.key}\t{G.quote_sha(a.quote)}\tFOUND\t200" in out and "SECRET" not in out


def test_guide_pages_map_to_the_state_guide_source():
    from harvesters.governance import discovery_guard as DG
    rows = G.load_answers()
    url = next(a.source_url for a in rows if a.state == "FL" and "leg.state.fl.us" in a.source_url)
    d = DG.Guard("t").decide(url)
    assert d.allowed and "buyers_guide_fl" in d.source_ids


def test_lead_mode_prints_keyword_sentences_of_unread_pages(monkeypatch, capsys):
    import capture_buyers_guide as C
    a = ans(question="deposit", status="NOT_VERIFIED", answer="", quote="", verified_on="",
            source_url="https://county.example.gov/rules")
    monkeypatch.setattr(G, "load_answers", lambda *x, **k: [a, ans()])
    page = "Welcome to the sale site. A deposit of 5% is required before bidding. Parking is free downstairs today."
    monkeypatch.setattr(C, "fetch", lambda s, u: ("", 200, page))
    import permission_gate
    monkeypatch.setattr(permission_gate, "install_discovery_guard", lambda label: None)
    assert C.main(["--leads"]) == 0
    out = capsys.readouterr().out
    assert f"BGLEAD\t{a.key}\tREAD\t200" in out
    assert f"BGTEXT\t{a.key}\tA deposit of 5% is required before bidding." in out
    assert "Parking" not in out and "BGCAP" not in out


def test_guide_capture_reads_a_page_another_table_also_lists():
    from harvesters.governance import discovery_guard as DG
    idx = [DG.Target("", "FL", "Lee", "www.leeclerk.org", "/tax-deeds"),
           DG.Target("buyers_guide_fl", "FL", "Lee", "www.leeclerk.org", "/tax-deeds")]
    allow = lambda s, op, st, c: type("D", (), {"allowed": s == "buyers_guide_fl", "reason_code": "NO_RECORD"})()
    assert DG.Guard("capture_buyers_guide", index=idx, authorize=allow).decide("https://www.leeclerk.org/tax-deeds").allowed
    # any other capture still needs every source listing the page
    assert not DG.Guard("capture_purchase_evidence", index=idx, authorize=allow).decide("https://www.leeclerk.org/tax-deeds").allowed
    # and the guide capture never reaches a page its own table does not list
    assert not DG.Guard("capture_buyers_guide", index=idx, authorize=allow).decide("https://www.leeclerk.org/other").allowed


def test_capture_reads_docx_and_xlsx_sources(tmp_path):
    import io, zipfile
    import capture_buyers_guide as C
    W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    docx = io.BytesIO()
    with zipfile.ZipFile(docx, "w") as z:
        z.writestr("word/document.xml", f'<w:document xmlns:w="{W}"><w:body><w:p><w:r><w:t>The minimum bid </w:t></w:r>'
                   f'<w:r><w:t>includes taxes.</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph.</w:t></w:r></w:p></w:body></w:document>')
    text = C.page_text(docx.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                       "https://county.example.gov/bid-sheet.docx")
    assert G.match_quote("The minimum bid includes taxes.", text) == "FOUND"
    S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    xlsx = io.BytesIO()
    with zipfile.ZipFile(xlsx, "w") as z:
        z.writestr("xl/sharedStrings.xml", f'<sst xmlns="{S}"><si><t>Bids are due by noon.</t></si></sst>')
        z.writestr("xl/worksheets/sheet1.xml", f'<worksheet xmlns="{S}"><sheetData><row><c t="s"><v>0</v></c><c><v>42</v></c></row></sheetData></worksheet>')
    text = C.page_text(xlsx.getvalue(), "", "https://county.example.gov/list.xlsx")
    assert "Bids are due by noon." in text and "42" in text


def test_match_quote_ignores_spaces_inside_a_word_but_not_a_changed_word():
    q = "with approval of the county commissioners and the county excise board"
    assert G.match_quote(q, "only with approval of the coun ty commissioners and the county exc ise board .") == "FOUND"
    assert G.match_quote(q, "only with approval of the city commissioners and the county excise board.") == "NOT_FOUND"
    assert G.match_quote("no refunds", "nor efunds") == "NOT_FOUND"   # short pieces match exactly
