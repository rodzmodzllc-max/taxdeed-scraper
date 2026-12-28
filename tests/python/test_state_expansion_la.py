"""Louisiana activation (state-expansion sprint, 2026-09-30).

East Baton Rouge Parish's open-data adjudicated-property list is the first
source of a third production state. These tests pin the whole path the
state takes that FL / TX never needed: the sync script for adapter records,
the laft-job steps, and the frontend assets of a third state page - and the
one rule the owner's publication decision rests on: the list is DATED and
is never presented as available now.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pytest
import yaml

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(1, str(REPO))

from harvesters.governance import county_source_registry as csr  # noqa: E402
from harvesters.governance import publication as pub  # noqa: E402
from harvesters.governance import states  # noqa: E402
from harvesters.otc.adapters import louisiana as LA  # noqa: E402
import sync_state_inventory as SYNC  # noqa: E402

WF = REPO / ".github/workflows/harvest-and-sync.yml"


def _row(**kw):
    base = {"state": "LA", "source": "laft", "county": "East Baton Rouge", "case_no": "012-3456-7", "source_id": "la_ebr_adjudicated",
            "address": "10 FIXTURE AVE", "bid": 0, "purchase_amount": None, "purchase_amount_kind": "NOT_PUBLISHED",
            "inventory_type": "ADJUDICATED_PROPERTY", "list_as_of": "2024-02-27", "status": "active"}
    base.update(kw)
    return base


# ==================== sync ====================

def test_s01_sync_plan_stamps_the_registry_decision_the_ledger_and_the_source():
    reg = SYNC.registry_rows("LA")
    rows, counts = SYNC.plan("LA", [_row(), _row(case_no="098-7654-3", latitude=30.4)], reg, {"East Baton Rouge": "COMPLETE"})
    assert counts == {"input": 2, "upsert": 2, "skipped_unit_not_read": 0, "wrong_state": 0, "withheld_not_publishable": 0,
                      "written_review_pending": 0}
    for r in rows:
        assert r["publication_status"] == "APPROVED" and r["ledger_type"] == "buy" and r["harvester_source"] == "la_ebr_adjudicated"
        assert r["list_as_of"] == "2024-02-27" and r["purchase_amount"] is None
    # PostgREST bulk upsert: one key set for every row; a key absent on a row is sent as NULL.
    assert len({tuple(sorted(r)) for r in rows}) == 1 and rows[0]["latitude"] is None and rows[1]["latitude"] == 30.4


def test_s01b_sync_never_sends_a_null_purchase_url_over_a_verified_path():
    # Production run 36865938855: the adapter row carries purchase_url=None, the
    # lifecycle had stored county_instructions + the Parish Attorney's URL, and the
    # upsert's NULL broke properties_purchase_path_url_check - the whole LA sync
    # failed. The list re-sync now leaves the stored verified path alone.
    reg = SYNC.registry_rows("LA")
    rows, _ = SYNC.plan("LA", [_row(purchase_url=None, purchase_url_kind=None), _row(case_no="098-7654-3", purchase_url=None, purchase_url_kind=None)],
                        reg, {"East Baton Rouge": "COMPLETE"})
    assert all("purchase_url" not in r and "purchase_url_kind" not in r for r in rows)
    assert all(r["list_as_of"] == "2024-02-27" for r in rows)              # the list date IS sent - it restores a nulled one
    # A source whose rows all carry a URL still sends it (the pair together).
    both, _ = SYNC.plan("LA", [_row(purchase_url="https://www.brla.gov/x", purchase_url_kind="purchase_instructions")], reg, {"East Baton Rouge": "COMPLETE"})
    assert both[0]["purchase_url"] == "https://www.brla.gov/x" and both[0]["purchase_url_kind"] == "purchase_instructions"
    # A source that states its own path on the row (the expansion runner) keeps the
    # pair beside it, NULL included, so a row's path type and URL never disagree.
    stated, _ = SYNC.plan("LA", [_row(purchase_path_type="county_instructions", purchase_url="https://www.brla.gov/x", purchase_url_kind="purchase_instructions"),
                                 _row(case_no="098-7654-3", status="closed", purchase_path_type=None, purchase_url=None, purchase_url_kind=None)],
                          reg, {"East Baton Rouge": "COMPLETE"})
    assert all("purchase_url" in r and "purchase_path_type" in r for r in stated)
    assert stated[1]["purchase_url"] is None and stated[1]["purchase_path_type"] is None


def test_s02_sync_syncs_nothing_for_a_unit_that_was_not_read_and_refuses_unactivated_states():
    reg = SYNC.registry_rows("LA")
    for status in ({}, {"East Baton Rouge": "FAILED"}, {"East Baton Rouge": "EMPTY"}):
        rows, counts = SYNC.plan("LA", [_row()], reg, status)
        assert rows == [] and counts["skipped_unit_not_read"] == 1
    rows, counts = SYNC.plan("LA", [_row(state="FL")], reg, {"East Baton Rouge": "COMPLETE"})
    assert rows == [] and counts["wrong_state"] == 1
    with pytest.raises(ValueError, match="not activated"):
        SYNC.plan("AR", [], SYNC.registry_rows("AR"), {})
    with pytest.raises(ValueError, match="not a production, governance-approved"):
        SYNC.plan("LA", [_row(source_id="la_unknown")], reg, {"East Baton Rouge": "COMPLETE"})


def test_s03_sync_reads_the_harvesters_own_status_file_shape(tmp_path):
    p = tmp_path / "s.json"
    p.write_text(json.dumps([{"county": "East Baton Rouge", "state": "LA", "status": "COMPLETE", "harvester": "la_ebr_adjudicated"}]))
    assert SYNC.status_units(p) == {"East Baton Rouge": "COMPLETE"}
    assert SYNC.status_units(tmp_path / "missing.json") == {}


def test_s04_dry_run_makes_no_request_and_a_missing_credential_refuses(tmp_path, monkeypatch):
    rows = tmp_path / "r.json"
    rows.write_text(json.dumps([_row()]))
    status = tmp_path / "s.json"
    status.write_text(json.dumps([{"county": "East Baton Rouge", "state": "LA", "status": "COMPLETE"}]))
    monkeypatch.setattr(SYNC, "upsert", lambda *a, **k: pytest.fail("no request in dry-run / without credentials"))
    assert SYNC.main(["--state", "LA", "--rows", str(rows), "--status", str(status), "--dry-run"]) == 0
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_KEY", raising=False)
    assert SYNC.main(["--state", "LA", "--rows", str(rows), "--status", str(status)]) == 2


# ==================== governance ====================

def test_g01_the_registry_row_is_the_owner_decision_on_the_live_evidence():
    row = csr.lookup(csr.load_registry(), "LA", "East Baton Rouge")
    assert row.is_production and row.runnable and row.governance_status == "APPROVED"
    assert pub.effective_publication(row) == "APPROVED" and pub.publication_problems(row) == []
    assert "never as available now" in row.restrictions and "2024-02-27" in row.restrictions
    assert "36752875012" in row.evidence_ref and "PUBLIC_DOMAIN" in row.evidence_ref
    assert row.publishing_unit == "PARISH" and row.amount_kind == "NOT_PUBLISHED" and not row.purchase_url
    # + New Orleans (the Redevelopment Authority's CC0 open data, 2026-12-16); nothing else in LA is runnable.
    # + Caddo Parish's sealed-bid notices (AUCTIONS, 2026-12-28).
    assert [r.source_id for r in csr.load_registry() if r.state == "LA"] == ["la_caddo_adjudicated_bids", "la_ebr_adjudicated",
                                                                             "la_nora_uncommitted"]
    assert states.PRODUCTION_STATES == frozenset({"FL", "TX", "LA", "MI", "WY", "SC", "CO", "WI", "MO", "OK", "PA", "MN", "TN", "AZ", "AL"})
    assert LA.APPROVED_LICENSE_ID == "PUBLIC_DOMAIN"


# ==================== workflow ====================

def test_w01_louisiana_runs_in_the_existing_laft_job_after_florida_and_can_never_fail_it():
    wf = yaml.safe_load(WF.read_text(encoding="utf-8"))
    on = wf.get("on") or wf.get(True)
    assert on["schedule"] == [{"cron": "13 10 * * *"}, {"cron": "13 4 * * *"}, {"cron": "37 11 * * *"}, {"cron": "37 3 * * *"}]   # unchanged
    steps = wf["jobs"]["laft"]["steps"]
    names = [s.get("name", "") for s in steps]
    la = [i for i, n in enumerate(names) if n.startswith("Louisiana")]
    fl_gate = names.index("Publication gate (source-level customer publication, migration 022)")
    assert len(la) == 5 and min(la) > fl_gate      # harvest, sync, lifecycle, inventory status (2026-10-11), freshness + gate
    for i in la:
        assert steps[i].get("continue-on-error") is True and str(steps[i].get("if", "")).startswith("always()"), names[i]
    runs = " ".join(steps[i]["run"] for i in la)
    assert "harvest_state_inventory.py --state LA" in runs and "sync_state_inventory.py --state LA" in runs
    assert "laft_lifecycle.py --state LA --status out/harvest_louisiana_status.json --harvest out/harvest_louisiana.json" in runs
    assert "publication-gate-la.json" in runs and "unit-freshness-la.json" in runs     # Florida's reports are never overwritten
    assert "inventory_status_writer.py --state LA --report out/public/inventory-status-la.json" in runs
    # Texas / LGBS untouched: the texas job is still manual-only and names no Louisiana step.
    assert "Louisiana" not in json.dumps(wf["jobs"]["texas"]) and "harvest_state_inventory" not in json.dumps(wf["jobs"]["texas"])


# ==================== frontend ====================

def test_f01_a_third_state_page_with_its_own_assets():
    app = (REPO / "public/app.js").read_text(encoding="utf-8")
    assert re.search(r'LA: \{ name: "Louisiana", page: "la\.html", basemap: "la-parishes\.svg".*unit: "Parish"', app)
    assert "LA: { x: { lon: 0.175438596" in app
    assert 'LA: { basemap: "la-parishes.svg"' in (REPO / "public/explore.js").read_text(encoding="utf-8")
    assert "LA: { center: [-91.9, 31.0]" in (REPO / "public/satellite-map.js").read_text(encoding="utf-8")
    html = (REPO / "public/la.html").read_text(encoding="utf-8")
    assert '<body data-state="LA">' in html and "<title>Louisiana Tax Sale Properties — TAXACQ</title>" in html   # 2026-12-14: the page names its state; the sign-in card stays the product's
    for page in ("index.html", "tx.html", "la.html"):
        text = (REPO / "public" / page).read_text(encoding="utf-8")
        # One header state selector per page (options built from STATE_META, which carries LA).
        assert text.count('<select id="stateSelect" aria-label="State"></select>') == 1 and "data-state-link" not in text, page
    sw = (REPO / "public/sw.js").read_text(encoding="utf-8")
    # The offline fallback serves any precached state page (six-state expansion made it generic).
    assert '"/la.html",' in sw and '"/la-parishes.svg",' in sw and "STATE_PAGES.includes(statePage)" in sw
    for f in ("la.html", "la-parishes.svg"):
        assert (REPO / f).read_text(encoding="utf-8") == (REPO / "public" / f).read_text(encoding="utf-8"), f


def test_f02_the_parish_basemap_and_centroids_agree_on_all_64_parishes():
    svg = (REPO / "public/la-parishes.svg").read_text(encoding="utf-8")
    names = re.findall(r'<path data-county="([^"]+)"', svg)
    cent = json.loads((REPO / "public/county-centroids.json").read_text(encoding="utf-8"))
    assert len(names) == 64 and set(names) == set(cent["LA"]) and "East Baton Rouge" in names
    assert cent["LA"]["East Baton Rouge"]["fips"] == "22033"
    assert 'viewBox="0 0 1000 901"' in svg and 'id="laMap"' in svg
    # The adapter's county value is a basemap parish name, exactly.
    assert LA.EBR_SOURCE.county in names


def test_f03_the_dated_list_is_never_called_available_now():
    app = (REPO / "public/app.js").read_text(encoding="utf-8")
    assert 'const isDatedList = p => p && p.source === "laft" && p.inventory_type === "ADJUDICATED_PROPERTY";' in app
    # Every availability statement branches on it before the Florida "available now" wording.
    kicker = app[app.index("  else if (p.source === \"laft\") {"):]
    assert kicker.index("isDatedList(p)") < kicker.index('"Lands Available list · over the counter"')
    when = app[app.index('else if (isLaft && txStatus)'):]
    assert when.index("isDatedList(p)") < when.index('"Available now - no auction date"')
    assert "Not verified as available now - on the Parish's adjudicated-property list as of" in app
    assert 'ADJUDICATED_PROPERTY: "Adjudicated to the parish after no one bought it at the tax sale (Louisiana)"' in app
    assert 'PAGE_STATE === "LA" ? "Adjudicated property (a dated Parish list, not verified available now) and Redevelopment Authority property not under contract"' in app
