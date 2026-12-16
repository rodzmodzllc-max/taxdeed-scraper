#!/usr/bin/env python3
"""Export the live Supabase tables to plain JSON/CSV files as a portable backup.

Why this exists (2026-09-02 audit): the harvest workflow already uploads each
run's RAW harvest as a 30-day artifact, so a failed sync never loses freshly
scraped data. But nothing anywhere backed up the DATABASE - and the database
is where all the irreplaceable material lives:

  * hand research that no scrape can regenerate (lien_level, lien_note,
    owner research, notes, favorites, bid list)
  * the enrichment this project spent real effort building (just value,
    parcel-centroid coordinates, year built, living area, lot size, legal
    description, sale history)
  * `status` / `gone_since` history, which is derived from the SEQUENCE of
    harvests over time and cannot be reconstructed from any single one

Re-running every harvester from scratch would restore none of that. A raw
harvest is a snapshot of what the counties publish TODAY; it is not a backup.

This is deliberately a plain-files export rather than anything clever:
newline-delimited JSON plus CSV, no vendor format, no restore tooling
required. Anything that can read JSON can read it - Postgres, SQLite, pandas,
a spreadsheet, or a future version of this app on a different backend. That
is the point of a backup: it has to be usable when the thing that produced it
is unavailable.

Exports are paginated, so table size is not a limit. Each run writes a
manifest with per-table row counts and a SHA-256 of every file, so a
truncated or corrupted export is detectable rather than silently trusted.

Scope (2026-12-16): everything the product could not rebuild - listings with
their history, parcel outlines, customers' accounts, watchlists, searches,
notes and alerts choices, the classes and who may read them. Customer data
leaves this machine only as OpenPGP-encrypted copies
(scripts/artifact_evidence.py); without ARTIFACT_PUBLIC_KEY nothing but
counts and hashes is kept. `NEVER_EXPORTED` names the tables that hold
credentials (push signing key and devices, unsubscribe tokens): they are re-made, not
restored. Accounts come from the Auth admin API (id, e-mail, name details,
dates); password hashes are not available there, so after a total loss people
set a new password. Pictures in Storage are not included: the aerial images
come from a public source and are fetched again.
"""
from __future__ import annotations

import csv
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rest_pages  # noqa: E402

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
OUT_DIR = Path(__file__).resolve().parent / "../out/backup"
PAGE_SIZE = int(os.environ.get("EXPORT_PAGE_SIZE", "1000"))

# table -> its single-column primary key (keyset paging), or None for the
# small tables whose key has two columns (read in offset pages).
TABLE_KEYS = {
    "properties": "id", "notes": "id", "county_calendar": None,
    "auction_events": "id", "auction_event_observations": "id", "inventory_status_observations": "id",
    "property_change_snapshots": "property_id", "property_change_events": "id", "property_value_estimates": None,
    "parcel_boundaries": "property_id", "parcel_boundary_sources": "source_id", "parcel_boundary_refresh_units": None,
    "county_source_registry": "id", "source_publication_reviews": "id", "source_health": "source",
    "profiles": "id", "bid_list": None, "favorites": None, "hidden": None,
    "research_lists": "id", "research_items": "id", "saved_searches": "id",
    "alert_preferences": "user_id", "user_alerts": "id", "guide_notify_requests": "id",
    "learn_courses": "id", "learn_content": "id", "learn_grants": None, "learn_access_requests": "id",
    "company_listings": "id", "outreach_requests": "id", "product_events": "id", "pricing_feedback": "id",
    "account_notifications": "id", "app_settings": "key", "states": "code",
}
NEVER_EXPORTED = {"push_keys", "push_devices", "alert_email_tokens"}
CSV_TABLES = {"properties", "profiles", "notes", "bid_list"}   # a spreadsheet copy of the ones a person opens
DEFAULT_TABLES = list(TABLE_KEYS)
TABLES = [t.strip() for t in os.environ.get("EXPORT_TABLES", ",".join(DEFAULT_TABLES)).split(",") if t.strip()]
TABLES = [t for t in TABLES if t not in NEVER_EXPORTED]

if not SUPABASE_URL or not SERVICE_KEY:
    print("SUPABASE_URL / SUPABASE_SERVICE_KEY environment variables are not set - check the workflow's secrets.", file=sys.stderr)
    sys.exit(1)

HEADERS = {
    "apikey": SERVICE_KEY,
    "Authorization": f"Bearer {SERVICE_KEY}",
    "Accept": "application/json",
}


def fetch_table(table: str, get=None) -> list[dict]:
    """Every row of a table. Tables with a one-column key are walked by that
    key (rest_pages: no deep offset, transient errors retried); the others
    are small and read in offset pages."""
    key = TABLE_KEYS.get(table)
    if key and get is None:
        return rest_pages.read_all(SUPABASE_URL, table, HEADERS, {"select": "*"}, page=PAGE_SIZE, key=key, patient=True)
    get = get or (lambda url, **kw: requests.get(url, **kw))
    rows: list[dict] = []
    offset = 0
    while True:
        params = {"select": "*", "limit": str(PAGE_SIZE), "offset": str(offset)}
        resp = get(f"{SUPABASE_URL}/rest/v1/{table}", headers=HEADERS, params=params, timeout=60)
        resp.raise_for_status()
        page = resp.json()
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            return rows
        offset += PAGE_SIZE


ACCOUNT_FIELDS = ("id", "email", "phone", "created_at", "confirmed_at", "last_sign_in_at", "user_metadata")


def fetch_accounts(get=None) -> list[dict]:
    """Sign-in accounts (the Auth admin API); never a password or a token."""
    get = get or (lambda url, **kw: requests.get(url, **kw))
    rows, page = [], 1
    while True:
        resp = get(f"{SUPABASE_URL}/auth/v1/admin/users", headers=HEADERS, params={"page": str(page), "per_page": "1000"}, timeout=60)
        resp.raise_for_status()
        users = resp.json().get("users") or []
        rows.extend({k: u.get(k) for k in ACCOUNT_FIELDS} for u in users)
        if len(users) < 1000:
            return rows
        page += 1


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def write_table(table: str, rows: list[dict]) -> dict:
    """Write one table as JSON (always) and CSV (CSV_TABLES, when it has rows)."""
    json_path = OUT_DIR / f"{table}.json"
    with open(json_path, "w", encoding="utf-8") as fh:
        json.dump(rows, fh, default=str, separators=(",", ":"))
    written = {"rows": len(rows), "json": json_path.name, "json_sha256": _sha256(json_path)}

    if rows and table in CSV_TABLES:
        # Union of keys, not just the first row's - a nullable column absent
        # from row 0 would otherwise be silently dropped from the CSV.
        fieldnames = sorted({k for r in rows for k in r.keys()})
        csv_path = OUT_DIR / f"{table}.csv"
        with open(csv_path, "w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=fieldnames, extrasaction="ignore")
            writer.writeheader()
            for r in rows:
                writer.writerow({k: ("" if r.get(k) is None else r.get(k)) for k in fieldnames})
        written["csv"] = csv_path.name
        written["csv_sha256"] = _sha256(csv_path)
    return written


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "supabase_project": SUPABASE_URL.split("//")[-1].split(".")[0],
        "tables": {},
    }
    failures = []

    for table in [*TABLES, "accounts"]:
        try:
            rows = fetch_accounts() if table == "accounts" else fetch_table(table)
            manifest["tables"][table] = write_table(table, rows)
            print(f"  {table}: {len(rows)} rows", flush=True)
        except (requests.RequestException, OSError, ValueError) as exc:
            # One missing/renamed table must not cost us the backup of every
            # other table - record it and carry on.
            status = getattr(getattr(exc, "response", None), "status_code", None) or getattr(exc, "code", "")
            print(f"  {table}: ERROR {type(exc).__name__} {status}", file=sys.stderr, flush=True)
            manifest["tables"][table] = {"error": f"{type(exc).__name__} {status}".strip()}
            failures.append(table)

    with open(OUT_DIR / "manifest.json", "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)

    exported = sum(t.get("rows", 0) for t in manifest["tables"].values())
    print(f"\nBacked up {exported} rows across {len(TABLES) + 1 - len(failures)}/{len(TABLES) + 1} tables -> {OUT_DIR}")

    # A backup that silently contains nothing is worse than a failed one,
    # because it looks like a backup. Fail loudly instead.
    if not exported:
        print("Backup produced ZERO rows across every table - failing rather than storing an empty backup.", file=sys.stderr)
        return 1
    if failures:
        # An incomplete copy is kept (it is still worth having), but the job goes red.
        print(f"These tables did not export: {', '.join(failures)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
