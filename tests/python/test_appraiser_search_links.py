"""Appraiser links outside Florida (2026-12-27; docs/enrichment-gaps-2026-12-27.md item 4).

app.js opens a county's own record page by the record's number only for the
counties in APPRAISER_SEARCH, and only when the number has that county's
shape. A stored url_appraiser always wins. FIXTURE numbers only."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]


def _run(cases):
    if not shutil.which("node"):
        pytest.skip("node not installed")
    src = (REPO / "public/app.js").read_text(encoding="utf-8")
    start = src.index("var APPRAISER_MOVED_HOSTS")
    end = src.index("// Internal build reference")
    code = ("var APPRAISER_HTTPS_HOSTS = [];\n" + src[start:end] +
            "\nconsole.log(JSON.stringify(" + json.dumps(cases) + ".map(c => { const r = appraiserLink(c); return r && r.url; })));")
    out = subprocess.run(["node", "-e", code], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def test_county_deep_links_need_the_countys_own_number_shape():
    got = _run([
        {"state": "TX", "county": "Dallas", "case_no": "00000000000000001"},
        {"state": "TX", "county": "Dallas", "case_no": "TX-00-00001"},
        {"state": "MN", "county": "Hennepin", "parcel": "00-000-00-00-0001"},
        {"state": "MO", "county": "St. Louis City", "parcel": "00000000001"},
        {"state": "PA", "county": "Philadelphia", "parcel": "000000001"},
        {"state": "PA", "county": "Philadelphia", "parcel": "0000000001"},
        {"state": "TX", "county": "Harris", "case_no": "00000000000000001"},
        {"state": "TX", "county": "Dallas", "case_no": "00000000000000001", "url_appraiser": "https://example.gov/x?id=1"},
    ])
    assert got == [
        "https://www.dallascad.org/AcctDetailRes.aspx?ID=00000000000000001",
        None,
        "https://www16.co.hennepin.mn.us/pins/pidresult.jsp?pid=0000000000001",
        "https://www.stlouis-mo.gov/data/address-search/index.cfm?parcelid=00000000001",
        "https://property.phila.gov/?p=000000001",
        None,
        None,
        "https://example.gov/x?id=1",
    ]
