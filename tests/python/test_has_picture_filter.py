"""Owner 2026-12-28: a "Has a picture" quick filter on every listing page.

It keeps a row whose card shows a picture: a stored image (photo_url) or a
map point the card draws an aerial picture from (imageryHasCoords)."""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
PAGES = ["index", "al", "az", "co", "la", "mi", "mn", "mo", "ok", "pa", "sc", "tn", "tx", "wi", "wy"]


def test_every_listing_page_has_the_switch():
    for name in PAGES:
        for base in (ROOT / "public", ROOT):
            html = (base / f"{name}.html").read_text(encoding="utf-8")
            assert html.count('<input type="checkbox" id="picOnly">') == 1, f"{base.name}/{name}.html"


def test_app_filters_on_a_stored_image_or_a_map_point():
    for p in (ROOT / "app.js", ROOT / "public" / "app.js"):
        js = p.read_text(encoding="utf-8")
        assert "function hasPicture(p) { return hasPhoto(p) || imageryHasCoords(p); }" in js
        assert "if (state.picOnly && !hasPicture(p)) return false;" in js
        assert 'bindCheckbox("picOnly", "picOnly");' in js
        assert "state.picOnly = false;" in js


def test_spanish_label():
    for p in (ROOT / "lang-es.js", ROOT / "public" / "lang-es.js"):
        assert '"Has a picture": "Con foto",' in p.read_text(encoding="utf-8")
