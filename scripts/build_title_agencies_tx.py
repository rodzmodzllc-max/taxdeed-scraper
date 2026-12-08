#!/usr/bin/env python3
"""Build public/title-agencies-tx.json: the title agencies licensed in Texas and
the counties each one is appointed in.

Source: the Texas Department of Insurance's own open data (data.texas.gov),
businesses only, never a person's licence:
  y9ze-ft94  appointments by county and underwriter (which county)
  uahw-xts9  names in use and the city on the licence
Nothing is rated or recommended. The order is mechanical, and the page says it:
a Texas address first, then the agencies that serve the fewest counties, then
the alphabet. The State publishes no office county (3yqc-fcdt's "county" is the
counties served), so none is claimed. ``--check`` validates the committed file
without a request.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.request
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "public" / "title-agencies-tx.json"
BASE = "https://data.texas.gov/resource/"
SOURCE_URL = "https://data.texas.gov/d/y9ze-ft94"
KEEP = {"LLC", "LP", "LLP", "LTD", "PC", "PLLC", "USA", "US", "TX", "DFW", "NA", "II", "III", "IV", "LC", "RGV"}
CURRENT_ALIASES = {"Doing Business As", "Title Agency Doing Business As", "Also Known As"}


def nice(name: str) -> str:
    """'FIRST LAND TITLE, LLC' -> 'First Land Title, LLC'. Spelling never changes."""
    def word(m):
        w = m.group(0)
        return w if w in KEEP or len(w) == 1 else w[0] + w[1:].lower()
    text = re.sub(r"[A-Z]+", word, " ".join(str(name or "").upper().split()))
    text = re.sub(r"(?<=['’])S\b", "s", text)
    text = re.sub(r"(?<=\d)(St|Nd|Rd|Th)\b", lambda m: m.group(0).lower(), text)
    return re.sub(r"(?<=[a-z\d]) (Of|The|And|For|In) (?=\S)", lambda m: m.group(0).lower(), text)


def key(county: str) -> str:
    return re.sub(r"[^a-z]", "", str(county or "").lower())


def county_names() -> dict:
    svg = (REPO / "public" / "tx-counties.svg").read_text(encoding="utf-8")
    return {key(n): n for n in re.findall(r'data-county="([^"]+)"', svg)}


def build(appointments, names, as_of) -> dict:
    counties = county_names()
    info = {}
    for r in names:
        a = info.setdefault(r["agy_lic_nbr"], {"city": "", "state": "", "dba": set()})
        a["city"] = a["city"] or nice(r.get("city_name"))
        a["state"] = a["state"] or str(r.get("st_cd") or "")
        if r.get("org_als_name") and not r.get("end_dte") and r.get("org_als_type_cd") in CURRENT_ALIASES:
            a["dba"].add(nice(r["org_als_name"]))
    listed, by_county = {}, {}
    for r in appointments:
        lic, name = r["agy_lic_nbr"], nice(r["title_agent_name"])
        a = info.get(lic, {"city": "", "state": "", "dba": set()})
        listed[lic] = [name, ", ".join(sorted(d for d in a["dba"] if d != name)), ", ".join(x for x in (a["city"], a["state"]) if x)]
        c = counties.get(key(r.get("county")))
        if c:
            by_county.setdefault(c, set()).add(lic)
    order = sorted(listed, key=lambda x: (listed[x][0], x))
    at = {lic: i for i, lic in enumerate(order)}
    serves = {}
    for ids in by_county.values():
        for x in ids:
            serves[x] = serves.get(x, 0) + 1
    out = {c: [at[x] for x in sorted(by_county[c], key=lambda x: (not listed[x][2].endswith(", TX"), serves[x], at[x]))] for c in sorted(by_county)}
    return {"as_of": as_of, "source": "Texas Department of Insurance", "source_url": SOURCE_URL,
            "agencies": [listed[x] for x in order], "counties": out}


def problems(doc) -> list:
    bad = []
    n = len(doc.get("agencies") or [])
    if n < 300:
        bad.append(f"only {n} agencies")
    known = set(county_names().values())
    if len(doc.get("counties") or {}) < 200 or not set(doc["counties"]) <= known:
        bad.append("counties missing or not named as the app names them")
    for c, v in (doc.get("counties") or {}).items():
        ids = v
        if not ids or len(set(ids)) != len(ids) or any(i < 0 or i >= n for i in ids):
            bad.append(f"{c}: broken list")
    if any(len(a) != 3 or not a[0] for a in doc.get("agencies") or []):
        bad.append("an agency without a name")
    return bad


def fetch(dataset: str) -> list:
    req = urllib.request.Request(f"{BASE}{dataset}.json?$limit=50000", headers={"User-Agent": "taxacq-open-data"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.load(r)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    if a.check:
        doc = json.loads(OUT.read_text(encoding="utf-8"))
    else:
        doc = build(fetch("y9ze-ft94"), fetch("uahw-xts9"), date.today().isoformat())
    bad = problems(doc)
    if bad:
        print("\n".join(bad))
        return 1
    if not a.check:
        OUT.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(doc['agencies'])} agencies, {len(doc['counties'])} counties, as of {doc['as_of']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
