"""A throwaway PostgreSQL for the live layers of the Learn migration tests (064 / 065 / 068).

Uses TDW_SCRATCH_PG (e.g. "psql -h localhost -p 55432 -U postgres") or a reachable local server when there is one.
Otherwise, where the server programs are installed (GitHub's ubuntu runners ship them, stopped), it makes its own cluster
in a temporary folder on a Unix socket, and removes it at exit. Nothing is downloaded and no port is opened."""
from __future__ import annotations

import atexit
import functools
import glob
import os
import shutil
import subprocess
import tempfile


def _answers(cmd: list[str]) -> bool:
    try:
        r = subprocess.run([*cmd, "-d", "postgres", "-Atc", "select 1"], capture_output=True, text=True, timeout=15)
    except Exception:
        return False
    return r.returncode == 0 and r.stdout.strip() == "1"


def _own_cluster() -> list[str] | None:
    bins = sorted(glob.glob("/usr/lib/postgresql/*/bin"))
    if not bins or not shutil.which("psql") or getattr(os, "geteuid", lambda: 0)() == 0:
        return None                                      # PostgreSQL refuses to run as root
    home = tempfile.mkdtemp(prefix="tdwpg")
    data, log = os.path.join(home, "data"), os.path.join(home, "log")
    ctl = os.path.join(bins[-1], "pg_ctl")

    def stop():
        subprocess.run([ctl, "-D", data, "-m", "immediate", "stop"], capture_output=True)
        shutil.rmtree(home, ignore_errors=True)
    atexit.register(stop)
    for cmd in ([os.path.join(bins[-1], "initdb"), "-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8"],
                [ctl, "-D", data, "-w", "-l", log, "-o", f"-k {home} -c listen_addresses=", "start"]):
        if subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90).returncode != 0:
            return None
    return ["psql", "-h", home, "-U", "postgres"]


@functools.lru_cache(maxsize=1)
def prefix() -> list[str] | None:
    override = os.environ.get("TDW_SCRATCH_PG")
    for cmd in ([override.split()] if override else []) + ([["psql"]] if shutil.which("psql") else []):
        if _answers(cmd):
            return cmd
    cmd = _own_cluster()
    return cmd if cmd and _answers(cmd) else None
