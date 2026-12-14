"""Learn by state reads "is this sold here" from the same record as the Buyer's Guide.

data/state_ledgers.csv `eligibility` is the one record of whether a state offers a
ledger (OFFERED / NOT_OFFERED / COUNTY_DEPENDENT / NOT_VERIFIED / SOURCE_RESTRICTED;
OFFERED and NOT_OFFERED need evidence - see docs/ledger-eligibility.md).
scripts/build_buyers_guide.py copies it into public/buyers-guide.json as each
ledger's "offered"; this script copies it into public/learn-states.json as each
ledger's "eligibility", so Learn (public/learn.js) never keeps a second, hand-written
answer that can disagree with the Guide or the app.

    python scripts/build_learn_eligibility.py          # rewrite public/ + root copies
    python scripts/build_learn_eligibility.py --check  # exit 1 when a copy is stale
"""
from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
LEDGERS_CSV = REPO / "data" / "state_ledgers.csv"
TARGETS = [REPO / "public" / "learn-states.json", REPO / "learn-states.json"]
ELIGIBILITIES = {"OFFERED", "NOT_OFFERED", "COUNTY_DEPENDENT", "NOT_VERIFIED", "SOURCE_RESTRICTED"}


def eligibility_table() -> dict[tuple[str, str], str]:
    out = {}
    with LEDGERS_CSV.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            e = (r.get("eligibility") or "").strip() or "NOT_VERIFIED"
            if e not in ELIGIBILITIES:
                raise SystemExit(f"{r['state']} {r['ledger']}: unknown eligibility {e!r}")
            out[(r["state"].strip(), r["ledger"].strip())] = e
    return out


def build(text: str, table: dict[tuple[str, str], str]) -> str:
    data = json.loads(text)
    for code, st in data["states"].items():
        for ledger, x in st["ledgers"].items():
            x.pop("offered", None)
            # A ledger the record does not name is not verified - never "offered", never "not sold".
            x["eligibility"] = table.get((code, ledger), "NOT_VERIFIED")
    return json.dumps(data, indent=1, ensure_ascii=False)


def main(argv: list[str]) -> int:
    check = "--check" in argv
    table = eligibility_table()
    src = TARGETS[0].read_text(encoding="utf-8")
    want = build(src, table)
    stale = [p for p in TARGETS if not p.exists() or p.read_text(encoding="utf-8") != want]
    if check:
        for p in stale:
            print(f"stale: {p.relative_to(REPO)} - run python scripts/build_learn_eligibility.py")
        return 1 if stale else 0
    for p in stale:
        p.write_text(want, encoding="utf-8", newline="\n")
        print(f"wrote {p.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
