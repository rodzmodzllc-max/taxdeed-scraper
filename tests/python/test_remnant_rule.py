"""Small strips and easements (owner, 2026-12-10): the one rule, its uses and its mirror in app.js."""
from __future__ import annotations

import datetime
import json
import re
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
import publish_public_listings as pub  # noqa: E402
import remnant_rule as R  # noqa: E402
import saved_search_match as SSM  # noqa: E402

CASES = json.loads((REPO / "tests/python/fixtures/remnant_cases.json").read_text(encoding="utf-8"))["cases"]
APP = (REPO / "public/app.js").read_text(encoding="utf-8")


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_vectors(case):
    assert R.remnant_reason(case["row"]) == case["reason"]


def test_both_ways_are_covered():
    reasons = {c["reason"] for c in CASES}
    assert {"text", "size", None} <= reasons


def test_app_js_carries_the_same_threshold_and_codes():
    assert re.search(r"var REMNANT_MAX_SQFT = 1000\b", APP)
    m = re.search(r"var REMNANT_DOR_CODES = \{([^}]*)\}", APP)
    assert m and set(re.findall(r'"(\d+)"', m.group(1))) == set(R.REMNANT_DOR_CODES)
    assert "function remnantReason(p)" in APP and "function isRemnant(p)" in APP


def test_saved_search_skips_remnants_unless_asked():
    row = {"source": "laft", "county": "Bay", "status": "active", "lot_sqft": 400}
    assert SSM.matches({"counties": ["Bay"]}, row) is False
    assert SSM.matches({"counties": ["Bay"], "include_remnants": True}, row) is True
    assert "include_remnants" in SSM.CRITERIA_KEYS


def test_public_listings_never_read_remnants():
    base = {c: None for c in pub.COLUMNS}
    keep = dict(base, id="a", state="FL", county="Leon", source="laft", address="1 Test Dr", acreage=0.5)
    strip = dict(base, id="b", state="FL", county="Leon", source="laft", address="2 Test Dr", legal_desc="EASEMENT OVER W 5 FT")
    got = pub.read_rows(lambda q: [keep, strip], datetime.date(2026, 12, 10))
    assert all([r["id"] for r in rows] == ["a"] for rows in got.values())
