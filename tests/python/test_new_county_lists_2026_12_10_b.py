"""New county lists, second batch (2026-12-10, owner: "We need to get these
properties on this site... every county").

Read live, read-only, that day: La Paz AZ (tax-deeded land for sale), Erie and
Schuylkill PA (Tax Claim Bureau repository lists), St. Louis MN (settlement sale
available list), Itasca MN (over-the-counter list and the EMV auction listing),
Crow Wing MN (over-the-counter list). Fixtures are those files: unchanged where
no owner is printed (Erie, Itasca, Crow Wing); the St. Louis book as its text
lines; La Paz as its text lines with every former-owner line replaced; the
Schuylkill table without its OWNER column.
"""
from __future__ import annotations

import csv
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

from harvesters.ledgers import SOURCE_LEDGERS, Ledger
from harvesters.otc.adapters import expansion as EX
from harvesters.otc.adapters.tabular import TabularListAdapter, text_line_rows

ROOT = Path(__file__).resolve().parents[2]
FIX = Path(__file__).parent / "fixtures" / "new_county_lists"
T = datetime(2026, 12, 10, 18, 0, tzinfo=timezone.utc)
AVAILABLE = ("az_lapaz_tax_deeded_land", "pa_erie_repository", "pa_schuylkill_repository", "mn_stlouis_settlement_sale",
             "mn_itasca_tax_forfeited_otc", "mn_crowwing_otc")
AUCTIONS = ("mn_itasca_emv_auction",)
NEW = AVAILABLE + AUCTIONS
OWNERISH = ("owner", "former owner")


def _lines(cfg, name):
    lines = (FIX / name).read_text(encoding="utf-8").splitlines()
    missed: list[int] = []
    rows = text_line_rows(lines, cfg.line_pattern, cfg.line_columns, id_pattern=cfg.id_pattern, unread=missed)
    a = TabularListAdapter(cfg)
    return a.parse_rows(rows, retrieved_at=T, document_name=name), a, missed


def test_lapaz_reads_every_parcel_line_and_never_the_former_owner():
    recs, a, missed = _lines(EX.AZ_LAPAZ_TAX_DEEDED, "lapaz_tax_deeded_lines.txt")
    assert len(recs) == 22 and not missed and all(not r.validate() for r in recs)
    assert all(r.amount and r.amount_kind.value == "PUBLISHED_AMOUNT_KIND_UNSPECIFIED" for r in recs)
    assert not any(getattr(r, "owner_name", None) for r in recs)


def test_stlouis_reads_every_tract_at_its_listed_total_price():
    recs, a, missed = _lines(EX.MN_STLOUIS_SETTLEMENT_SALE, "stlouis_settlement_lines.txt")
    tracts = sum(1 for l in (FIX / "stlouis_settlement_lines.txt").read_text(encoding="utf-8").splitlines()
                 if l.startswith("Tract ") and l[6:7].isdigit())
    assert len(recs) == tracts == 275
    assert all(r.amount and r.amount_kind.value == "FIXED_PURCHASE_PRICE" for r in recs)
    assert len({r.case_no for r in recs}) == 275


def test_schuylkill_table_without_the_owner_column():
    rows = json.loads((FIX / "schuylkill_repository_rows.json").read_text(encoding="utf-8"))
    assert not any(c.strip().lower() in OWNERISH for r in rows for c in r)
    a = TabularListAdapter(EX.PA_SCHUYLKILL_REPOSITORY)
    recs = a.parse_rows(rows, retrieved_at=T, document_name="schuylkill.pdf")
    assert len(recs) == 378 and all(not r.validate() for r in recs)
    assert all(r.amount_kind.value == "OPENING_BID" for r in recs if r.amount is not None)


def _run(state, fixtures, tmp_path, capsys):
    sys.path.insert(0, str(ROOT / "scripts"))
    import harvest_expansion as HX
    args = ["--state", state, "--out-dir", str(tmp_path)]
    for sid, f in fixtures.items():
        args += ["--fixture", f"{sid}={FIX / f}"]
    assert HX.main(args) == 0
    return capsys.readouterr().out


def test_runner_reads_the_published_files(tmp_path, capsys):
    out = _run("PA", {"pa_erie_repository": "erie_repository.xlsx"}, tmp_path, capsys)
    assert "PA pa_erie_repository [Erie] COMPLETE rows=160" in out          # 167 parcels, 7 'PENDING'
    out = _run("MN", {"mn_itasca_tax_forfeited_otc": "itasca_otc.pdf", "mn_itasca_emv_auction": "itasca_emv_auction.pdf",
                      "mn_crowwing_otc": "crowwing_otc.pdf"}, tmp_path, capsys)
    assert "MN mn_itasca_tax_forfeited_otc [Itasca] COMPLETE rows=6" in out
    assert "MN mn_itasca_emv_auction [Itasca] COMPLETE rows=21" in out
    assert "MN mn_crowwing_otc [Crow Wing] COMPLETE rows=153" in out
    rows = json.loads((tmp_path / "mn_properties_rows.json").read_text(encoding="utf-8"))
    emv = [r for r in rows if r["source_id"] == "mn_itasca_emv_auction"]
    # "$ 2 ,413,800.00" printed with a stray space is one figure, never dropped.
    assert max(r["min_bid"] for r in emv) == 2413800.0 and all(r["min_bid"] for r in emv)
    assert {r["source"] for r in emv} == {"auction"}


def test_a_spaced_figure_is_joined_only_inside_a_money_cell():
    rows = text_line_rows(["4 0.50 18-505-0210 LOT 1 36-56-23 $ 4,300.00 $ 6 6.00"],
                          EX.MN_ITASCA_EMV_AUCTION.line_pattern, EX.MN_ITASCA_EMV_AUCTION.line_columns)
    assert rows[1] == ["18-505-0210", "4,300.00"]


def test_erie_pending_rows_are_not_offered():
    import openpyxl
    wb = openpyxl.load_workbook(FIX / "erie_repository.xlsx", read_only=True, data_only=True)
    pending = sum(1 for r in wb.worksheets[0].iter_rows(values_only=True) if len(r) > 3 and r[3] == "PENDING")
    assert pending == 7


def test_registered_scheduled_and_approved():
    sched = {s.config.source_id: (st, s.kind) for st, ss in EX.SOURCES.items() for s in ss}
    assert sched["az_lapaz_tax_deeded_land"] == ("AZ", "pdf_text_lines")
    assert sched["pa_erie_repository"] == ("PA", "xlsx")
    assert sched["pa_schuylkill_repository"] == ("PA", "pdf_table")
    assert sched["mn_crowwing_otc"] == ("MN", "pdf_table")
    for sid in AVAILABLE:
        assert SOURCE_LEDGERS[sid] == frozenset({Ledger.AVAILABLE})
    for sid in AUCTIONS:
        assert SOURCE_LEDGERS[sid] == frozenset({Ledger.AUCTIONS})
    reg = {r["source_id"]: r for r in csv.DictReader((ROOT / "data/county_source_registry.csv").open(encoding="utf-8"))
           if r["source_id"] in NEW}
    assert set(reg) == set(NEW)
    assert all(r["publication_status"] == "APPROVED" and r["last_checked"] == "2026-12-10" for r in reg.values())
    perms = [r for r in csv.DictReader((ROOT / "data/source_permissions.csv").open(encoding="utf-8")) if r["source_id"] in NEW]
    for sid in NEW:
        ops = {r["operation"] for r in perms if r["source_id"] == sid}
        assert ops == {"discover", "fetch", "parse", "store", "display", "link"}, sid
    assert all(r["expires_on"] == "2027-04-12" and r["evidence_type"] == "INTERNAL_RISK_ACCEPTANCE" for r in perms)
    assert not any("Greenville" in r["provider"] for r in perms)


@pytest.mark.parametrize("name", ["lapaz_tax_deeded_lines.txt", "schuylkill_repository_rows.json"])
def test_fixtures_carry_no_owner_text(name):
    text = (FIX / name).read_text(encoding="utf-8")
    assert '"OWNER"' not in text
    if name.startswith("lapaz"):
        assert text.count("FORMER OWNER") >= 22
