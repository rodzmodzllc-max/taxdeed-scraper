"""Auction rows the county still lists after their bid-due date (Dane County WI, 2026-12-28).

docs/audits/DATA_CHANGE_PROPOSALS.md section A: the harvester keeps these rows active
(LISTED_AFTER_DUE_SOURCE_IDS), so the app and the public publisher must show them as a
post-bid-date written-offer parcel, never hide them and never call them an upcoming sale.
"""
from __future__ import annotations

import datetime
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(REPO / "scripts"))
import publish_public_listings as pub  # noqa: E402
from harvesters.governance.inventory_status import LISTED_AFTER_DUE_SOURCE_IDS  # noqa: E402

TODAY = datetime.date(2026, 12, 28)
TEXT = "Bid date passed. The county still lists this parcel and takes written offers."
ES = "La fecha de oferta pasó. El condado aún lista esta parcela y acepta ofertas por escrito."


def dane(i=1, **kw):
    r = {c: None for c in pub.COLUMNS}
    r.update(id=f"id-{i}", state="WI", county="Dane", source="auction", source_id="wi_dane_tax_deed_auction",
             sale_date="2026-10-06", last_seen_at="2026-12-28T09:34:00Z", address="100 TEST RD", bid=5000.0, purchase_amount=5000.0,
             list_url="https://example.gov/available")
    r.update(kw)
    return r


def test_publisher_constant_mirrors_the_harvester():
    assert pub.LISTED_AFTER_DUE == LISTED_AFTER_DUE_SOURCE_IDS


def test_query_admits_listed_after_due_rows_seen_this_week_whatever_their_sale_date():
    q = pub.query(TODAY, "WI")["and"]
    week = (TODAY - datetime.timedelta(days=7)).isoformat()
    # every other auction still needs a sale date ahead
    assert f"and(source.eq.auction,sale_date.gte.{TODAY.isoformat()})" in q
    assert f"and(source.eq.auction,source_id.in.(wi_dane_tax_deed_auction),last_seen_at.gte.{week})" in q
    # the three auction/laft branches sit inside one or(...); parentheses balance
    assert q.count("(") == q.count(")")
    # the approval and not-read gates are unchanged
    assert "publication_status.in.(APPROVED,APPROVED_GRANDFATHERED)" in q and "source_id.not.in." in q


def test_listed_after_due_rows_never_make_a_calendar_sale_day():
    rows = {"WI": [dane(1), dane(2, sale_date="2024-10-22"),
                   dane(3, county="Sauk", source_id="wi_other", sale_date="2027-01-15", last_seen_at="2026-12-27T00:00:00Z")]}
    cal = pub.build_calendar(rows, TODAY, "n")
    assert [(s["county"], s["date"]) for s in cal["sales"]] == [("Sauk", "2027-01-15")]


def test_listed_after_due_rows_are_counted_but_never_sampled_as_an_upcoming_auction():
    picked = pub.candidates([dane(1), dane(2), dane(3, sale_date="2027-03-01")], TODAY)
    assert [c["sale_date"] for c in picked] == ["2027-03-01"]


def _app(path: str) -> str:
    return (REPO / path).read_text(encoding="utf-8")


@pytest.mark.parametrize("path", ["app.js", "public/app.js"])
def test_app_carries_the_same_set_and_wording(path):
    src = _app(path)
    m = re.search(r"var LISTED_AFTER_DUE = new Set\(\[([^\]]*)\]\);", src)
    assert m, "LISTED_AFTER_DUE set missing"
    assert set(json.loads("[" + m.group(1) + "]")) == set(LISTED_AFTER_DUE_SOURCE_IDS)
    assert "inventory_status.py" in src[max(0, m.start() - 800):m.start()]
    assert f'var LISTED_AFTER_DUE_TEXT = "{TEXT}";' in src
    body = src[src.index("function isPastDue(p) {"):]
    body = body[:body.index("\n}\n")]
    assert "if (listedAfterDue(p)) return false;" in body


def test_root_and_public_app_and_lang_are_identical():
    assert _app("app.js") == _app("public/app.js")
    assert _app("lang-es.js") == _app("public/lang-es.js")
    assert f'"{TEXT}": "{ES}",' in _app("lang-es.js")


def _fn(src: str, name: str) -> str:
    i = src.index(f"function {name}(")
    j = src.index("\n}\n", i)
    return src[i:j + 2]


@pytest.mark.skipif(not shutil.which("node"), reason="node not installed")
def test_is_past_due_keeps_only_listed_after_due_rows():
    src = _app("app.js")
    decl = re.search(r"var LISTED_AFTER_DUE = [^\n]*\n", src).group(0)
    script = "\n".join([
        "function isGone(p) { return !!p.gone; }", decl,
        _fn(src, "daysUntil"), _fn(src, "listedAfterDue"), _fn(src, "isPastDue"),
        "const rows = [",
        "  {source: 'auction', source_id: 'wi_dane_tax_deed_auction', sale_date: '2020-10-06'},",
        "  {source: 'auction', harvester_source: 'wi_dane_tax_deed_auction', sale_date: '2020-10-06'},",
        "  {source: 'auction', source_id: 'wi_dane_tax_deed_auction', sale_date: '2020-10-06', gone: true},",
        "  {source: 'auction', source_id: 'wi_other', sale_date: '2020-10-06'},",
        "  {source: 'auction', source_id: 'wi_dane_tax_deed_auction', sale_date: '2099-10-06'},",
        "];",
        "console.log(JSON.stringify(rows.map(p => [isPastDue(p), listedAfterDue(p)])));",
    ])
    out = subprocess.run(["node", "-e", script], capture_output=True, text=True, timeout=30, check=True).stdout
    assert json.loads(out) == [[False, True], [False, True], [True, False], [True, False], [False, False]]
