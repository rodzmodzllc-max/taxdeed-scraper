"""New county lists (2026-12-10, owner: "We need to get these properties on this
site... every county").

Two of the official lists found that day are readable and are added:
  * Hennepin County MN - tax-forfeited land inventory site (ePropertyPlus
    public-hennepin); only currentStatus 'For Sale-Auction' is read, as AUCTIONS.
  * Greenville County SC - the Treasurer's "FLC Properties" PDF; today it states
    "Currently there are no Forfeited Land Properties available." - EMPTY on that
    statement only, FAILED on any other document until its columns are observed.

Fixtures are the live 2026-12-10 reads: the Greenville PDF as published (it holds
only the county's statement) and a subset of the Hennepin portal's rows (owner
names are not published by the portal; comments, images and links dropped).
"""
from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path

from harvesters.ledgers import SOURCE_LEDGERS, Ledger
from harvesters.otc.adapters import epropertyplus as EPP
from harvesters.otc.adapters import expansion as EX
from harvesters.otc.adapters import sc_flc

ROOT = Path(__file__).resolve().parents[2]
FIX = Path(__file__).parent / "fixtures" / "new_county_lists"
T = datetime(2026, 12, 10, 18, 0, tzinfo=timezone.utc)
NEW = ("mn_hennepin_tax_forfeit", "sc_greenville_forfeited_land")


# --------------------------------------------------------------- Greenville SC
def test_greenville_empty_statement_reads_empty():
    res = sc_flc.parse_document("sc_greenville_forfeited_land", (FIX / "greenville_flc_empty.pdf").read_bytes(), retrieved_at=T)
    assert res.empty_statement and res.records == [] and sc_flc.outcome(res) == "EMPTY"
    assert sc_flc.summary(res)["read_outcome"] == "EMPTY"


class _Page:
    def __init__(self, text):
        self._t = text

    def extract_text(self):
        return self._t

    def extract_text_lines(self):
        return [{"text": ln, "top": i * 10.0} for i, ln in enumerate(self._t.splitlines())]

    def find_tables(self):
        return []


class _Pdf:
    def __init__(self, *texts):
        self.pages = [_Page(t) for t in texts]

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_greenville_document_without_the_statement_is_failed_never_empty():
    res = sc_flc.parse_document("sc_greenville_forfeited_land", b"%PDF-1.4 fake", retrieved_at=T,
                                opener=lambda b: _Pdf("FORFEITED LAND COMMISSION PROPERTIES\nItem  TMS  Description"))
    assert res.error == "FORMAT_NOT_YET_OBSERVED" and sc_flc.outcome(res) == "FAILED"


def test_greenville_statement_is_case_and_space_insensitive_and_other_counties_unchanged():
    res = sc_flc.parse_document("sc_greenville_forfeited_land", b"%PDF-1.4", retrieved_at=T,
                                opener=lambda b: _Pdf("CURRENTLY  there are no\nforfeited land properties AVAILABLE."))
    assert sc_flc.outcome(res) == "EMPTY"
    # Georgetown keeps its own rule: no empty phrase, no mapped row -> FAILED.
    res = sc_flc.parse_document("sc_georgetown_forfeited_land", b"%PDF-1.4", retrieved_at=T,
                                opener=lambda b: _Pdf("Currently there are no Forfeited Land Properties available."))
    assert sc_flc.outcome(res) == "FAILED"


def test_greenville_is_scheduled_as_an_available_sc_source():
    src = [s for s in EX.SOURCES["SC"] if s.config.source_id == "sc_greenville_forfeited_land"]
    assert len(src) == 1 and src[0].kind == "sc_flc_pdf"
    assert src[0].url == "https://www.greenvillecounty.org/Treasurer/pdf/FLCProperties.pdf"
    assert SOURCE_LEDGERS["sc_greenville_forfeited_land"] == frozenset({Ledger.AVAILABLE})


# ---------------------------------------------------------------- Hennepin MN
def _hennepin_rows():
    return json.loads((FIX / "hennepin_page1.json").read_text(encoding="utf-8"))


def test_hennepin_reads_only_for_sale_auction_rows():
    page = _hennepin_rows()
    res = EPP.fetch_all(EX.MN_HENNEPIN_TAX_FORFEIT, lambda url: page, retrieved_at=T)
    offered = [r for r in page["rows"] if r["currentStatus"] == "For Sale-Auction"]
    assert res.outcome == "COMPLETE" and len(res.records) == len(offered) == 25
    assert res.excluded_status == len(page["rows"]) - 25
    assert {r.record_source for r in res.records} == {"auction"} and all(not r.validate() for r in res.records)
    assert {r.source_status_text for r in res.records} == {"For Sale-Auction"}
    # The amount is the portal's own 'Opening Bid' custom field; minimumBid (0 / empty) is never read.
    with_amount = [r for r in res.records if r.amount is not None]
    assert len(with_amount) == sum(1 for r in offered if r.get("d_custom_0007"))
    assert all(r.amount_kind.value == "OPENING_BID" for r in with_amount)
    assert all(r.amount_kind.value == "NOT_PUBLISHED" for r in res.records if r.amount is None)


def test_hennepin_adjacent_owner_rows_are_never_offered_to_the_public():
    page = _hennepin_rows()
    res = EPP.fetch_all(EX.MN_HENNEPIN_TAX_FORFEIT, lambda url: page, retrieved_at=T)
    adj = {r["parcelNumber"] for r in page["rows"] if r["currentStatus"] == "For Sale-Adjacent Owner"}
    assert adj and not adj & {r.case_no for r in res.records}


def test_hennepin_is_scheduled_as_a_mn_auction_source():
    assert EX.MN_HENNEPIN_TAX_FORFEIT in EX.NEW_EPP_SOURCES
    assert "mn_hennepin_tax_forfeit" in {s.config.source_id for s in EX.SOURCES["MN"]}
    assert SOURCE_LEDGERS["mn_hennepin_tax_forfeit"] == frozenset({Ledger.AUCTIONS})


# ------------------------------------------------------- shared registration
def test_both_sources_are_registered_approved_and_carry_interim_records():
    reg = {r["source_id"]: r for r in csv.DictReader((ROOT / "data/county_source_registry.csv").open(encoding="utf-8"))
           if r["source_id"] in NEW}
    assert set(reg) == set(NEW)
    for sid, row in reg.items():
        assert row["publication_status"] == "APPROVED" and row["last_checked"] == "2026-12-10"
        assert "Owner approved customer publication 2026-10-26" in row["restrictions"]
    perms = [r for r in csv.DictReader((ROOT / "data/source_permissions.csv").open(encoding="utf-8")) if r["source_id"] in NEW]
    for sid in NEW:
        ops = {r["operation"] for r in perms if r["source_id"] == sid}
        assert ops == {"discover", "fetch", "parse", "store", "display", "link"}, sid
        assert "redistribute" not in ops
    assert all(r["evidence_type"] == "INTERNAL_RISK_ACCEPTANCE" and r["expires_on"] == "2027-04-12" for r in perms)


def test_runner_fixture_mode_writes_status_without_any_request(tmp_path, capsys):
    import sys
    sys.path.insert(0, str(ROOT / "scripts"))
    import harvest_expansion as HX
    assert HX.main(["--state", "SC", "--out-dir", str(tmp_path),
                    "--fixture", f"sc_greenville_forfeited_land={FIX / 'greenville_flc_empty.pdf'}"]) == 0
    st = json.loads((tmp_path / "harvest_sc_status.json").read_text(encoding="utf-8"))
    text = json.dumps(st)
    assert "sc_greenville_forfeited_land" in text and "empty_marker" in text
    assert HX.main(["--state", "MN", "--out-dir", str(tmp_path),
                    "--fixture", f"mn_hennepin_tax_forfeit={FIX / 'hennepin_page1.json'}"]) == 0
    rows = json.loads((tmp_path / "mn_properties_rows.json").read_text(encoding="utf-8"))
    assert len(rows) == 25 and {r["county"] for r in rows} == {"Hennepin"}
    assert "MN mn_hennepin_tax_forfeit [Hennepin] COMPLETE rows=25" in capsys.readouterr().out
