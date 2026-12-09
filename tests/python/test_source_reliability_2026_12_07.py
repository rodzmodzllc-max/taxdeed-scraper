"""Source reliability pass (2026-12-07). Synthetic rows only, no network."""
from __future__ import annotations

import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(1, str(REPO))

import data_accuracy_watchdog as W  # noqa: E402
import harvest_expansion as HX  # noqa: E402
import sync_state_inventory as SI  # noqa: E402
import texas_closeout as TC  # noqa: E402
import unit_freshness as UF  # noqa: E402
from harvesters import texas_vendors as TV  # noqa: E402
from harvesters.governance import inventory_status as IS  # noqa: E402
from harvesters.ledgers import health as LH  # noqa: E402
from harvesters.otc.adapters import expansion as EX  # noqa: E402

NOW = datetime(2026, 12, 8, 12, tzinfo=timezone.utc)
JEFF = "tx_jefferson_sheriff_sale"


# ---------------------------------------------------------------- transport categories (Navajo AZ)

class _HttpError(Exception):
    def __init__(self, code):
        super().__init__("x")
        self.response = type("R", (), {"status_code": code})()


@pytest.mark.parametrize("exc, want", [
    (_HttpError(403), "TRANSPORT_HTTP_403_BLOCKED"), (_HttpError(404), "TRANSPORT_HTTP_404"),
    (_HttpError(503), "TRANSPORT_HTTP_5XX"), (OSError("down"), "TRANSPORT_CONNECTION"),
    (RuntimeError("x"), "TRANSPORT_CONNECTION"), (ValueError("x"), "TRANSPORT_CONNECTION")])
def test_a_refused_document_keeps_its_http_category(exc, want):
    src = next(s for s in EX.SOURCES["AZ"] if s.config is EX.AZ_NAVAJO_BACK_TAX)

    def refuse(url):
        raise exc
    status, recs, cat, _detail, empty = HX.run_source(src, None, refuse, retrieved_at=NOW, fetch_bytes=refuse)
    assert (status, recs, cat, empty) == ("FAILED", [], want, None)


# ---------------------------------------------------------------- Saguache CO: finished and withdrawn

def test_saguache_is_a_finished_list_and_a_later_layer_is_reported():
    cfg = EX.CO_SAGUACHE_TAX_SALE
    src = next(s for s in EX.SOURCES["CO"] if s.config is cfg)

    def no_request(*_a, **_k):
        raise AssertionError("a withdrawn list is not requested")
    assert HX.run_source(src, no_request, no_request, retrieved_at=NOW) == ("EMPTY", [], None, None, "superseded_list")
    listing = {"services": [{"name": "SaguacheTaxDistricts"}, {"name": "2026_Tax_Sale"}]}
    assert HX.newer_services(cfg, listing) == []
    listing["services"].append({"name": "2027_Tax_Sale"})
    assert HX.newer_services(cfg, listing) == ["2027_Tax_Sale"]


# ---------------------------------------------------------------- Texas: a list that outlives its sale

def _h(account, day, sid=JEFF, county="Jefferson"):
    return {"source": "auction", "county": county, "account_number": account, "harvester_source": sid, "auction_date": day}


def _s(i, account, day="2026-12-01", sid=JEFF, county="Jefferson", status="active"):
    return {"id": i, "state": "TX", "source": "auction", "county": county, "case_no": account,
            "harvester_source": sid, "status": status, "sale_date": day}


def _plan(harvest, stored, status="COMPLETE", sid=JEFF, county="Jefferson"):
    entry = {"source_id": sid, "county": county, "status": status, "row_count": len(harvest),
             "transport_ok": status != "FAILED", "parse_ok": status != "FAILED"}
    return TC.plan(harvest, stored, LH.ledger_units([entry]), set(TC.SOURCE_IDS), now=NOW)


def test_rows_on_a_finished_sale_list_close_and_stay_closed():
    harvest = [_h(f"A{i}", "2026-12-01") for i in range(30)]
    p = _plan(harvest, [_s(i, f"A{i}") for i in range(30)])
    assert len(p["past_sale"]) == 30 and p["close"] == [] and p["reactivate"] == []
    p = _plan(harvest, [_s(i, f"A{i}", status="closed") for i in range(30)])
    assert p["past_sale"] == [] and p["reactivate"] == []


def test_only_the_lists_own_passed_date_closes_a_listed_row():
    # the sale day itself plus the grace day, a later date, and an undated list
    assert _plan([_h("A", "2026-12-07")], [_s(1, "A", "2026-12-07")])["past_sale"] == []
    assert _plan([_h("A", "2027-04-06")], [_s(1, "A")])["past_sale"] == []
    assert _plan([_h("A", None)], [_s(1, "A")])["past_sale"] == []
    # another listing of the account with a later date keeps it
    assert _plan([_h("A", "2026-12-01"), _h("A", "2027-01-05", sid="tx_pbfcm")], [_s(1, "A")])["past_sale"] == []
    # a failed read closes nothing
    assert _plan([], [_s(1, "A")], status="FAILED")["past_sale"] == []
    # a new date on the list reopens the closed row
    assert _plan([_h("A", "2027-04-06")], [_s(1, "A", status="closed")])["reactivate"] == [1]


def test_an_online_auction_past_its_opening_day_is_not_closed_while_listed():
    assert "tx_mvba" not in TC.DATED_LIST_SOURCE_IDS and "tx_govease" not in TC.DATED_LIST_SOURCE_IDS
    p = _plan([_h("A", "2026-12-01", sid="tx_mvba")], [_s(1, "A", sid="tx_mvba")], sid="tx_mvba")
    assert p["past_sale"] == []


def test_county_list_sync_sends_a_finished_sale_closed_on_its_own_date_only():
    import harvest_tx_county_sales as CS
    rows, refused = CS.to_properties_rows(
        [CS._row(account_number=f"000000-000-00000{i}-00000", county="Jefferson", auction_date=d, min_bid=100.0,
                 source="auction", harvester_source=JEFF, sale_list_url="https://example.invalid/notice.pdf",
                 sale_status="SCHEDULED") for i, d in enumerate(("2026-12-01", "2027-04-06", None))], NOW)
    assert refused == 0
    stored = {SI.identity(r): {"sale_date": "2026-12-01", "status": "active"} for r in rows}
    sent, counts = SI.plan("TX", rows, SI.registry_rows("TX"), {(JEFF, "Jefferson"): "COMPLETE"},
                           observed_at="2026-12-08T12:00:00+00:00", stored_values=stored)
    assert counts["closed_past_sale"] == 1
    by = {r["case_no"][-7]: r for r in sent}
    assert [by[k]["status"] for k in "012"] == ["closed", "active", "active"]
    assert by["0"]["delisted_at"] and by["0"].get("result_amount") is None and by["0"].get("result_date") is None
    obs = IS.status_for_row(by["0"], today=NOW.date())
    assert (obs.status, obs.basis) == ("closed", "SCHEDULED_DATE") and "publishes no result" in obs.note


# ---------------------------------------------------------------- PBFCM: a results document is not a list

def _index(*links):
    items = "".join(f'<li class="tax-list-file"><a href="{h}">{t}</a></li>' for h, t in links)
    return (f'<li class="tax-list-entity"><span class="tax-list-entity-title">Brazoria County</span>{items}</li>').encode()


class _Fetcher:
    requests = 0

    def __init__(self, pages):
        self.pages, self.asked = pages, []

    def request(self, url, accept=None, **_k):
        self.asked.append(url)
        return self.pages[url.rsplit("/", 1)[-1]]


def test_pbfcm_results_document_is_never_read_as_offered_property():
    f = _Fetcher({"taxsale.html": _index(("docs/a/12-2026xRESULTS.pdf", "Brazoria County<span> - December Sale Results</span>")),
                  "taxresale.html": _index(("docs/a/resale.pdf", "Brazoria County")),
                  "resale.pdf": b"%PDF-scan"})
    image_only = TV.TABLES.TableReadResult()
    stats: dict = {}
    assert TV.harvest_pbfcm(f, stats, read_pdf=lambda data: image_only) == []
    assert not any("RESULTS" in u for u in f.asked)
    entry = next(e for e in stats["county_entries"] if e["county"] == "Brazoria")
    # the scanned resale list still makes the county INCOMPLETE - never EMPTY
    assert entry["status"] == "INCOMPLETE" and entry["error_category"] == "PARSE_UNREADABLE_DOCUMENT"
    assert entry["ledgers"] == {"auction": "EMPTY", "laft": "INCOMPLETE"}


def test_results_document_names():
    def d(label, url="https://www.pbfcm.com/docs/1.pdf"):
        return TV.Document("Brazoria", label, url, "auction")
    assert TV.is_results_document(d("Brazoria County - December Sale Results"))
    assert TV.is_results_document(d("Brazoria County", "https://www.pbfcm.com/docs/12-2026xRESULTS.pdf"))
    assert not TV.is_results_document(d("Young County", "https://www.pbfcm.com/docs/01-2027youngtaxsale.pdf"))


# ---------------------------------------------------------------- watchdog

def _row(i, **over):
    base = {"id": i, "state": "WI", "county": "Dane", "case_no": f"C{i}", "parcel": f"P{i}", "source": "auction",
            "source_id": "wi_dane_tax_deed_auction", "status": "active", "sale_date": "2026-10-06",
            "last_seen_at": "2026-12-08T07:00:00Z"}
    base.update(over)
    return base


def test_watchdog_reports_a_standing_bid_list_apart():
    rep = W.evaluate([_row(i) for i in range(40)], [], None, NOW)
    assert rep["past_dated_auctions"] == {} and rep["listed_after_bid_due"] == {"WI|wi_dane_tax_deed_auction": 40}
    assert rep["hard_breaks"] == []


def test_watchdog_held_sale_is_not_a_lost_source_but_a_real_loss_still_is():
    def auc(n, day):
        return [_row(f"{day}{i}", source_id="sc_x", state="SC", case_no=f"{day}{i}", parcel=f"{day}{i}", sale_date=day)
                for i in range(n)]
    before = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)
    snap = W.snapshot(W.evaluate(auc(200, "2026-12-01") + auc(40, "2027-01-05"), [], None, before))
    assert W.evaluate(auc(40, "2027-01-05"), [], snap, NOW)["source_drops"] == []
    lost = W.evaluate(auc(10, "2027-01-05"), [], snap, NOW)["source_drops"]
    assert lost == [{"source": "SC|sc_x", "previous": 240, "current": 10}]
    # finished rows still on file never hide the loss of the coming sale
    assert W.evaluate(auc(200, "2026-12-01") + auc(10, "2027-01-05"), [], snap, NOW)["source_drops"]


def test_watchdog_one_parcel_two_listed_cases_is_info_a_stale_twin_is_hard():
    def fl(i, **kw):
        return _row(i, state="FL", county="Seminole", source_id="fl_realauction", sale_date="2026-12-10", parcel="SYN-1", **kw)
    rep = W.evaluate([fl(1), fl(2)], [], None, NOW)
    assert rep["duplicates"]["auction_parcel_several_cases"] == {"FL|AUCTIONS|fl_realauction": 1} and rep["hard_breaks"] == []
    assert W.evaluate([fl(1), fl(2, last_seen_at="2026-12-05T07:00:00Z")], [], None, NOW)["hard_breaks"]
    assert W.evaluate([fl(1), fl(2, last_seen_at=None)], [], None, NOW)["hard_breaks"]


def test_watchdog_several_state_certificates_on_one_parcel_are_info_a_stale_twin_is_hard():
    def al(i, **kw):
        return _row(i, **{"state": "AL", "county": "Talladega", "source": "laft", "ledger_type": "buy", "source_id": "al_ador_transcripts",
                          "sale_date": None, "parcel": "SYN-1", **kw})
    rep = W.evaluate([al(1), al(2)], [], None, NOW)
    assert rep["duplicates"]["available_parcel_several_certificates"] == {"AL|AVAILABLE|al_ador_transcripts": 1}
    assert rep["hard_breaks"] == []
    assert W.evaluate([al(1), al(2, last_seen_at="2026-12-05T07:00:00Z")], [], None, NOW)["hard_breaks"]
    assert W.evaluate([al(1), al(2, case_no=al(1)["case_no"])], [], None, NOW)["hard_breaks"]
    # any other Available list still has one row per parcel
    assert W.evaluate([al(1, source_id="sc_x"), al(2, source_id="sc_x")], [], None, NOW)["hard_breaks"]


def test_watchdog_retired_registry_rows_are_not_failing_units():
    reg = [{"state": "FL", "county": c, "source_id": "fl_laft_pioneer", "last_attempt_status": "FAILED",
            "last_attempt_at": "2026-12-07T14:00:00Z", "last_success_at": None} for c in ("Walton", "Palm Beach")]
    known = set(UF.registry_units())
    rep = W.evaluate([], reg, None, NOW, known=known)
    assert rep["failing_units"] == {"FL|fl_laft_pioneer|FAILED": 1} and rep["retired_units"] == {"FL|fl_laft_pioneer": 1}
    assert W.evaluate([], reg, None, NOW)["failing_units"] == {"FL|fl_laft_pioneer|FAILED": 2}


def test_watchdog_workflow_saves_the_baseline_after_a_red_run():
    yaml = pytest.importorskip("yaml")
    wf = yaml.safe_load((REPO / ".github/workflows/data-accuracy-watchdog.yml").read_text(encoding="utf-8"))
    steps = wf["jobs"]["watchdog"]["steps"]
    save = next(s for s in steps if str(s.get("uses", "")).startswith("actions/cache/save"))
    restore = next(s for s in steps if str(s.get("uses", "")).startswith("actions/cache/restore"))
    assert "always()" in save["if"] and save["with"]["key"] == restore["with"]["key"]
    assert save["with"]["key"].startswith(restore["with"]["restore-keys"].strip())
