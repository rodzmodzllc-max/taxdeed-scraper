"""Legal pages describe the Service as it runs today (audit 2026-12-12, learn-legal fixes 5 / 6 and the privacy gaps).

- Billing is off: the Terms describe the free Service; the paid-plan wording is kept for when
  config.js billing.enabled is true, and ships hidden so no reader sees a subscription that does not exist.
- Privacy names what sign-up really asks (first and last name), the optional profile fields, Cloudflare
  Web Analytics, Google Fonts / esm.sh, and the public "Notify me" form with its double opt-in.
- No operator, governing law or effective date is invented: config.js legal stays blank.
"""
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


def read(p):
    return (REPO / p).read_text(encoding="utf-8")


def visible_without_billing(html: str) -> str:
    """Drop every element marked data-legal-billing="on" (shipped hidden)."""
    out = re.sub(r'<div data-legal-billing="on" hidden>.*?</div>', "", html, flags=re.S)
    out = re.sub(r'<p data-legal-billing="on" hidden>.*?</p>', "", out, flags=re.S)
    return re.sub(r'<span data-legal-billing="on" hidden>.*?</span>', "", out, flags=re.S)


def test_root_copies_match_public():
    for page in ("terms.html", "privacy.html", "legal.js"):
        assert read(page) == read("public/" + page), page


def test_paid_wording_ships_hidden_and_legal_js_toggles_it():
    for page in ("public/terms.html", "public/privacy.html"):
        html = read(page)
        for m in re.finditer(r'<(\w+) data-legal-billing="on"([^>]*)>', html):
            assert "hidden" in m.group(2), page
    js = read("public/legal.js")
    assert "billing.enabled === true" in js and "data-legal-billing" in js


def test_terms_describe_the_free_service():
    terms = read("public/terms.html")
    shown = visible_without_billing(terms)
    assert "The Service is free to use. No paid plan is on sale" in shown
    assert "Stripe" not in shown and "renews each month" not in shown
    assert "Paid access is a monthly subscription" in terms  # kept for when billing is on
    assert re.search(r"Last updated \d{4}-\d{2}-\d{2}", terms)


def test_privacy_matches_what_is_collected():
    priv = read("public/privacy.html")
    shown = visible_without_billing(priv)
    assert "the first and last name you enter at sign-up" in shown
    assert "(name, company, address, phone)" not in priv
    assert "Edit profile" in shown
    for s in ("Cloudflare Web Analytics", "sets no cookies", "Google Fonts", "esm.sh",
              '"Notify me" alerts on the public guides', "confirm", "unsubscribe link",
              "Supabase", "MapTiler", "OpenStreetMap", "National Map"):
        assert s in shown, s
    assert "Stripe" not in shown
    assert "we collect no payment or billing information" in shown


def test_no_operator_invented():
    cfg = read("config.js")
    for key in ("operatorName", "governingLaw", "effectiveDate"):
        assert re.search(key + r':\s*""', cfg), key
    for page in ("public/terms.html", "public/privacy.html"):
        html = read(page)
        assert "LLC" not in html and "Inc." not in html
