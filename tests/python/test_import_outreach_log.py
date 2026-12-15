"""scripts/import_outreach_log.py: the private county request log -> SQL on stdout (synthetic log only)."""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import import_outreach_log as m  # noqa: E402

LOG = """# County list requests

| Date | County | Office | Address used (where seen) | List online? | Asked | Came back | Status |
|---|---|---|---|---|---|---|---|
| 2026-12-10 | Alpha, FL | Clerk | a@example.com | No | List | - | Draft 1, NOT SENT |
| 2026-12-10 | Beta, FL | Clerk | b@example.com | No | List | - | Sent 2026-12-10 (draft 2), owner approved |
| 2026-12-10 | Gamma, TX | Tax office | c@example.com | No | List | 12-11: no list; sale set for 2027-01-07 | Sent 2026-12-10 (draft 3) |
| 2026-12-10 | Delta, FL | Clerk | - | Yes | - | - | Skipped: list is online |
| 2026-12-10 | Eps'ilon, FL | Clerk | - | Yes | - | - | Not drafted at first; request later sent 2026-12-10. 12-12 replies: list online |
"""


def records():
    return [m.to_record(r) for r in m.parse(LOG)]


def test_statuses_dates_and_reminder():
    r = {x["county"]: x for x in records()}
    assert r["Alpha"]["status"] == "draft" and r["Alpha"]["sent_on"] is None
    assert r["Beta"]["status"] == "sent" and r["Beta"]["next_reminder_on"] == "2026-12-20"
    assert r["Gamma"]["status"] == "replied" and r["Gamma"]["replied_on"] == "2026-12-11", "the reply date, never a date inside the reply"
    assert r["Delta"]["status"] == "skipped"
    assert r["Eps'ilon"]["status"] == "replied" and r["Eps'ilon"]["replied_on"] == "2026-12-12"
    assert r["Gamma"]["state"] == "TX"


def test_sql_is_quoted_and_idempotent():
    out = m.sql(records())
    assert out.count("on conflict (import_key) do nothing;") == 5
    assert "'Eps''ilon'" in out


def test_prints_to_stdout_and_writes_no_file(tmp_path):
    log = tmp_path / "log.md"
    log.write_text(LOG, encoding="utf-8")
    before = set(tmp_path.iterdir())
    r = subprocess.run([sys.executable, str(ROOT / "scripts" / "import_outreach_log.py"), str(log)], capture_output=True, text=True, cwd=tmp_path)
    assert r.returncode == 0 and r.stdout.count("insert into public.outreach_requests") == 5
    assert set(tmp_path.iterdir()) == before


def test_the_private_log_is_not_in_the_repository():
    assert not (ROOT / "out" / "ads" / "county-list-requests.md").exists() or "out/" in (ROOT / ".gitignore").read_text(encoding="utf-8")
