#!/usr/bin/env python3
"""Texas close-out and reactivation (2026-10-26).

The Texas sync (scripts/sync-texas-to-supabase.py) is upsert-only and never
sends `status`, so a row LGBS or a Texas RealAuction county stopped listing
stayed 'active' forever (165 such rows were closed by hand on 2026-10-26),
and a row closed earlier stayed closed when the source listed it again.
This step runs after the sync and the last_seen_at stamp. Since 2026-10-26 it
also serves the Texas COUNTY-published lists (scripts/harvest_tx_county_sales.py,
synced by scripts/sync_state_inventory.py): each list is its own source id,
read from its own harvest / status files (--harvest / --status may repeat), and
closes only its own rows, the same way:

  close       a stored ACTIVE row of tx_lgbs / tx_realauction whose
              (source, county) read this run was COMPLETE or EMPTY
              (harvesters/ledgers/health.py, via the harvester's
              out/harvest_texas_status.json `counties` entries) and whose
              (ledger, county, account) the read no longer lists ->
              status 'closed', delisted_at = now. Never on an INCOMPLETE /
              FAILED / SOURCE_UNAVAILABLE / missing read; never a row of a
              ledger the reading source does not feed; never 'sold' or any
              other result - absence only means the list dropped it. The
              decision is scripts/sync_state_inventory.py's plan_close(),
              the same rule every other state's close-out uses.
  supersede   a stored ACTIVE row of a COUNTY-published list whose account,
              separators ignored (sync_state_inventory.account_key), is held
              in the same ledger and county by an ACTIVE vendor row (LGBS,
              PBFCM, MVBA, GovEase, RealAuction) -> status 'closed',
              delisted_at = now. The owner's rule (2026-10-27): the vendor row
              wins; the county list sync no longer writes such an account
              (audit 2026-10-28 B20: 45 Bexar accounts were listed twice in
              Available). Not a result and not an absence: the county list may
              still list it. Never reactivated while the vendor row is active.
  past sale   a stored ACTIVE auction row of a source this run read
              (any status but FAILED / SOURCE_UNAVAILABLE for its county,
              or a county the source no longer names at all) whose sale date
              is more than PAST_SALE_GRACE_DAYS behind and which this run's
              harvest does not list -> status 'closed', delisted_at = now
              (2026-11-06). The sale day has happened; the source dropped the
              row from its upcoming list (MVBA, PBFCM, Harris and LGBS drop a
              county's sale after it is held, and a vendor whose index stops
              naming the county is never read for it again, so the read-based
              rule above never fired: 435 such rows were still 'active' on
              2026-11-06). Never 'sold' or any result. A row the source lists
              again - e.g. with a new sale date - is reopened below.
  past sale,  the same, for a row this run's harvest STILL lists while the
  listed      list itself dates it to a sale more than PAST_SALE_GRACE_DAYS
              behind (2026-12-07: Jefferson's page still links the notice of
              its December 1 sale, PBFCM still posted Brazoria's). Only the
              DATED_LIST_SOURCE_IDS, whose date is one sale day printed on the
              list (an online auction's date is its opening day and bidding
              can run past it), only on the date this run read - never the
              stored one - and only when every listing of the account in the
              run is past. Such a row is not reactivated either.
  reactivate  a stored row this run's harvest lists again under the row's
              OWN source (TX-01: a county list never reopens a vendor's
              closed row) whose status is
              'closed' (or the older 'dropped' / 'notfound') -> status
              'active', delisted_at cleared. A row with a recorded result
              ('sold') is never reopened by a listing.

Guards: every source needs a recorded `store` permission
(data/source_permissions.csv); a source whose plan would close more than
MAX_CLOSE_SHARE of its active rows in one run is refused (a read that lost
half a feed is not trusted, whatever its status says) unless
--allow-large-close. Counts only are printed (public logs).

    python3 scripts/texas_closeout.py                 # live (SUPABASE_URL + SUPABASE_SERVICE_KEY)
    python3 scripts/texas_closeout.py --dry-run       # plan only, prints counts, writes nothing
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(HERE))
from harvesters.ledgers import health as LH  # noqa: E402
import field_provenance as FP  # noqa: E402
import rest_pages as RP  # noqa: E402
import sync_state_inventory as SI  # noqa: E402

STATE = "TX"
# The vendor feeds: LGBS, Texas RealAuction, and the vendors the owner unblocked on 2026-10-26
# (harvesters/texas_vendors.py writes the same per-(source, county) entries; a county whose
# index page was not read is never COMPLETE).
VENDOR_SOURCE_IDS = frozenset({"tx_lgbs", "tx_realauction", "tx_pbfcm", "tx_mvba", "tx_govease"})
# The county-published lists (scripts/harvest_tx_county_sales.py SOURCE_IDS -
# a test pins the two equal; not imported, so this step needs no `requests`).
COUNTY_LIST_SOURCE_IDS = frozenset({"tx_hctax", "tx_bexar_resale", "tx_jefferson_sheriff_sale", "tx_montgomery_tax_trust",
                                    "tx_orange_trust_property", "tx_trinity_cad_resale", "tx_randall_trustee_property",
                                    "tx_hood_cad_struck_off"})
SOURCE_IDS = VENDOR_SOURCE_IDS | COUNTY_LIST_SOURCE_IDS
# The dataset the vendor permission records name (scripts/stamp_seen.py
# STORE_SOURCES); the county-list records name every dataset ('*').
DATASET = "tax_sale_listing"
# Lists that print one sale day for the whole document (module docstring).
DATED_LIST_SOURCE_IDS = frozenset({"tx_pbfcm", "tx_hctax", "tx_jefferson_sheriff_sale"})
REACTIVATABLE = frozenset({"closed", "dropped", "notfound"})
MAX_CLOSE_SHARE = 0.5
# Days after the sale date before an unlisted auction row is closed (a
# late-posted list may still name it the day after the sale).
PAST_SALE_GRACE_DAYS = 1
NO_READ = frozenset({"FAILED", "SOURCE_UNAVAILABLE"})
CHUNK = 100
USER_AGENT = "taxdeed-scraper texas-closeout (+https://github.com/rodzmodzllc-max/taxdeed-scraper)"
PERMISSION_DENIED_EXIT = 3


def harvest_identities(harvest: list[dict]) -> set[tuple]:
    """(state, ledger source, county, account) of every Texas row this run's
    harvest lists - the account is what the sync stores as case_no. A row the
    sync later refused is still LISTED by the source: it is never closed."""
    out = set()
    for p in harvest:
        if not isinstance(p, dict) or p.get("harvester_source") not in SOURCE_IDS:
            continue
        source, county, account = p.get("source"), p.get("county"), p.get("account_number")
        if source and county and account:
            out.add((STATE, source, county, account))
    return out


def listing_sources(harvest: list[dict]) -> set[tuple]:
    """harvest_identities() with the listing source id appended:
    (state, ledger source, county, account, harvester_source)."""
    out = set()
    for p in harvest:
        if not isinstance(p, dict) or p.get("harvester_source") not in SOURCE_IDS:
            continue
        source, county, account = p.get("source"), p.get("county"), p.get("account_number")
        if source and county and account:
            out.add((STATE, source, county, account, p["harvester_source"]))
    return out


def finished_listings(harvest: list[dict], cutoff: str) -> set[tuple]:
    """harvest_identities() of the auction rows this run still lists although
    every listing of the account is a DATED_LIST_SOURCE_IDS row whose own date
    is before `cutoff` (YYYY-MM-DD). An undated or later listing keeps it."""
    out, keep = set(), set()
    for p in harvest:
        if not isinstance(p, dict) or p.get("source") != "auction":
            continue
        ident = (STATE, "auction", p.get("county"), p.get("account_number"))
        day = str(p.get("auction_date") or "")[:10]
        over = (p.get("harvester_source") in DATED_LIST_SOURCE_IDS
                and re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) is not None and day < cutoff)
        (out if over else keep).add(ident)
    return out - keep


def plan(harvest: list[dict], stored: list[dict], units: dict, permitted: set[str],
         *, max_share: float | None = MAX_CLOSE_SHARE, now: datetime | None = None) -> dict:
    """The whole decision, as data. Pure."""
    listed = harvest_identities(harvest)
    as_rows = [{"state": s, "source": src, "county": c, "case_no": a} for s, src, c, a in listed]
    sids = set(SOURCE_IDS) & set(permitted)
    active = [r for r in stored if r.get("status") == "active" and r.get("harvester_source") in sids]
    closes = SI.plan_close(STATE, as_rows, active, units, sids,
                           today=(now or datetime.now(timezone.utc)).date().isoformat())
    by_id = {r["id"]: r for r in active}

    refused: dict[str, int] = {}
    if max_share is not None:
        # A row whose sale day has passed leaving the waiting list is the
        # expected case (the whole list goes after each sale day); only the
        # rest count toward the "lost half the feed" guard.
        today = (now or datetime.now(timezone.utc)).date().isoformat()
        per_source = Counter(by_id[c["id"]].get("harvester_source") for c in closes
                             if not (by_id[c["id"]].get("sale_date") and str(by_id[c["id"]]["sale_date"])[:10] < today))
        totals = Counter(r.get("harvester_source") for r in active)
        for sid, n in per_source.items():
            if totals[sid] and n / totals[sid] > max_share:
                refused[sid] = n
        closes = [c for c in closes if by_id[c["id"]].get("harvester_source") not in refused]

    # The vendor row wins (see the module docstring): a county-list row whose
    # account an active vendor row holds in the same ledger and county.
    vendor_accounts = {(r.get("source"), r.get("county"), SI.account_key(r.get("case_no")))
                       for r in stored if r.get("status") == "active" and r.get("harvester_source") in VENDOR_SOURCE_IDS
                       and SI.account_key(r.get("case_no"))}

    def held_by_vendor(r: dict) -> bool:
        return (r.get("harvester_source") in COUNTY_LIST_SOURCE_IDS
                and (r.get("source"), r.get("county"), SI.account_key(r.get("case_no"))) in vendor_accounts)

    closing_ids = {c["id"] for c in closes}
    supersede = sorted(r["id"] for r in active if r["id"] not in closing_ids and held_by_vendor(r))

    # Past-sale rows the source no longer lists (module docstring). Only
    # sources this run read at all: the vendor run and the county-list run
    # store rows of each other's sources, and neither may close those.
    attempted = {k[0] for k in units if isinstance(k, tuple)}
    today_d = (now or datetime.now(timezone.utc)).date()
    cutoff = (today_d - timedelta(days=PAST_SALE_GRACE_DAYS)).isoformat()
    finished = finished_listings(harvest, cutoff)
    taken = closing_ids | set(supersede)
    past_sale = sorted(
        r["id"] for r in active
        if r["id"] not in taken
        and r.get("source") == "auction"
        and r.get("sale_date") and str(r["sale_date"])[:10] < cutoff
        and r.get("harvester_source") in attempted
        and ((STATE, r.get("source"), r.get("county"), r.get("case_no")) not in listed
             or (r.get("harvester_source") in DATED_LIST_SOURCE_IDS
                 and (STATE, r.get("source"), r.get("county"), r.get("case_no")) in finished))
        and LH.unit_status(units, r.get("harvester_source"), r.get("county")) not in NO_READ)

    # Only the source that lists the row again reopens it (TX-01, 2026-11-08):
    # a county list naming an account a vendor dropped never reopens the
    # vendor's closed row (the next vendor pass closed it again, every run).
    listed_by = listing_sources(harvest)
    reactivate = [r["id"] for r in stored
                  if str(r.get("status") or "").lower() in REACTIVATABLE
                  and r.get("harvester_source") in sids
                  and (STATE, r.get("source"), r.get("county"), r.get("case_no"), r.get("harvester_source")) in listed_by
                  and (STATE, r.get("source"), r.get("county"), r.get("case_no")) not in finished
                  and not held_by_vendor(r)]

    # What was kept and why (counts only).
    kept = Counter()
    closing = {c["id"] for c in closes} | set(supersede) | set(past_sale)
    for r in active:
        if r["id"] in closing:
            continue
        if (STATE, r.get("source"), r.get("county"), r.get("case_no")) in listed:
            kept["listed"] += 1
            continue
        status = LH.unit_status(units, r.get("harvester_source"), r.get("county"))
        kept["absent, refused (large close)" if r.get("harvester_source") in refused
             else f"absent, read {status or 'NOT_RUN'}"] += 1
    return {"close": closes, "supersede": supersede, "past_sale": past_sale,
            "past_sale_by_unit": dict(sorted(Counter(f"{by_id[i].get('harvester_source')}:{by_id[i].get('source')}"
                                                      for i in past_sale).items())),
            "reactivate": sorted(reactivate), "refused_sources": refused,
            "kept": dict(sorted(kept.items())),
            "close_by_unit": dict(sorted(Counter(f"{by_id[c['id']].get('harvester_source')}:{by_id[c['id']].get('source')}"
                                                  for c in closes).items())),
            "supersede_by_unit": dict(sorted(Counter(f"{by_id[i].get('harvester_source')}:{by_id[i].get('source')}"
                                                      for i in supersede).items()))}


def _status_entries(path: Path) -> list[dict]:
    """The entries of one status file: the Texas harvester's
    {"counties": [...]} or the laft_status list the county-list harvester
    writes. A missing / unreadable file is no read at all."""
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        return []
    entries = data.get("counties") if isinstance(data, dict) else data
    return [e for e in entries or [] if isinstance(e, dict)]


def units_from(*paths: Path) -> dict:
    """{(source_id, county): reader status} from the harvesters' status
    files. Only entries naming one of SOURCE_IDS: a bare-county entry would
    stand in for every source of that county (health.ledger_units' fallback)."""
    entries = [e for p in paths for e in _status_entries(Path(p))]
    return LH.ledger_units([e for e in entries if e.get("source_id") in SOURCE_IDS])


def store_permitted() -> set[str]:
    import permission_gate as PG  # noqa: PLC0415
    return {s for s in SOURCE_IDS if PG.allowed(s, ("store",), state=STATE, dataset=DATASET, label="texas_closeout")}


def _headers(key: str) -> dict:
    return {"apikey": key, "Authorization": f"Bearer {key}", "User-Agent": USER_AGENT}


def stored_rows(base: str, key: str) -> list[dict]:
    return RP.read_all(base, "properties", _headers(key),
                       {"select": "id,state,source,county,case_no,status,harvester_source,ledger_type,sale_date",
                        "state": f"eq.{STATE}", "harvester_source": f"in.({','.join(sorted(SOURCE_IDS))})"})


def patch_ids(base: str, key: str, ids: list, body: dict, *, send=None) -> int:
    """PATCH `body` onto these ids, CHUNK at a time, filtered by state too."""
    send = send or _send
    done = 0
    for i in range(0, len(ids), CHUNK):
        part = ids[i:i + CHUNK]
        send(f"{base.rstrip('/')}/rest/v1/properties?state=eq.{STATE}&id=in.({','.join(str(x) for x in part)})", body, key)
        done += len(part)
    return done


def _send(url: str, body: dict, key: str) -> None:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="PATCH",
                                 headers={**_headers(key), "Content-Type": "application/json", "Prefer": "return=minimal"})
    with urllib.request.urlopen(req, timeout=60):
        pass


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--harvest", action="append", default=None,
                    help="a harvest file (repeatable; default out/harvest_texas.json)")
    ap.add_argument("--status", action="append", default=None,
                    help="a status file (repeatable; default out/harvest_texas_status.json)")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--allow-large-close", action="store_true",
                    help=f"close even when a source would lose more than {MAX_CLOSE_SHARE:.0%} of its active rows")
    args = ap.parse_args(argv)

    harvest: list[dict] = []
    for name in args.harvest or [str(REPO / "out" / "harvest_texas.json")]:
        harvest_path = Path(name)
        if harvest_path.exists():
            data = json.loads(harvest_path.read_text(encoding="utf-8"))
            harvest.extend(data if isinstance(data, list) else [])
    units = units_from(*[Path(p) for p in (args.status or [str(REPO / "out" / "harvest_texas_status.json")])])
    reads = Counter(f"{k[0]}:{st}" for k, st in units.items() if isinstance(k, tuple))
    print(f"TX close-out: {len(harvest_identities(harvest))} listed identities; county reads {dict(sorted(reads.items()))}")
    if not units:
        print("TX close-out: no per-county read status - nothing is closed (rows listed again are still reactivated)")

    permitted = store_permitted()
    if not permitted:
        print("::error title=texas_closeout::no Texas source has a recorded store permission - nothing written")
        return PERMISSION_DENIED_EXIT

    base, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    if not base or not key:
        print("SUPABASE_URL / SUPABASE_SERVICE_KEY not set", file=sys.stderr)
        return 1
    stored = stored_rows(base, key)
    p = plan(harvest, stored, units, permitted, max_share=None if args.allow_large_close else MAX_CLOSE_SHARE)
    print(f"TX close-out plan: close {len(p['close'])} {p['close_by_unit']}, "
          f"superseded by a vendor row {len(p['supersede'])} {p['supersede_by_unit']}, "
          f"past sale, unlisted or on a finished list {len(p['past_sale'])} {p['past_sale_by_unit']}, reactivate {len(p['reactivate'])}, "
          f"kept active {p['kept']}")
    for sid, n in p["refused_sources"].items():
        print(f"::warning title=texas_closeout::{sid}: {n} closes refused - more than {MAX_CLOSE_SHARE:.0%} of its active "
              "rows in one run; nothing of this source was closed (rerun with --allow-large-close after checking the read)")
    if args.dry_run:
        print("TX close-out: dry run - nothing written")
        return 0
    now = FP.now_iso()
    closed = patch_ids(base, key, [c["id"] for c in p["close"]] + p["supersede"] + p["past_sale"], {"status": "closed", "delisted_at": now})
    reopened = patch_ids(base, key, p["reactivate"], {"status": "active", "delisted_at": None})
    print(f"TX close-out: closed {closed}, reactivated {reopened}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
