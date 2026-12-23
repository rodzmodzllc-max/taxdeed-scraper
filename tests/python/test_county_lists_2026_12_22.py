"""County list retry (2026-12-22): Mercer County PA's repository list, a fixed-pitch Courier report. Every row here is
SYNTHETIC, in the live layout; no property, name or account is real."""
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]

from harvesters.otc.adapters import expansion as EX, tabular as T  # noqa: E402
from harvesters.ledgers import SOURCE_LEDGERS, Ledger  # noqa: E402

AT = datetime(2026, 12, 22, 12, tzinfo=timezone.utc)
CFG = EX.PA_MERCER_REPOSITORY


def _line(dist, ctl, owner, situs, parcel, bal, moyr):
    return f"{dist:>3} {ctl:>7} {owner:<30} {situs:<25} {parcel:<37} {bal:>10} {moyr:>7}"


LINES = [
    "08322700000000 12-09-2026 SYNTHETIC HEADER",
    "DIST CTL NO       NAME                     PROPERTY DESC 1/SITUS          MAP NUMBER     CLM BAL   MO/YR",
    _line("6", "1910", "SYNTHETIC, PERSON A", "100 SAMPLE RD", "06 191 017", "$3,031.77", "-1998"),
    "                                           ACRES - .280",
    _line("9", "627970", "SYNTHETIC, PERSON B", "1 SAMPLE CT LOT 48", "09 044 167 001 .00 048", "$6,292.41", "11-2023"),
    _line("71", "460", "SYNTHETIC, PERSON C", "2 SAMPLE AVE", "71 G 12A", "$595.19", "12-2023"),
]


def test_columns_cut_the_owner_away_and_keep_only_record_lines():
    rows = T.fixed_pitch_rows(LINES, CFG.fixed_pitch_columns, CFG.fixed_pitch_record)
    assert rows[0] == ["DIST", "CTL NO", "PROPERTY DESC 1/SITUS", "MAP NUMBER", "CLM BAL", "MO/YR"]
    assert [r[3] for r in rows[1:]] == ["06 191 017", "09 044 167 001 .00 048", "71 G 12A"]
    assert not any("SYNTHETIC" in cell for row in rows for cell in row)


def test_mercer_reads_land_and_leaves_the_leased_lot_mobile_home_out():
    a = T.TabularListAdapter(CFG)
    recs = a.parse_rows(T.fixed_pitch_rows(LINES, CFG.fixed_pitch_columns, CFG.fixed_pitch_record), retrieved_at=AT)
    assert [(r.parcel, r.address, r.amount) for r in recs] == [("06 191 017", "100 SAMPLE RD", None),
                                                              ("71 G 12A", "2 SAMPLE AVE", None)]
    assert a.excluded_status == 1 and a.rejected_ids == 0
    assert all(r.record_source == "laft" and r.owner_name is None and not r.validate() for r in recs)


def test_a_report_without_record_lines_is_never_empty():
    with pytest.raises(ValueError):
        T.fixed_pitch_rows(LINES[:2], CFG.fixed_pitch_columns, CFG.fixed_pitch_record)


def test_mercer_is_an_available_source_in_the_pa_run():
    assert SOURCE_LEDGERS["pa_mercer_repository"] == frozenset({Ledger.AVAILABLE})
    assert any(s.config is CFG and s.kind == "linked_document" for s in EX.SOURCES["PA"])
    assert T.text_as_of("\n".join(LINES), CFG).isoformat() == "2026-12-09"
    assert CFG in EX.LIST_RETRY_SOURCES and "pa_mercer_repository" in EX.NEW_SOURCE_IDS


def test_mercer_acquisition_path_is_not_the_list_page():
    """The harvest refuses a path link equal to the source's list page or document (2026-12-23: Mercer's row named
    Sales.htm, its list page, so all 48 rows read 'acquisition path not yet verified'). Its path is the county's own
    Repository Terms and Conditions."""
    import purchase_path_engine as PE

    ev = PE.load_evidence(str(ROOT / "data" / "purchase_path_evidence_expansion.csv"))
    path, reasons = PE.resolve({}, state="PA", source_id=CFG.source_id, county="Mercer", evidence=ev,
                               list_url=CFG.list_url, document_url="https://www.mercercountypa.gov/tax/Repository.List.pdf")
    assert path is not None, reasons
    assert path.path_type == "county_instructions"
    assert path.url not in (CFG.list_url, "https://www.mercercountypa.gov/tax/Repository.List.pdf")
    assert path.steps and path.phone and path.application_url


@pytest.mark.parametrize("source_name", ["PA_DAUPHIN_REPOSITORY", "PA_ERIE_REPOSITORY", "PA_SCHUYLKILL_REPOSITORY"])
def test_pa_repository_paths_point_at_the_bureaus_terms(source_name):
    """2026-12-23: Dauphin's row named its list page (refused, 256 rows without a way to buy); Erie and Schuylkill had no
    row. Each now cites the bureau's own repository guidelines / sale information / minimum bid policy."""
    import purchase_path_engine as PE
    from harvesters.otc.adapters import expansion as X

    cfg = getattr(X, source_name)
    ev = PE.load_evidence(str(ROOT / "data" / "purchase_path_evidence_expansion.csv"))
    path, reasons = PE.resolve({}, state="PA", source_id=cfg.source_id, county=cfg.county, evidence=ev,
                               list_url=cfg.list_url, document_url=getattr(cfg, "document_url", "") or "")
    assert path is not None, reasons
    assert path.path_type == "county_instructions"
    assert path.url not in (cfg.list_url, getattr(cfg, "document_url", ""))
    assert path.steps and path.application_url
