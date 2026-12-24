"""Owner, 2026-12-24: filters for "already has a building", "buildable land" and
"accessible" on Auctions and Available. Each choice reads the county record; a
property whose record says nothing never matches a choice."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
APP = (REPO / "public/app.js").read_text(encoding="utf-8")
STATE_PAGES = ("index.html", "tx.html", "la.html", "mi.html", "pa.html", "mo.html", "ok.html", "az.html")


def _func(name: str) -> str:
    i = APP.index(f"function {name}(")
    j = APP.index("{", i)
    depth = 0
    for k in range(j, len(APP)):
        depth += {"{": 1, "}": -1}.get(APP[k], 0)
        if depth == 0:
            return APP[i:k + 1]
    raise AssertionError(name)


def _vars(*names: str) -> str:
    out = []
    for n in names:
        m = re.search(rf"^var {n} = .*?;\n(?=var |function |//|\S)", APP, re.M | re.S)
        assert m, n
        out.append(m.group(0))
    return "".join(out)


def test_every_state_page_carries_the_row_and_no_certificate_ledger_shows_it():
    for page in STATE_PAGES:
        html = (REPO / "public" / page).read_text(encoding="utf-8")
        assert html.count('id="propertyKindRow"') == 1, page
        for v in ('value="building">Already has a building', 'value="buildable">Buildable land', 'value="land">Land only'):
            assert v in html, (page, v)
        assert 'id="accessibleOnly"' in html and "It is not a zoning or permit check" in html, page
    assert 'kindRow.hidden = key === "certificate"' in APP
    assert 'bindSelect("propertyKindFilter", "propertyKind")' in APP and 'bindCheckbox("accessibleOnly", "accessibleOnly")' in APP


@pytest.mark.skipif(not shutil.which("node"), reason="node not installed")
def test_the_rules_read_the_record_and_never_guess():
    src = (_vars("REMNANT_MAX_SQFT", "REMNANT_DOR_CODES", "REMNANT_USE_RX", "REMNANT_LEAD_RX", "REMNANT_LEGAL_RX",
                 "REMNANT_ANYWHERE_RX", "REMNANT_CACHE", "HOME_LAND_RX", "HOME_TYPES", "HOME_TX_CODES")
           + "".join(_func(n) for n in ("remnantHasBuilding", "remnantReason", "isRemnant", "cardHomeType",
                                        "propertyKindOf", "hasStreetAddress")))
    cases = {
        "house": {"land_use": "Single Family", "address": "12 Oak St"},
        "improved": {"market": 90000, "land_value": 20000, "address": "PO BOX 4"},
        "vacant": {"land_use": "Vacant Residential", "lot_sqft": 9000, "address": "0 Main St"},
        "flood": {"land_use": "Vacant Residential", "lot_sqft": 9000, "flood_sfha": True},
        "strip": {"land_use": "Vacant", "lot_sqft": 300},
        "bare": {"market": 15000, "land_value": 15000, "lot_sqft": 20000},
        "unknown": {"address": "Parcel only"},
    }
    js = src + "\nconst c=" + json.dumps(cases) + ";const o={};for(const k in c)o[k]=[propertyKindOf(c[k]),hasStreetAddress(c[k])];console.log(JSON.stringify(o));"
    out = json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)
    assert out == {
        "house": ["building", True], "improved": ["building", False], "vacant": ["buildable", False],
        "flood": ["land", False], "strip": ["land", False], "bare": ["buildable", False], "unknown": ["", False],
    }
