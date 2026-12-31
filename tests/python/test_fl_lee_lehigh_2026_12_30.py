"""Lee County Lehigh Acres listing ids (2026-12-30): the listing drops the area
letter the DOR id carries; all nine spellings are asked at once and the match
counts only when exactly one exists. Identifiers below are synthetic."""
from __future__ import annotations

import importlib
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))


@pytest.fixture
def E(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "x")
    mod = importlib.import_module("enrich_property_details")
    monkeypatch.setattr(mod, "_require_lookup_permission", lambda *a, **k: None)
    return mod


def test_nine_spellings_only_for_lee_lehigh_shape(E):
    c = E.lee_lehigh_candidates("Lee", "16-44-27-05-00018.0030")
    assert c == [f"164427L{d}050180030" for d in range(1, 10)]
    assert E.lee_lehigh_candidates("Leon", "16-44-27-05-00018.0030") == []
    assert E.lee_lehigh_candidates("Lee", "16-44-27-05-00018.003") == []
    assert E.lee_lehigh_candidates("Lee", None) == []


@pytest.mark.parametrize("found,expect", [(["164427L4050180030"], "164427L4050180030"),
                                          ([], None),
                                          (["164427L4050180030", "164427L5050180030"], "AMBIG")])
def test_a_match_counts_only_when_exactly_one_spelling_exists(E, monkeypatch, found, expect):
    asked = []

    def fake(where):
        asked.append(where)
        if "IN (" in where:
            return [{"attributes": {"PARCEL_ID": f}, "centroid": {"x": -81.6, "y": 26.6}} for f in found]
        return []
    monkeypatch.setattr(E, "_query_layer", fake)
    attrs, _, how = E.lookup_fdor("Lee", "16-44-27-05-00018.0030")
    if expect == "AMBIG":
        assert attrs is None and how == E.AMBIGUOUS_MATCH
    elif expect is None:
        assert attrs is None
    else:
        assert how == expect and attrs["PARCEL_ID"] == expect
    assert any("PARCEL_ID IN (" in w and "164427L9050180030" in w for w in asked)
