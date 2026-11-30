"""Oconee SC after its sale (2026-11-30).

Once the November sale was over the county replaced the list with: "The 2026
Delinquent Tax Sale has concluded. The tax sale property list is no longer
available." - outside any table. The read was FAILED / PARSE_NO_TABLE for 22
runs (the admin's Needs attention panel flagged it). That sentence is the
county's own statement that no list is posted: EMPTY, signal sale_concluded.
A page with neither rows nor that statement still reads FAILED.
"""
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(1, str(ROOT))

import harvest_expansion as HX  # noqa: E402
from harvesters.otc.adapters import expansion as X  # noqa: E402

NOW = datetime(2026, 11, 30, tzinfo=timezone.utc)
SRC = next(s for s in X.SOURCES["SC"] if s.config.source_id == "sc_oconee_tax_sale_list")

CONCLUDED = """<html><body><h1>Sale List</h1>
<table><tr><th>Item</th><th>Map Number</th><th>Owner Name</th><th>Description</th><th>Total Tax Due</th></tr></table>
<h2>Oconee County Delinquent Tax Sale Information</h2>
<p>The 2026 Delinquent Tax Sale has concluded. The tax sale property list is no longer available.</p>
</body></html>"""

NOTHING = """<html><body><h1>Sale List</h1><p>Page under maintenance.</p></body></html>"""


def _run(tmp_path, html):
    page = tmp_path / "oconee.html"
    page.write_text(html, encoding="utf-8")
    return HX.run_source(SRC, None, None, retrieved_at=NOW, fixture=str(page))


def test_the_countys_sale_concluded_statement_reads_empty(tmp_path):
    status, recs, cat, detail, signal = _run(tmp_path, CONCLUDED)
    assert (status, recs, cat, signal) == ("EMPTY", [], None, "sale_concluded")


def test_a_page_without_rows_or_that_statement_still_fails(tmp_path):
    status, recs, cat, _detail, _signal = _run(tmp_path, NOTHING)
    assert status == "FAILED" and cat == "PARSE_NO_TABLE" and recs == []


def test_page_text_is_matched_without_markup():
    html = "<p>The 2026 Delinquent Tax Sale has <b>concluded</b>.\n The tax sale property list is no longer available.</p><script>x</script>"
    assert HX.page_states_empty(html, SRC.config.page_empty_patterns)
