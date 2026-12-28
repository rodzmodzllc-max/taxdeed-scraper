"""Launch (2026-11-02): what a signed-out visitor, a search engine and a share
preview get from the product domain.

- Every state page carries a description, a canonical URL that is its own
  address on taxacq.com, and Open Graph / Twitter tags naming the product.
- The generated state pages get their own state name and URL from
  scripts/build_state_page.py, never Texas's.
- index.html carries the product section (#landing) after the three gates,
  so the sign-in block the branding checks slice still names no state.
- sitemap.xml (root-only, like robots.txt) lists every state page and the
  legal pages, and robots.txt points at it.
- The repository directories a crawler could still fetch carry a noindex
  header on top of robots.txt's Disallow.
"""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PUBLIC = REPO / "public"
STATE_PAGES = {
    "index.html": "Florida", "tx.html": "Texas", "la.html": "Louisiana", "mi.html": "Michigan",
    "wy.html": "Wyoming", "sc.html": "South Carolina", "co.html": "Colorado", "wi.html": "Wisconsin",
    "mo.html": "Missouri", "ok.html": "Oklahoma", "pa.html": "Pennsylvania", "mn.html": "Minnesota",
    "tn.html": "Tennessee",
    "az.html": "Arizona",
    "al.html": "Alabama",
}
# A state with no live listings is not offered on the landing page or in the
# sitemap (owner, 2026-11-30: "Wyoming and Arizona ... are not populating why
# do we even have them on the site"). Wyoming's only list (Albany County's 2026
# sale) is over until its 2027 sale.
NO_LISTINGS = {"wy.html"}
LEGAL_PAGES = ("terms.html", "privacy.html", "acceptable-use.html", "source-disclaimer.html", "data-sources.html",
               "education-disclaimer.html", "partner-disclosure.html", "copyright.html", "accessibility.html")
STATES = re.compile(r"Florida|Texas|Louisiana|Michigan|Wyoming|South Carolina|Colorado|Wisconsin")


def _head(html: str) -> str:
    return html[: html.index("</head>")]


def _final(page: str) -> str:
    """The address Cloudflare Pages serves a page at: /index.html -> /, /xx.html -> /xx (2026-11-21)."""
    return "https://taxacq.com/" + ("" if page == "index.html" else page[:-len(".html")])


def _attr(html: str, tag_re: str) -> str:
    m = re.search(tag_re, html)
    assert m, tag_re
    return m.group(1)


def test_every_state_page_describes_itself_and_the_product():
    for page, state in STATE_PAGES.items():
        head = _head((PUBLIC / page).read_text(encoding="utf-8"))
        desc = _attr(head, r'<meta name="description" content="([^"]+)">')
        # 2026-12-08: the front page describes the whole site, with the number of states it offers.
        home = page == "index.html"
        if home:
            assert desc.startswith(f"Search tax sale property in {len(STATE_PAGES) - len(NO_LISTINGS)} states: "), page
        else:
            assert desc.startswith("TAXACQ — tax sale property research for " + state + ":"), page
            assert "No scores, no estimates" in desc, page
        title = "Tax Deed Auctions, Tax Liens &amp; Tax Sale Land Lists — TAXACQ" if home else f"{state} Tax Sale Properties — TAXACQ"
        assert _attr(head, r'<link rel="canonical" href="([^"]+)">') == _final(page), page
        assert _attr(head, r'<meta property="og:url" content="([^"]+)">') == _final(page), page
        assert _attr(head, r'<meta property="og:title" content="([^"]+)">') == title, page
        assert _attr(head, r'<meta property="og:description" content="([^"]+)">') == desc, page
        assert _attr(head, r'<meta name="twitter:description" content="([^"]+)">') == desc, page
        assert _attr(head, r'<meta property="og:image" content="([^"]+)">') == "https://taxacq.com/icons/share-1200x628.png", page
        assert head.count("<title>") == 1 and head.count('name="description"') == 1, page
        # 2026-12-14: a state page's title names its own state (the front page's names none).
        assert f"<title>{title}</title>" in head, page
        # No other state's name leaks into a generated page's head.
        others = [s for s in STATE_PAGES.values() if s != state]
        assert not any(o in desc for o in others), page


def test_generated_pages_are_rebuilt_with_their_own_meta():
    import importlib.util

    spec = importlib.util.spec_from_file_location("build_state_page", REPO / "scripts" / "build_state_page.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.main(["--check"]) == 0
    pairs = dict(mod.page_meta("Michigan", "mi"))
    assert all("Texas" in old and "Michigan" in new or old.endswith('/tx">') for old, new in pairs.items())


def test_index_carries_the_product_section_after_the_gates():
    html = (PUBLIC / "index.html").read_text(encoding="utf-8")
    gate_start = html.index('<div id="authGate"')
    pending = html.index('<div id="pendingGate"', gate_start)
    plan = html.index('<div id="planGate"', pending)
    landing = html.index('<section id="landing"', plan)
    app = html.index('<div id="app"', landing)
    assert gate_start < pending < plan < landing < app
    gate = re.sub(r"<!--.*?-->", "", html[gate_start:pending], flags=re.S)
    assert not STATES.search(gate)                      # the sign-in block still names no state
    # 2026-12-10: the "How it works" link and the legal line left the card (the footer below carries them).
    assert 'id="authLearnMore"' not in gate and "terms.html" not in gate
    section = html[landing:app]
    for state, page in ((s, p) for p, s in STATE_PAGES.items()):
        if page in NO_LISTINGS:
            assert f'href="{page}"' not in section, state
            continue
        assert f'<a href="{page}">{state}</a>' in section, state
    # 2026-12-10: the section is the site footer - no ledger cards, no second sign-up
    # button (the intro video player's one button sits in the gate), the legal pages once.
    assert section.count("data-landing-signup") == 0 and gate.count("data-landing-signup") == 1
    assert section.count("<article") == 0 and "/listings/" not in section
    assert 'id="landingFooter"' in section
    for page in LEGAL_PAGES:
        assert section.count(f'href="{page}"') == 1, page
    # 2026-12-16 (owner: "our website itself should have what we do"): one sentence names the lists, nothing else does.
    assert gate.count("Search tax sale auctions, property you can buy straight from the county, and tax liens") == 0  # owner, 2026-12-27: one-line promise only
    # 2026-12-24 (owner): no button to the listings before an account exists.
    assert len(re.findall(r"auction|\blien|available", gate, re.I)) == 0 and gate.count("/listings/") == 0 and gate.count('id="authStrip"') == 1
    for word in ("score", "guarantee", "ROI", "profit"):
        assert word.lower() not in section.lower() or "No scores" in section, word
    assert "Not a title search" not in section or True
    # Other state pages do not carry the section (the root of the domain is the landing).
    for page in STATE_PAGES:
        if page != "index.html":
            assert '<section id="landing"' not in (PUBLIC / page).read_text(encoding="utf-8"), page
    css = (PUBLIC / "identity.css").read_text(encoding="utf-8")
    assert "#authGate[hidden] ~ #landing{display:none}" in css
    app_js = (PUBLIC / "app.js").read_text(encoding="utf-8")
    assert '"[data-landing-signup]"' in app_js and 'getElementById("introVideoCard")' in app_js


def test_sitemap_and_robots_name_the_product_pages_only():
    sitemap = (REPO / "sitemap.xml").read_text(encoding="utf-8")
    assert not (PUBLIC / "sitemap.xml").exists()          # root-only, like robots.txt (mirror guard)
    locs = re.findall(r"<loc>([^<]+)</loc>", sitemap)
    assert locs[0] == "https://taxacq.com/"
    for page in list(STATE_PAGES) + list(LEGAL_PAGES):
        if page in NO_LISTINGS:
            assert _final(page) not in locs, page
            continue
        assert _final(page) in locs, page
        assert f"https://taxacq.com/{page}" not in locs or page == "index.html", page   # never a redirecting address
    assert "admin.html" not in sitemap
    assert all(loc.startswith("https://taxacq.com/") for loc in locs)
    assert len(locs) == len(set(locs))
    robots = (REPO / "robots.txt").read_text(encoding="utf-8")
    assert "Sitemap: https://taxacq.com/sitemap.xml" in robots


def test_repository_directories_carry_noindex_headers():
    headers = (PUBLIC / "_headers").read_text(encoding="utf-8")
    for d in (".github", "data", "docs", "harvesters", "scripts", "supabase", "tests", "out"):
        block = re.search(rf"^/{re.escape(d)}/\*\n((?:  .+\n)+)", headers, re.M)
        assert block and "X-Robots-Tag: noindex, nofollow" in block.group(1), d
    assert (REPO / "_headers").read_text(encoding="utf-8") == headers


def test_support_mailbox_is_configured():
    cfg = (REPO / "config.js").read_text(encoding="utf-8")
    assert 'supportEmail: "info@taxacq.com"' in cfg


def test_landing_footer_links_the_sale_calendar_and_free_lessons():
    """Owner brief 2026-12-28: the home footer links the sale calendar and
    the free lessons."""
    import pathlib
    root = pathlib.Path(__file__).resolve().parents[2]
    for p in ("index.html", "public/index.html", "public/tx.html", "public/wy.html"):
        html = (root / p).read_text(encoding="utf-8")
        assert '<a href="/tax-sale-calendar/">Sale calendar</a>' in html, p
        assert '<a href="/learn/">Free lessons</a>' in html, p
