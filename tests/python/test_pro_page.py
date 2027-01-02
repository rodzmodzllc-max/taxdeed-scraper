"""/pro/ (2027-01-02, owner): the TAXACQ Pro sales page built by scripts/build_public_guides.py.

Pins: every price is on the page; paid plans are not open (no checkout or payment link, only the founding-list mailto);
the live counts and results are read in the browser and start hidden (no number typed into the stat cells); the page
is well-formed, indexable, in the sitemap and linked from the Learn hub and the site footer; states come from the data.
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PAGE = REPO / "pro" / "index.html"


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8")


def main_text() -> str:
    t = read(PAGE)
    return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t[t.index("<main"):t.index("</main>")])))


def test_prices_and_sections_in_order():
    words = main_text()
    order = ["The county opened it at $2,428. It sold for $3,800.", "Real results from recent county sales",
             "Courses hide their price behind a sales call.", "How it works", "The course: 7 steps", "Pricing",
             "How this compares", "Planned guarantee: Bid-Ready in 30 days", "Built by Marc, founder of TAXACQ",
             "Questions", "Educational only. Not legal, tax or investment advice. Past results are not a promise."]
    pos = [words.index(s) for s in order]
    assert pos == sorted(pos)
    for price in ("$0", "$97", "$997 a year", "$2,497", "$97-$497 a month", "About $2,000", "$3,000-$10,000"):
        assert price in words, price
    assert words.count("Opening soon. Paid plans are not open yet.") == 2


def test_no_checkout_and_no_payment_links():
    page = read(PAGE)
    hrefs = re.findall(r'href="([^"]+)"', page)
    assert not [h for h in hrefs if re.search(r"stripe|checkout|paypal|gumroad|buy\.|/pay", h, re.I)]
    assert "mailto:info@taxacq.com?subject=Founding%20member%20-%20TAXACQ%20Pro" in hrefs
    assert "mailto:info@taxacq.com?subject=Founding%20member%20-%20County%20Closer" in hrefs
    assert '<a class="g-start p-cta" href="/?ref=pro">Show me upcoming sales</a>' in page
    assert 'href="/education-disclaimer"' in page


def test_live_numbers_are_not_typed_into_the_page():
    page = read(PAGE)
    assert re.search(r'<ul class="p-stats" id="proStats"[^>]*hidden>', page)
    assert re.search(r'<section class="p-results" id="proResults"[^>]*hidden>', page)
    assert re.findall(r'<b data-stat="[a-z_]+"></b>', page) and not re.search(r'<b data-stat="[a-z_]+">[^<]', page)
    assert '<ul class="p-result-list" id="proResultList"></ul>' in page
    scripts = re.findall(r"<script[^>]*src=\"([^\"]+)\"", page)
    assert "/config.js" in scripts and "/pro/pro.js" in scripts and "<script>" not in page


def test_states_come_from_the_guide_data():
    states = json.loads(read(REPO / "public" / "buyers-guide.json"))["states"]
    words = main_text()
    for s in states.values():
        assert s["name"] in words, s["name"]


def test_linked_indexed_and_in_the_sitemap():
    page = read(PAGE)
    assert '<link rel="canonical" href="https://taxacq.com/pro/">' in page and "noindex" not in page
    assert page.count("<h1") == 1
    assert "<loc>https://taxacq.com/pro/</loc>" in read(REPO / "sitemap.xml")
    assert 'href="/pro/"' in read(REPO / "learn" / "index.html")
    assert '<li><a href="/pro/">TAXACQ Pro</a></li>' in read(REPO / "guides" / "index.html")
    assert not (REPO / "public" / "pro").exists()          # root-only, never mirrored


def test_free_content_is_not_gated():
    """The Learn hub and every lesson stay free and public: no price on the hub, lessons open without an account."""
    hub = read(REPO / "learn" / "index.html")
    t = hub[hub.index("<main"):hub.index("</main>")]
    assert "$" not in html.unescape(re.sub(r"<[^>]+>", " ", t))
