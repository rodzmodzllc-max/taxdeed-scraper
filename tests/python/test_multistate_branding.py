"""Multi-state product branding (2026-10-02): the sign-in / sign-up / reset
screen and the static page title of every state page name the product, never
one state; generated state pages are current; a registered state with no rows
is described as having none, never as unsupported."""
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
STATES = re.compile(r"Florida|Texas|Louisiana|Michigan|Wyoming|South Carolina|Colorado|Wisconsin")
STATE_NAMES = {"tx.html": "Texas", "la.html": "Louisiana", "mi.html": "Michigan", "wy.html": "Wyoming",
               "sc.html": "South Carolina", "co.html": "Colorado", "wi.html": "Wisconsin", "mo.html": "Missouri",
               "ok.html": "Oklahoma", "pa.html": "Pennsylvania", "mn.html": "Minnesota"}
PAGES = ["index.html", "tx.html", "la.html", "mi.html", "wy.html", "sc.html", "co.html", "wi.html", "mo.html", "ok.html", "pa.html", "mn.html"]


def _gate(html: str) -> str:
    start = html.index('<div id="authGate"')
    return html[start:html.index('<div id="pendingGate"', start)]


def test_auth_gate_and_static_title_name_no_state():
    for page in PAGES:
        html = (REPO / "public" / page).read_text(encoding="utf-8")
        gate = re.sub(r"<!--.*?-->", "", _gate(html), flags=re.S)
        assert not STATES.search(gate), page
        assert '<p class="auth-tagline">Tax Acquisition Intelligence</p>' in gate, page
        assert "<h1>TAXACQ</h1>" in gate, page
        # Owner, 2026-12-27: the home page keeps only the one-line promise.
        assert ("Search tax sale auctions, property you can buy straight from the county, and tax liens. Check the official record and follow each county's steps to buy. Free to use today." in gate) == (page != "index.html"), page
        title = re.search(r"<title>(.*?)</title>", html).group(1)
        # 2026-12-14: a state page's title names its own state (search results); the
        # sign-in card above still names none. The front page's title names no state.
        own = STATE_NAMES.get(page)
        assert title == ("Tax Deed Auctions, Tax Liens &amp; Tax Sale Land Lists — TAXACQ" if page == "index.html" else f"{own} Tax Sale Properties — TAXACQ"), page
        assert all(m.group(0) == own for m in STATES.finditer(title)), page
        assert '<div class="dash-panel-head">Data sources (all states)</div>' in html, page
        for stale in ("Florida Tax Deed Intelligence", "Texas Tax Sale Intelligence", "Adjudicated Property Tracking", "County Tax Sale Tracking"):
            assert stale not in html, (page, stale)


def test_root_mirrors_match_public():
    for page in PAGES:
        assert (REPO / page).read_text(encoding="utf-8") == (REPO / "public" / page).read_text(encoding="utf-8"), page


def test_generated_state_pages_are_current():
    r = subprocess.run([sys.executable, str(REPO / "scripts/build_state_page.py"), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_app_names_each_states_auction_by_its_own_state_and_never_says_unsupported():
    app = (REPO / "public/app.js").read_text(encoding="utf-8")
    assert '`${region === "TX" ? "Texas" : "Florida"} tax deed auction`' not in app
    assert "tax sale auction" in app
    assert "No properties currently available for this state." in app
    strings = re.findall(r'"[^"\n]*"|`[^`]*`', app)
    # The one exception is the developer console warning for a <body data-state>
    # with no STATE_META row at all - an unregistered state, never shown to a customer.
    assert not [s for s in strings if re.search(r"unsupported|not supported", s, re.I) and "<body data-state=" not in s]


def test_one_promise_about_access():
    """Free to use today, no approval wait: no page says anything else in its source (2026-12-15)."""
    import json
    from pathlib import Path
    root = Path(__file__).resolve().parents[2]
    import sys
    sys.path.insert(0, str(root / "scripts"))
    import build_public_listings_pages as pages
    states = [s for s in json.loads((root / "public/buyers-guide.json").read_text(encoding="utf-8"))["states"] if s not in pages.NO_LISTINGS]
    assert len(states) == 14                       # the number the sign-in page prints
    for f in [*root.glob("public/*.html"), root / "guides/about.html"]:
        if f.name != "admin.html":
            t = f.read_text(encoding="utf-8")
            assert "awaiting approval.<" not in t and "free for now" not in t and ">Choose your plan" not in t, f.name


def test_no_empty_field_in_a_legal_page_source():
    """What waits for the company or for paid plans sits in <template>; a reader of the source sees no blank (2026-12-15)."""
    import re
    from pathlib import Path
    root = Path(__file__).resolve().parents[2]
    for name in ("terms", "privacy", "acceptable-use", "source-disclaimer"):
        t = re.sub(r"<template.*?</template>", "", (root / f"public/{name}.html").read_text(encoding="utf-8"), flags=re.S)
        assert not re.search(r"<span data-legal=[^>]*></span>", t), name
