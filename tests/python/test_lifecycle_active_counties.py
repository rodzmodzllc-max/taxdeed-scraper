"""The lifecycle's list of counties with active rows (2026-12-26).

The old read took every active row's county, keyset by id, and walked the
whole state on the (state, id) index: past the statement time limit under load
(HTTP 500 on 2026-12-22, 12-23 and 12-25). `active_counties` asks for one county
name at a time, ordered by county, which the unique key index answers.
"""
from __future__ import annotations

import sys
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import laft_lifecycle as LL  # noqa: E402


class Api:
    def __init__(self, rows, ignore_filter=False):
        self.rows = rows
        self.queries: list[str] = []
        self.ignore_filter = ignore_filter

    def get(self, query):
        self.queries.append(query)
        p = dict(urllib.parse.parse_qsl(query))
        rows = [r for r in self.rows if r["state"] == p["state"][3:] and r["source"] == p["source"][3:]
                and r["status"] == p["status"][3:]]
        if "county" in p and not self.ignore_filter:
            rows = [r for r in rows if r["county"] > p["county"][3:]]
        rows.sort(key=lambda r: r["county"])
        return [{"county": r["county"]} for r in rows[: int(p["limit"])]]

    def get_all(self, query):                    # the old read must not come back
        raise AssertionError("active_counties must not page the whole state")


def _row(county, status="active", state="FL", source="laft"):
    return {"state": state, "source": source, "county": county, "status": status}


def test_every_county_with_an_active_row_once_in_order():
    rows = [_row("Volusia"), _row("Alachua"), _row("Alachua"), _row("St. Lucie"), _row("Miami-Dade"),
            _row("Bay", status="closed"), _row("Duval", state="LA"), _row("Clay", source="auction")]
    api = Api(rows)
    assert LL.active_counties(api, "FL") == ["Alachua", "Miami-Dade", "St. Lucie", "Volusia"]
    assert len(api.queries) == 5                 # one per county, one to find the end
    assert all("order=county.asc" in q and "limit=1" in q and "order=id" not in q for q in api.queries)


def test_a_county_name_with_spaces_and_dots_is_sent_as_one_value():
    api = Api([_row("St. Lucie"), _row("St. Johns"), _row("Volusia")])
    assert LL.active_counties(api, "FL") == ["St. Johns", "St. Lucie", "Volusia"]
    assert any("county=gt.St.%20Johns" in q for q in api.queries)


def test_no_active_rows_is_an_empty_list():
    assert LL.active_counties(Api([_row("Bay", status="closed")]), "FL") == []


def test_a_server_that_ignores_the_filter_never_loops():
    api = Api([_row("Alachua"), _row("Bay")], ignore_filter=True)
    assert LL.active_counties(api, "FL") == ["Alachua"]
    assert len(api.queries) == 2
