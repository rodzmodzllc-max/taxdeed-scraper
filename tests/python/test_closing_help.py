"""data/closing_help_links.csv -> public/closing-help.json, and the Texas title
agencies (public/title-agencies-tx.json): "Who can help you finish"."""
import csv
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
import build_closing_help as links  # noqa: E402
import build_title_agencies_tx as tx  # noqa: E402


def test_committed_links_are_current():
    assert links.main(["--check"]) == 0


def test_steps_only_for_pages_that_were_read():
    with links.SRC.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) >= 42
    assert all(r["page_read"] == "yes" for r in rows if r["how_to_use"])
    assert all(r["url"].startswith("https://") and "google." not in r["url"] for r in rows)


def test_texas_file_is_valid_and_names_businesses_only():
    doc = json.loads(tx.OUT.read_text(encoding="utf-8"))
    assert tx.problems(doc) == []
    assert "\b" not in (REPO / "scripts" / "build_title_agencies_tx.py").read_text(encoding="utf-8")


def test_names_keep_their_spelling():
    assert tx.nice("1ST CHOICE TITLE, LLC") == "1st Choice Title, LLC"
    assert tx.nice("STEWART'S TITLE OF TEXAS") == "Stewart's Title of Texas"


def test_order_is_texas_first_then_fewest_counties():
    ap = [{"agy_lic_nbr": a, "title_agent_name": n, "county": c} for a, n, c in
          [("1", "WIDE", "Harris"), ("1", "WIDE", "Dallas"), ("2", "LOCAL", "Harris"), ("3", "AWAY", "Harris")]]
    names = [{"agy_lic_nbr": a, "city_name": "X", "st_cd": s} for a, s in [("1", "TX"), ("2", "TX"), ("3", "CA")]]
    doc = tx.build(ap, names, "2026-12-08")
    assert [doc["agencies"][i][0] for i in doc["counties"]["Harris"]] == ["Local", "Wide", "Away"]
