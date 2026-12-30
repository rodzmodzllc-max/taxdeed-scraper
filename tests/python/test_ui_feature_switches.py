"""Built features behind Admin > Features switches (2026-12-29, migration 078).

Pins: the feature list the admin page reads (public/ui-features.json) and the
keys app.js knows (UI_FEATURE_KEYS) are the same set; every switched feature
is read through featureOn() so an unset switch means off; the migration's
admin RPC checks is_admin() and refuses anon; the mirror ships the json.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
APP = (REPO / "public/app.js").read_text(encoding="utf-8")
DEFS = json.loads((REPO / "public/ui-features.json").read_text(encoding="utf-8"))
MIG = (REPO / "scripts/migrations/078_ui_feature_switches.sql").read_text(encoding="utf-8")
SYNC = (REPO / ".github/workflows/sync-public-to-root.yml").read_text(encoding="utf-8")


def _app_keys() -> list[str]:
    m = re.search(r"const UI_FEATURE_KEYS = Object\.freeze\(\[(.*?)\]\);", APP, re.S)
    assert m, "UI_FEATURE_KEYS not found"
    return re.findall(r'"([a-z0-9_]+)"', m.group(1))


def test_keys_match_admin_list():
    keys = _app_keys()
    assert len(keys) == len(set(keys))
    assert sorted(keys) == sorted(f["key"] for f in DEFS["features"])
    for f in DEFS["features"]:
        assert f["name"] and f["what"] and f["where"] and f["area"]


def test_every_key_is_read_through_feature_on():
    for k in _app_keys():
        assert f'featureOn("{k}")' in APP, k


def test_unset_switch_is_off():
    assert 'return m === "on" || m === "test" ? m : "off"' in APP


def test_migration_admin_only_writes():
    assert "is_admin()" in MIG
    assert re.search(r"revoke\s+all\s+on\s+function\s+public\.admin_set_ui_feature", MIG, re.I)
    assert "off" in MIG and "test" in MIG and "on" in MIG


def test_mirror_ships_feature_list():
    assert "ui-features.json" in SYNC
