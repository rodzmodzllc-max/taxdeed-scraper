"""Florida Lands Available source repairs (2026-11-30). Synthetic fixtures
only - no live site, no production row.

  * Pioneer / TaxSmartWeb: an HTTP 5xx is retried with the bounded backoff
    (5 / 15 / 45 s, Retry-After honoured up to a cap), the office limiter is
    consulted before every attempt, a 5xx that persists ends FAILED as
    TRANSPORT_HTTP_5XX, and a 4xx (Citrus / Walton 404) is never retried.
  * Walton moved from the Pioneer list to the Clerk's own "Tax Deed List of
    Lands" page (static HTML); its own empty statement reads EMPTY.
  * Lafayette: a page whose tax-deed component carries sale entries only
    reads INCOMPLETE / UNCONFIRMED_EMPTY - never EMPTY, never COMPLETE.
"""
from __future__ import annotations

import csv
import html as _html
import json
import sys
import types
from pathlib import Path

import pytest
import requests

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(0, str(REPO))

if "playwright.sync_api" not in sys.modules:
    pw = types.ModuleType("playwright")
    sa = types.ModuleType("playwright.sync_api")
    sa.sync_playwright = None
    sys.modules["playwright"] = pw
    sys.modules["playwright.sync_api"] = sa

import harvest_laft_html as H  # noqa: E402
import harvest_laft_pioneer as pioneer  # noqa: E402
import laft_status as LS  # noqa: E402

WALTON_LIST = "https://waltonclerkfl.gov/index.asp?SEC=406CDCD9-6953-4206-B40C-03D4D1E98FDF"
LAFAYETTE = "https://www.lafayetteclerk.com/departments-services/clerk-services/tax-deeds/"


# ------------------------------------------------------------------ Pioneer

def _resp(status: int, payload=None, headers=None) -> requests.Response:
    r = requests.Response()
    r.status_code = status
    r.url = "https://pioneer.example/Home/GridSearchData"
    r.headers.update(headers or {})
    if payload is not None:
        r.headers["Content-Type"] = "application/json"
        r._content = json.dumps(payload).encode()
    else:
        r.headers["Content-Type"] = "text/html"
        r._content = b"<html><h2>Service Unavailable</h2></html>"
    return r


class _Session:
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = 0

    def get(self, url, **kw):
        self.calls += 1
        o = self.outcomes.pop(0)
        if isinstance(o, Exception):
            raise o
        return o


class _Limiter:
    def __init__(self):
        self.urls = []

    def before_request(self, url):
        self.urls.append(url)


@pytest.fixture()
def quiet(monkeypatch):
    slept: list[float] = []
    lim = _Limiter()
    monkeypatch.setattr(pioneer.time, "sleep", lambda s: slept.append(s))
    monkeypatch.setattr(pioneer, "LIMITER", lim)
    return slept, lim


def test_backoff_constants():
    assert pioneer.RETRY_BACKOFF_SECONDS == (5, 15, 45)
    assert pioneer.TRANSPORT_ATTEMPTS == 4


def test_transient_5xx_is_retried_and_the_county_reads(quiet):
    slept, lim = quiet
    s = _Session([_resp(503), _resp(502), _resp(200, {"records": 0, "rows": []})])
    rows, outcome = pioneer.harvest_county(s, "Bay", "https://b")
    assert rows == [] and outcome == {"reported": 0, "rows": 0}
    assert s.calls == 3 and slept == [5.0, 15.0]
    assert len(lim.urls) == 3  # the office limiter sees every attempt, retries included


def test_persistent_5xx_ends_failed_with_its_category(quiet):
    slept, lim = quiet
    s = _Session([_resp(503)] * pioneer.TRANSPORT_ATTEMPTS)
    with pytest.raises(requests.HTTPError) as ei:
        pioneer.harvest_county(s, "St. Johns", "https://sj")
    assert s.calls == pioneer.TRANSPORT_ATTEMPTS == len(lim.urls)
    assert slept == [5.0, 15.0, 45.0]  # no sleep after the last attempt
    assert LS.describe_exception(ei.value)[0] == "TRANSPORT_HTTP_5XX"
    # Cloudflare's 522 (Levy, 2026-11-30) is a 5xx like any other
    s = _Session([_resp(522)] * pioneer.TRANSPORT_ATTEMPTS)
    with pytest.raises(requests.HTTPError) as ei:
        pioneer.harvest_county(s, "Levy", "https://l")
    assert LS.describe_exception(ei.value)[0] == "TRANSPORT_HTTP_5XX"


def test_404_is_an_answer_and_never_retried(quiet):
    slept, _ = quiet
    s = _Session([_resp(404)])
    with pytest.raises(requests.HTTPError) as ei:
        pioneer.harvest_county(s, "Citrus", "https://c")
    assert s.calls == 1 and slept == []
    assert LS.describe_exception(ei.value)[0] == "TRANSPORT_HTTP_404"


def test_transport_failures_share_the_backoff(quiet):
    slept, _ = quiet
    s = _Session([requests.exceptions.ConnectionError("reset"), requests.exceptions.Timeout("slow"),
                  _resp(200, {"records": 0, "rows": []})])
    pioneer.harvest_county(s, "Duval", "https://d")
    assert s.calls == 3 and slept == [5.0, 15.0]
    s = _Session([requests.exceptions.ConnectionError("reset")] * pioneer.TRANSPORT_ATTEMPTS)
    with pytest.raises(requests.exceptions.ConnectionError):
        pioneer.harvest_county(s, "Duval", "https://d")


def test_retry_after_is_honoured_but_capped():
    assert pioneer._retry_delay(1, _resp(503, headers={"Retry-After": "30"})) == 30.0
    assert pioneer._retry_delay(1, _resp(503, headers={"Retry-After": "3600"})) == float(pioneer.RETRY_AFTER_CAP_SECONDS)
    assert pioneer._retry_delay(3, _resp(503, headers={"Retry-After": "10"})) == 45.0
    assert pioneer._retry_delay(2, _resp(503, headers={"Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT"})) == 15.0
    assert pioneer._retry_delay(1, None) == 5.0


def test_citrus_limit_still_wins_over_a_shorter_backoff(tmp_path, monkeypatch):
    import host_limits as HL  # noqa: PLC0415
    clock = {"t": 1_800_000_000.0}
    waits: list[float] = []

    def sleep(s):
        waits.append(s)
        clock["t"] += s

    monkeypatch.setattr(pioneer.time, "sleep", sleep)
    monkeypatch.setattr(pioneer, "LIMITER", HL.HostLimiter(tmp_path / "c.json", clock=lambda: clock["t"], sleep=sleep))
    s = _Session([_resp(503), _resp(200, {"records": 0, "rows": []})])
    pioneer.harvest_county(s, "Citrus", "https://search.citrusclerk.org/TaxSmartWeb")
    # backoff 5 s, then the office limiter tops it up to its 60 s spacing
    assert waits == [5.0, 55.0]


def test_main_records_failed_after_retries(tmp_path, monkeypatch, quiet):
    src = tmp_path / "pioneer.csv"
    src.write_text("County,BaseUrl,Notes\nClay,https://landmark.clayclerk.com/TaxDeed,x\n", encoding="utf-8")
    monkeypatch.setattr(pioneer, "SOURCES_CSV", src)
    monkeypatch.setattr(pioneer, "OUT_DIR", tmp_path)
    monkeypatch.setattr(pioneer, "OUT_JSON", tmp_path / "p.json")
    monkeypatch.setattr(pioneer, "OUT_CSV", tmp_path / "p.csv")
    monkeypatch.setattr(pioneer._LS, "permission_gate", lambda *a, **k: 0)
    monkeypatch.setattr(pioneer, "StatusRecorder",
                        lambda *a, **k: LS.StatusRecorder(*a, path=tmp_path / "status.json", **k))
    monkeypatch.setattr(pioneer.requests, "Session", lambda: _Session([_resp(503)] * pioneer.TRANSPORT_ATTEMPTS))
    assert pioneer.main() == 0
    data = json.loads((tmp_path / "status.json").read_text(encoding="utf-8"))
    entries = data["counties"] if isinstance(data, dict) else data
    clay = [e for e in entries if e["county"] == "Clay"][0]
    assert clay["status"] == "FAILED" and clay["error_category"] == "TRANSPORT_HTTP_5XX"


# ------------------------------------------------------------------ Walton

def _sources(name):
    with open(REPO / "data" / name, newline="", encoding="utf-8") as fh:
        return {r["County"]: r for r in csv.DictReader(fh)}


def test_walton_reads_the_clerks_own_list_page():
    assert "Walton" not in _sources("laft_pioneer_counties.csv")
    w = _sources("laft_html_sources.csv")["Walton"]
    assert w["Url"] == w["SourcePage"] == WALTON_LIST


def test_walton_empty_statement_is_empty():
    page = (b"<html><body><div id='content'><h1>Tax Deed List of Lands</h1>"
            b"<p>No list of available land is currently available. Please check back later.</p></div></body></html>")
    rows, outcome = H.extract_rows_with_outcome(page, "Walton", WALTON_LIST)
    assert rows == [] and outcome["empty_marker"] is True
    # a page without the statement is not EMPTY
    rows, outcome = H.extract_rows_with_outcome(b"<html><body><h1>Tax Deed List of Lands</h1></body></html>",
                                                "Walton", WALTON_LIST)
    assert rows == [] and outcome["empty_marker"] is False and outcome["sale_component_only"] is False


# ------------------------------------------------------------------ Lafayette

def _component(entries) -> bytes:
    attr = _html.escape(json.dumps(entries), quote=True)
    return (f'<html><body><main><h1>Tax Deed Sales</h1><p>Upcoming Tax Deed Sales</p>'
            f'<tax-deed-sales :taxdeeds="{attr}"></tax-deed-sales></main></body></html>').encode()


def _sale(status="redeemed"):
    return {"ID": 1, "link": "https://www.lafayetteclerk.com/taxdeeds/99-001/", "file": "99-001",
            "parcel": "R00000-001", "cert": "1 of 2024", "status": status}


def test_lafayette_sale_only_component_is_flagged():
    rows, outcome = H.extract_rows_with_outcome(_component([_sale()]), "Lafayette", LAFAYETTE)
    assert rows == [] and outcome["sale_component_only"] is True and outcome["empty_marker"] is False
    assert outcome["header_table_found"] is False
    # an empty component, or no component, is not "sale entries only"
    assert H.extract_rows_with_outcome(_component([]), "Lafayette", LAFAYETTE)[1]["sale_component_only"] is False
    assert H.extract_rows_with_outcome(b"<html></html>", "Lafayette", LAFAYETTE)[1]["sale_component_only"] is False
    # a landavailables entry beside the sale is read as inventory
    la = dict(_sale(status=""), link="https://www.lafayetteclerk.com/landavailables/99-002/", file="99-002",
              parcel="R00000-002")
    rows, outcome = H.extract_rows_with_outcome(_component([_sale(), la]), "Lafayette", LAFAYETTE)
    assert [r["case_no"] for r in rows] == ["99-002"] and outcome["sale_component_only"] is False


def test_lafayette_source_url_is_the_redesigned_page():
    assert _sources("laft_html_sources.csv")["Lafayette"]["Url"] == LAFAYETTE


def _run_html_main(tmp_path, monkeypatch, pages: dict[str, bytes]) -> dict:
    src = tmp_path / "html.csv"
    with open(src, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["County", "Url", "SourcePage", "Notes"])
        for county, url in (("Lafayette", LAFAYETTE), ("Walton", WALTON_LIST)):
            w.writerow([county, url, url, ""])
    monkeypatch.setattr(H, "SOURCES_CSV", src)
    monkeypatch.setattr(H, "OUT_DIR", tmp_path)
    monkeypatch.setattr(H, "OUT_JSON", tmp_path / "h.json")
    monkeypatch.setattr(H, "OUT_CSV", tmp_path / "h.csv")
    monkeypatch.setattr(H._LS, "permission_gate", lambda *a, **k: 0)
    monkeypatch.setattr(H, "load_cache", lambda name: {})
    monkeypatch.setattr(H, "save_cache", lambda name, c: None)
    monkeypatch.setattr(H, "record_cache_stats", lambda *a, **k: None)
    monkeypatch.setattr(H, "load_freshness", lambda *a, **k: {})
    monkeypatch.setattr(H, "write_evidence", lambda *a, **k: None)
    monkeypatch.setattr(H, "StatusRecorder", lambda *a, **k: LS.StatusRecorder(*a, path=tmp_path / "status.json", **k))
    monkeypatch.setattr(H, "conditional_get", lambda fetcher, url, entry, timeout=30: ("fetched", pages[url], {"sha256": "x"}))
    assert H.main() == 0
    data = json.loads((tmp_path / "status.json").read_text(encoding="utf-8"))
    entries = data["counties"] if isinstance(data, dict) else data
    return {e["county"]: e for e in entries}


def test_html_main_statuses(tmp_path, monkeypatch):
    pages = {LAFAYETTE: _component([_sale()]),
             WALTON_LIST: b"<p>No list of available land is currently available. Please check back later.</p>"}
    by = _run_html_main(tmp_path, monkeypatch, pages)
    assert by["Lafayette"]["status"] == "INCOMPLETE" and by["Lafayette"]["error_category"] == "UNCONFIRMED_EMPTY"
    assert by["Walton"]["status"] == "EMPTY"
