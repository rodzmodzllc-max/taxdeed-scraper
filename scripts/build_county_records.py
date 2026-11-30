#!/usr/bin/env python3
"""Build public/county-records.json from data/county_records_offices.csv
(harvesters/sources/county_records.py): each county's official land-records
and court-records search, or the office to visit when there is none online.
``--check`` fails when the JSON is stale or the table breaks a rule.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))
from harvesters.sources import county_records as CR  # noqa: E402

OUT = REPO / "public" / "county-records.json"


def render() -> str:
    bad = CR.problems()
    if bad:
        raise SystemExit("county records problems:\n" + "\n".join(bad))
    return json.dumps(CR.build(), indent=None, separators=(",", ":"), sort_keys=True, ensure_ascii=False) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    text = render()
    if a.check:
        current = OUT.read_text(encoding="utf-8") if OUT.exists() else ""
        if current != text:
            print("public/county-records.json is stale - run scripts/build_county_records.py")
            return 1
        print("public/county-records.json is current")
        return 0
    OUT.write_text(text, encoding="utf-8")
    doc = json.loads(text)
    n = sum(len(c) for c in doc["states"].values())
    print(f"wrote {OUT.relative_to(REPO)} ({len(doc['states'])} states, {n} counties)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
