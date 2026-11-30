"""County official-records and court-records search links (2026-11-30).

Owner, 2026-11-30: on every property page, a "Check title & liens" box with
the county's OWN public search for land records (deeds, mortgages, liens,
judgments, lis pendens) and for court records (judgments, foreclosure cases),
for every county where TAXACQ has listings. Counties without an online search
are not blanks: they carry the office, its street address and phone, and how
records are searched there (in person / by mail).

data/county_records_offices.csv holds one row per county. Every URL was read
on the county office's own website (or a vendor portal that site links to) and
is the portal's entry page, never a deep link to a case, parcel or document
(Palm Beach and Volusia asked for entry pages only - data/office_replies.csv).

``load()`` reads the table, ``problems()`` lists rule breaks (a test pins it
empty), ``build()`` returns the public document scripts/build_county_records.py
writes to public/county-records.json.
"""
from __future__ import annotations

import csv
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
TABLE = REPO / "data" / "county_records_offices.csv"

COLUMNS = ("state", "county", "land_records_office", "land_records_url", "land_records_access",
           "court_records_office", "court_records_url", "court_records_access", "evidence_url",
           "verified_on", "notes", "office_address", "office_phone", "offline_note")
ACCESS = ("FREE", "LOGIN", "PAID", "IN_PERSON")
STATES = ("FL", "TX", "LA", "MI", "MO", "OK", "PA", "MN", "SC", "CO", "WI", "TN", "WY")

# A link to one case, parcel, instrument or document - never allowed: the box
# opens the search, the buyer searches. Query strings naming a record are the
# usual tell.
_DEEP = re.compile(r"[?&](?:case(?:no|number|id)?|caseNumber|instrument(?:no|number)?|parcel(?:id|no)?|pin|docid|doc_id|bookpage|book|page)=", re.I)
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def load(path: Path = TABLE) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    return [{c: (r.get(c) or "").strip() for c in COLUMNS} for r in rows]


def _url_problem(u: str) -> str | None:
    if not u:
        return None
    if not u.lower().startswith("https://") and not u.lower().startswith("http://"):
        return "not a web address"
    if _DEEP.search(u):
        return "links one record (deep link) - use the search's entry page"
    return None


def problems(rows: list[dict] | None = None) -> list[str]:
    rows = load() if rows is None else rows
    out, seen = [], set()
    for r in rows:
        key = (r["state"], r["county"])
        where = f"{r['state']}/{r['county']}"
        if r["state"] not in STATES:
            out.append(f"{where}: unknown state")
        if not r["county"]:
            out.append(f"{where}: no county")
        if key in seen:
            out.append(f"{where}: duplicate row")
        seen.add(key)
        for kind in ("land", "court"):
            url, acc = r[f"{kind}_records_url"], r[f"{kind}_records_access"]
            p = _url_problem(url)
            if p:
                out.append(f"{where}: {kind} records URL {p}")
            if url and acc not in ACCESS:
                out.append(f"{where}: {kind} records access {acc!r} not one of {ACCESS}")
            if acc == "IN_PERSON" and not (r["office_address"] or r["office_phone"]):
                out.append(f"{where}: {kind} records in person but no office address or phone")
        if (r["land_records_url"] or r["court_records_url"]) and not r["evidence_url"]:
            out.append(f"{where}: a link without the county page it was found on")
        p = _url_problem(r["evidence_url"])
        if p and p != "links one record (deep link) - use the search's entry page":
            out.append(f"{where}: evidence URL {p}")
        if (r["land_records_url"] or r["court_records_url"] or r["office_address"]) and not _DATE.match(r["verified_on"]):
            out.append(f"{where}: verified_on must be YYYY-MM-DD")
    return out


def _entry(r: dict, kind: str) -> dict | None:
    url, acc = r[f"{kind}_records_url"], r[f"{kind}_records_access"]
    if not url and acc != "IN_PERSON":
        return None
    return {"office": r[f"{kind}_records_office"], "url": url, "access": acc or "FREE"}


def build(rows: list[dict] | None = None) -> dict:
    """{state: {county: {land, court, office_address, office_phone, offline_note, evidence_url, verified_on}}}.
    Counties with neither link nor an office address are left out (nothing
    to show - the box then says the county's records search is not on file)."""
    rows = load() if rows is None else rows
    states: dict[str, dict] = {}
    for r in sorted(rows, key=lambda x: (x["state"], x["county"])):
        land, court = _entry(r, "land"), _entry(r, "court")
        if not land and not court and not r["office_address"]:
            continue
        rec = {"land": land, "court": court, "evidence_url": r["evidence_url"], "verified_on": r["verified_on"]}
        for k in ("office_address", "office_phone", "offline_note"):
            if r[k]:
                rec[k] = r[k]
        states.setdefault(r["state"], {})[r["county"]] = rec
    return {"version": 1, "states": states}
