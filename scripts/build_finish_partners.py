#!/usr/bin/env python3
"""Build public/finish-partners.json from data/finish_partners.csv: companies
whose own websites say they help a buyer finish a tax-deed or county-land
purchase (lenders, quiet-title attorneys, title certification, title search,
title insurance), for "Who can help you finish" on the property page.

Owner, 2026-12-30: list them FREE for now so buyers have a way to complete a
purchase; no company is contacted and none pays. Every row cites a page on the
company's own site that was read (``evidence_url``). Only business contact
routes go out: website, phone, contact-form URL. E-mail addresses are never
published (some are a named person's). Nothing is ranked: firms whose page
mentions tax-deed work come first, then A to Z. ``--check`` compares the
committed file without writing it.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / "data" / "finish_partners.csv"
OUT = REPO / "public" / "finish-partners.json"

# research category -> (page role, step label)
CATEGORIES = {
    "hard_money_or_private_lender": ("money", "Buy"),
    "capital_partner": ("money", "Buy"),
    "rehab_lender": ("money", "Repairs"),
    "dscr_or_refinance_lender": ("money", "Refinance after the title is clear"),
    "land_bank_or_nonprofit_lender": ("money", "Land bank and nonprofit programs"),
    "quiet_title_attorney": ("attorney", "Quiet title"),
    "title_certification_service": ("title", "Title certification"),
    "title_search_or_abstract_company": ("title", "Title search"),
    "title_insurance_agency": ("title", "Title insurance"),
}
TAX_DEED = re.compile(r"tax[- ]?deeds?\b|tax[- ]sales?\b|lands available|tax certificates?", re.I)
# "no tax deed mention", "does not mention tax sales" - a note saying the page is silent
NEGATED = re.compile(r"\b(no|not|without|never)\b[^.;]{0,40}(tax[- ]?deed|tax[- ]sale|lands available|tax certificate)", re.I)
NOT_STATED = {"", "not stated", "n/a", "none"}


def counties(text: str) -> list[str] | str:
    t = text.strip()
    if re.sub(r"[^a-z ]", "", t.lower()).strip() in NOT_STATED or t.lower().startswith("not stated"):
        return "unstated"
    if t.lower().startswith("statewide"):
        return "all"
    out = []
    for part in t.split(";"):
        name = re.sub(r"\(.*?\)", "", part).strip().rstrip(".")
        name = re.sub(r"\s+county$", "", name, flags=re.I)
        if name and len(name) < 30 and not re.search(r"coast|area|region|central|north|south|bay\b", name, re.I):
            out.append(name)
    return out or "unstated"


def phone(text: str) -> str:
    first = re.split(r";|,| or ", text)[0].strip()
    return first if re.search(r"\d{3}\D{0,2}\d{3}\D?\d{4}", first) else ""


def build() -> dict:
    firms, checked = [], ""
    with SRC.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            where = f"{r['category']} {r['name']}"
            if r["state"] != "FL" or r["category"] not in CATEGORIES or not r["name"]:
                raise ValueError(f"{where}: bad state, category or name")
            if not r["evidence_url"].startswith(("https://", "http://")) or not r["checked_on"]:
                raise ValueError(f"{where}: no evidence page or date")
            site = r["website"] if r["website"].startswith(("https://", "http://")) else ""
            form = r["contact_email_or_form"] if r["contact_email_or_form"].startswith("https://") else ""
            ph = phone(r["phone"])
            if not (site or form or ph):
                raise ValueError(f"{where}: no business contact route")
            role, step = CATEGORIES[r["category"]]
            lic = r["license_number"].strip()
            e = {"n": r["name"], "role": role, "step": step, "where": counties(r["counties_served"]),
                 "what": r["what_they_do"].strip(), "src": r["evidence_url"]}
            if site:
                e["web"] = site
            if form and form != site:
                e["form"] = form
            if ph:
                e["tel"] = ph
            if lic.lower() not in NOT_STATED:
                e["lic"] = lic
            if TAX_DEED.search(r["what_they_do"]) or (TAX_DEED.search(r["notes"]) and not NEGATED.search(r["notes"])):
                e["deed"] = 1
            firms.append(e)
            checked = max(checked, r["checked_on"])
    firms.sort(key=lambda e: (e["role"], e["step"], -e.get("deed", 0), e["n"].lower()))
    return {"checked_on": checked, "states": {"FL": firms}}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    text = json.dumps(build(), indent=1, ensure_ascii=False, sort_keys=True) + "\n"
    if a.check:
        ok = OUT.exists() and OUT.read_text(encoding="utf-8") == text
        print("current" if ok else "public/finish-partners.json is out of date")
        return 0 if ok else 1
    OUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"{len(json.loads(text)['states']['FL'])} Florida firms")
    return 0


if __name__ == "__main__":
    sys.exit(main())
