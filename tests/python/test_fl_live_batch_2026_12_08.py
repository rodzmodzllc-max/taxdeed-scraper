"""Florida sizes and tax-roll facts for live rows, in batches (2026-12-08).

Synthetic identifiers with each county's shape - never a real parcel."""
from __future__ import annotations

import importlib
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))


@pytest.fixture
def mods(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "x")
    epd = importlib.import_module("enrich_property_details")
    batch = importlib.import_module("enrich_fl_live_batch")
    monkeypatch.setattr(batch.time, "sleep", lambda s: None)
    return epd, batch


def feat(parcel, alt=" ", uc="000", sqft=0, area=1000.0, legal="LOT 1", **extra):
    return {"attributes": {"PARCEL_ID": parcel, "ALT_KEY": alt, "DOR_UC": uc, "LND_SQFOOT": sqft,
                           "Shape__Area": area, "S_LEGAL": legal, **extra},
            "centroid": {"x": -81.0, "y": 28.0}}


def row(i="r1", county="Pinellas", parcel="", **kw):
    return {"id": i, "county": county, "parcel": parcel, "source": "auction", **kw}


# --- the mapped area ---------------------------------------------------------

def test_mapped_area_only_when_the_roll_has_no_size_and_the_parcel_is_the_lot(mods):
    epd, _ = mods
    a = lambda **kw: feat("1", **kw)["attributes"]
    assert epd.mapped_area_sqft(a(area=4046.8564224)) == 43560      # one acre
    assert epd.mapped_area_sqft(a(sqft=9000)) is None               # the roll's own size wins
    for uc in ("004", "005", "012", "017", "021", "039", None, ""):
        assert epd.mapped_area_sqft(a(uc=uc)) is None, uc           # a unit's feature is the whole complex
    assert epd.mapped_area_sqft(a(legal="HARBOR CONDO UNIT 4")) is None
    assert epd.mapped_area_sqft(a(legal="CONDOR ESTATES LOT 4")) is not None   # a whole word only
    assert epd.mapped_area_sqft(a(area=None)) is None
    assert epd.mapped_area_sqft(a(area=0)) is None


def test_a_mapped_size_fills_a_blank_and_says_where_it_came_from(mods):
    epd, batch = mods
    f = feat("1", area=4046.8564224)
    out = batch.update_for(row(), f, "PARCEL_ID", "1", "2026-12-08T00:00:00+00:00")
    assert out["lot_sqft"] == 43560 and out["acreage"] == 1.0
    assert out["field_provenance"]["lot_sqft"]["derived"] == epd.MAPPED_AREA_NOTE
    assert out["field_provenance"]["acreage"]["derived"] == epd.MAPPED_AREA_NOTE
    assert "derived" not in out["field_provenance"]["latitude"]
    for kw in ({"lot_sqft": 5000}, {"acreage": 2.5}):
        out = batch.update_for(row(**kw), f, "PARCEL_ID", "1", "s")
        assert "lot_sqft" not in out and "acreage" not in out
    out = batch.update_for(row(), feat("1", sqft=8712), "PARCEL_ID", "1", "s")
    assert out["lot_sqft"] == 8712 and out["acreage"] == 0.2
    assert "derived" not in out["field_provenance"]["lot_sqft"]


# --- identifiers -------------------------------------------------------------

def test_new_county_spellings(mods):
    epd, _ = mods
    f = epd.county_format_candidates
    assert f("Pinellas", "01-02-03-12345-000-0010") == ["03 02 01 12345 000 0010"]
    assert f("Taylor", "R12345-678") == ["12345-678"]
    assert f("Martin", "01-02-03-004-005-00230.7") == ["01-02-03-004-005-00230-7"]
    for county in ("Pasco", "Lee", "Duval"):
        assert f(county, "01-02-03-12345-000-0010") == [] and f(county, "R12345-678") == []
    assert epd.alt_key_candidate("Brevard", "2123456") == "2123456"
    assert epd.alt_key_candidate("Brevard", "21-23-45") is None


def test_appraiser_key_reads_only_the_two_published_links(mods):
    epd, _ = mods
    citrus = "http://www.citruspa.org/_Web/datalets/datalet.aspx?mode=profileall&UseSearch=no&pin=1234567&jur=19"
    hernando = "https://propsearch.hernandocountypa-florida.us/parcel/00123456"
    assert epd.appraiser_key("Citrus", citrus) == "1234567"
    assert epd.appraiser_key("Hernando", hernando) == "00123456"
    assert epd.appraiser_key("Pasco", citrus) is None
    assert epd.appraiser_key("Citrus", hernando) is None
    assert epd.appraiser_key("Citrus", "https://example.com/?u=" + citrus) is None
    assert epd.appraiser_key("Citrus", None) is None


def test_the_link_is_used_only_when_the_parcel_is_blank(mods):
    _, batch = mods
    url = "https://propsearch.hernandocountypa-florida.us/parcel/00123456"
    assert batch.questions(row(county="Hernando", url_appraiser=url)) == [("ALT_KEY", "00123456")]
    assert ("ALT_KEY", "00123456") not in batch.questions(
        row(county="Hernando", parcel="R12-345-67-0000-0010-0040", url_appraiser=url))
    assert batch.questions(row(county="Pasco", parcel="NO DIGITS")) == []


# --- which rows --------------------------------------------------------------

def test_needs_lookup(mods):
    _, batch = mods
    assert batch.needs_lookup({"fdor_enriched_at": None, "lot_sqft": 1})
    assert batch.needs_lookup({"fdor_enriched_at": "x", "dor_use_code": "00"})
    assert not batch.needs_lookup({"fdor_enriched_at": "x", "dor_use_code": "04"})
    assert not batch.needs_lookup({"fdor_enriched_at": "x", "dor_use_code": "00", "acreage": 1})


# --- matching ----------------------------------------------------------------

class Resp:
    def __init__(self, body):
        self.body = body

    def raise_for_status(self):
        pass

    def json(self):
        return self.body


def layer(monkeypatch, batch, features, errors=0, calls=None):
    """A fake layer answering `IN (...)` by exact equality."""
    state = {"errors": errors}

    def post(url, data=None, timeout=None):
        if calls is not None:
            calls.append(data["where"])
        if state["errors"]:
            state["errors"] -= 1
            return Resp({"error": {"code": 400}})
        field = "ALT_KEY" if " ALT_KEY IN" in data["where"] else "PARCEL_ID"
        return Resp({"features": [f for f in features if f"'{f['attributes'][field]}'" in data["where"]]})

    monkeypatch.setattr(batch.requests, "post", post)


def test_one_feature_matches_two_are_ambiguous(mods, monkeypatch):
    _, batch = mods
    layer(monkeypatch, batch, [feat("11111-111"), feat("22222-222"), feat("22222-222")])
    got = batch.lookup_county("Taylor", [row(i, "Taylor", p) for i, p in
                                         (("a", "R11111-111"), ("b", "R22222-222"), ("c", "R33333-333"))])
    assert {k: v[0] for k, v in got.items()} == {"a": "match", "b": "ambiguous", "c": "miss"}


def test_an_error_is_retried_and_never_becomes_a_miss(mods, monkeypatch):
    _, batch = mods
    rows = [row("a", county="Taylor", parcel="R11111-111")]
    layer(monkeypatch, batch, [feat("11111-111")], errors=batch.ATTEMPTS - 1)
    assert batch.lookup_county("Taylor", rows)["a"][0] == "match"
    layer(monkeypatch, batch, [feat("11111-111")], errors=99)
    assert batch.lookup_county("Taylor", rows)["a"][0] == "unread"


def test_a_truncated_answer_is_not_an_answer(mods, monkeypatch):
    _, batch = mods
    monkeypatch.setattr(batch.requests, "post",
                        lambda *a, **k: Resp({"features": [feat("1")], "exceededTransferLimit": True}))
    assert batch.ask(1, "PARCEL_ID", ["1"]) is None


def test_an_account_number_is_asked_as_the_alternate_key_only(mods, monkeypatch):
    epd, batch = mods
    calls = []
    layer(monkeypatch, batch, [feat("X 1", alt="2123456")], calls=calls)
    got = batch.lookup_county("Brevard", [row("a", county="Brevard", parcel="2123456")])
    assert got["a"][0] == "match" and got["a"][2:] == ("ALT_KEY", "2123456")
    assert len(calls) == 1 and "ALT_KEY IN" in calls[0]
    assert all(f"CO_NO={epd.COUNTY_CODES['Brevard']} " in c for c in calls)
    prov = batch.update_for(row("a"), *got["a"][1:], "s")["field_provenance"]["latitude"]
    assert prov["matched_field"] == "ALT_KEY" and prov["matched_parcel_id"] == "X 1"


def test_numbers_share_requests(mods, monkeypatch):
    _, batch = mods
    calls = []
    features = [feat(f"{n:05d}-000") for n in range(60)]
    layer(monkeypatch, batch, features, calls=calls)
    rows = [row(str(n), county="Taylor", parcel=f"R{n:05d}-000") for n in range(60)]
    got = batch.lookup_county("Taylor", rows)
    assert all(v[0] == "match" for v in got.values()) and len(calls) <= 10


# --- the run -----------------------------------------------------------------

def test_no_permission_means_no_request(mods, monkeypatch):
    epd, batch = mods
    monkeypatch.setattr(epd, "_permitted", lambda *a, **k: False)
    monkeypatch.setattr(batch.requests, "post", lambda *a, **k: pytest.fail("requested"))
    monkeypatch.setattr(batch.requests, "get", lambda *a, **k: pytest.fail("requested"))
    assert batch.main([]) == {}


def test_run_writes_matches_only_and_prints_no_values(mods, monkeypatch, capsys):
    epd, batch = mods
    monkeypatch.setattr(epd, "_permitted", lambda *a, **k: True)
    rows = [row("a", county="Taylor", parcel="R11111-111"), row("b", county="Taylor", parcel="R33333-333")]
    monkeypatch.setattr(batch, "fetch_live_rows", lambda today: rows)
    layer(monkeypatch, batch, [feat("11111-111", PHY_ADDR1="77 SAMPLE RD", PHY_CITY="PERRY")])
    written = {}
    monkeypatch.setattr(epd, "patch_property", lambda i, f: written.update({i: f}))
    total = batch.main([])
    assert set(written) == {"a"} and written["a"]["fdor_enriched_at"]
    assert total["match"] == 1 and total["miss"] == 1 and total["written"] == 1
    out = capsys.readouterr().out
    assert "11111" not in out and "33333" not in out and "SAMPLE" not in out


def test_dry_run_writes_nothing(mods, monkeypatch, tmp_path):
    epd, batch = mods
    monkeypatch.setattr(epd, "_permitted", lambda *a, **k: True)
    monkeypatch.setattr(epd, "patch_property", lambda *a: pytest.fail("wrote"))
    p = tmp_path / "rows.json"
    p.write_text(json.dumps([row("a", county="Taylor", parcel="R11111-111")]), encoding="utf-8")
    layer(monkeypatch, batch, [feat("11111-111")])
    assert batch.main(["--rows", str(p), "--dry-run"])["match"] == 1
    with pytest.raises(SystemExit):
        batch.main(["--rows", str(p)])


def test_the_workflow_runs_it_before_the_one_by_one_job():
    wf = (ROOT / ".github/workflows/harvest-and-sync.yml").read_text(encoding="utf-8")
    assert 0 < wf.index("scripts/enrich_fl_live_batch.py") < wf.index("python3 -u scripts/enrich_property_details.py")
