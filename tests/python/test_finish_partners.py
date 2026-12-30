"""data/finish_partners.csv -> public/finish-partners.json: Florida firms whose
own websites say they help finish a tax-deed or county-land purchase, shown
free in "Who can help you finish" (owner, 2026-12-30)."""
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
import build_finish_partners as fp  # noqa: E402


def test_committed_file_is_current():
    assert fp.main(["--check"]) == 0


def test_every_firm_has_a_source_page_and_a_business_contact():
    firms = json.loads(fp.OUT.read_text(encoding="utf-8"))["states"]["FL"]
    assert len(firms) >= 100
    for e in firms:
        assert e["src"].startswith(("https://", "http://"))
        assert e.get("web") or e.get("form") or e.get("tel")
        assert e["role"] in {"money", "title", "attorney"}


def test_no_email_addresses_are_published():
    text = fp.OUT.read_text(encoding="utf-8")
    assert "@" not in text.replace("mailto", "")


def test_counties_and_tax_deed_flag():
    assert fp.counties("statewide") == "all"
    assert fp.counties("Not stated.") == "unstated"
    assert fp.counties("Duval; Clay; Nassau; St. Johns") == ["Duval", "Clay", "Nassau", "St. Johns"]
    assert fp.counties("Indian River (only county named)") == ["Indian River"]
    assert fp.NEGATED.search("General lender; no tax deed mention.")
    assert not fp.NEGATED.search("Handles tax deed quiet title actions.")


def test_order_is_not_a_ranking_but_deed_work_then_a_to_z():
    firms = json.loads(fp.OUT.read_text(encoding="utf-8"))["states"]["FL"]
    step = [e for e in firms if e["step"] == "Quiet title"]
    keys = [(-e.get("deed", 0), e["n"].lower()) for e in step]
    assert keys == sorted(keys)
