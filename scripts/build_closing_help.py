#!/usr/bin/env python3
"""Build public/closing-help.json from data/closing_help_links.csv: for each
state, the official register or bar page where a buyer finds a title company,
a real-estate attorney and a land surveyor.

Official pages only (a state agency, licensing board or state bar). The steps
(``how_to_use``) are kept only for a page that was read (``page_read`` = yes);
a page that refused the read is linked without steps. No company is named here.
``--check`` compares the committed file without writing it.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / "data" / "closing_help_links.csv"
OUT = REPO / "public" / "closing-help.json"
ROLES = ("title", "attorney", "surveyor")


def build() -> dict:
    states, checked = {}, ""
    with SRC.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            where = f"{r['state']} {r['role']}"
            if r["role"] not in ROLES or not r["url"].startswith("https://") or not r["office"] or not r["checked_on"]:
                raise ValueError(f"{where}: incomplete row")
            if r["how_to_use"] and r["page_read"] != "yes":
                raise ValueError(f"{where}: steps for a page that was not read")
            checked = max(checked, r["checked_on"])
            e = {"office": r["office"], "url": r["url"]}
            if r["how_to_use"]:
                e["how"] = r["how_to_use"]
            states.setdefault(r["state"], {}).setdefault(r["role"], []).append(e)
    for st, roles in states.items():
        if set(roles) != set(ROLES):
            raise ValueError(f"{st}: a role is missing")
    return {"checked_on": checked, "states": states}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    text = json.dumps(build(), indent=1, ensure_ascii=False, sort_keys=True) + "\n"
    if a.check:
        ok = OUT.exists() and OUT.read_text(encoding="utf-8") == text
        print("current" if ok else "public/closing-help.json is out of date")
        return 0 if ok else 1
    OUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"{len(json.loads(text)['states'])} states")
    return 0


if __name__ == "__main__":
    sys.exit(main())
