"""Every code / style file the service worker precaches must revalidate.

Cloudflare Pages gives static assets a 4-hour max-age by default. A shell
file without `Cache-Control: no-cache` in public/_headers keeps serving the
previous deploy to returning visitors (2026-11-30: the Merged card modules
still showed the case number #321 had removed).
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_every_precached_js_and_css_revalidates():
    sw = (ROOT / "public" / "sw.js").read_text(encoding="utf-8")
    shell = re.findall(r'"(/[^"?]+\.(?:js|css))"', re.search(r"const SHELL\s*=\s*\[(.*?)\];", sw, re.S).group(1))
    hdr = (ROOT / "public" / "_headers").read_text(encoding="utf-8")
    no_cache = set(re.findall(r"^(/\S+)\n  Cache-Control: no-cache", hdr, re.M))
    missing = [f for f in shell if f not in no_cache]
    assert not missing, missing
