"""Public-page gaps (2026-12-14): what a signed-out visitor and a crawler get.

- robots.txt keeps crawlers out of the admin area at both of its addresses.
- The static state pages carry no placeholder listing text, no admin link and
  one h1 (the sign-in wordmark); the other headings are h2.as-h1.
- index.html names the site and the organisation in JSON-LD by the public name
  only (no company legal name: the company is not formed yet).
- The Florida lien-notes label says plainly whose notes they are, in English
  and Spanish.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PUBLIC = REPO / "public"
PAGES = sorted(p.name for p in PUBLIC.glob("*.html")
               if re.search(r'<body data-state="[A-Z]{2}"', p.read_text(encoding="utf-8")))


def test_pages_found():
    assert {"index.html", "tx.html", "la.html", "mi.html", "al.html"} <= set(PAGES)


def test_robots_disallows_the_admin_area_at_both_addresses():
    robots = (REPO / "robots.txt").read_text(encoding="utf-8")
    assert "Disallow: /admin.html\n" in robots and "Disallow: /admin$\n" in robots
    assert not (PUBLIC / "robots.txt").exists()          # root-only, never mirrored


def test_static_pages_have_one_h1_no_placeholders_and_no_admin_link():
    for page in PAGES:
        html = (PUBLIC / page).read_text(encoding="utf-8")
        body = re.sub(r"<!--.*?-->", "", html, flags=re.S)
        assert len(re.findall(r"<h1\b", body)) == 1 and "<h1>TAXACQ</h1>" in body, page
        assert body.index("<h1>TAXACQ</h1>") < body.index('<div id="pendingGate"'), page
        for word in ("Sample Rd", "Sample ", "Demo Ln", "Example Ave", "Example St", "auth-preview-addr"):
            assert word not in body, (page, word)
        assert not re.search(r'href="/?admin(\.html)?[#"?]', body), page


def test_index_carries_organization_and_website_json_ld():
    html = (PUBLIC / "index.html").read_text(encoding="utf-8")
    head = html[: html.index("</head>")]
    blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', head, re.S)
    assert len(blocks) == 1
    graph = json.loads(blocks[0])["@graph"]
    kinds = {g["@type"]: g for g in graph}
    assert kinds["Organization"]["name"] == "TAXACQ" and kinds["Organization"]["url"] == "https://taxacq.com/"
    assert kinds["WebSite"]["name"] == "TAXACQ" and kinds["WebSite"]["url"] == "https://taxacq.com/"
    assert "legalName" not in blocks[0] and "LLC" not in blocks[0]


def test_lien_notes_label_is_plain_and_translated():
    app = (PUBLIC / "app.js").read_text(encoding="utf-8")
    es = (PUBLIC / "lang-es.js").read_text(encoding="utf-8")
    assert '"Manual lien notes' not in app and "Manual lien notes:" not in app
    assert 'const LIEN_NOTES_LABEL = "Lien notes from our own research";' in app
    for key in ("Lien notes from our own research", "Lien notes from our own research: Not reviewed",
                "Lien notes from our own research: No flags noted"):
        assert f'"{key}":' in es, key
    assert '"Manual lien notes' not in es


def test_admin_href_is_added_only_for_an_admin():
    app = (PUBLIC / "app.js").read_text(encoding="utf-8")
    fn = app[app.index("function adminHref(el) {"):]
    fn = fn[: fn.index("\n}\n")]
    assert 'if (IS_ADMIN) el.setAttribute("href", "admin.html"); else el.removeAttribute("href");' in fn
    assert app.count("adminHref(") >= 4        # definition + the three places that show / hide the links
