"""The Buyer's Guide in Spanish (data/buyers_guide_es.json, scripts/build_buyers_guide_es.py)."""
import collections
import json
import pathlib
import re
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
ES = json.loads((REPO / "data/buyers_guide_es.json").read_text(encoding="utf-8"))
NUM = re.compile(r"\d+(?:[.,:/-]\d+)*")
CONTACT = re.compile(r"[\w.+-]+@[\w.-]+\w|https?://\S+|\b[\w-]+\.(?:com|org|gov|net|info|us)\b", re.I)


def test_published_file_is_current_and_nearly_complete():
    sys.path.insert(0, str(REPO / "scripts"))
    import build_buyers_guide_es as b
    body, missing = b.build()
    for p in ("public/buyers-guide.es.json", "buyers-guide.es.json"):
        assert (REPO / p).read_text(encoding="utf-8") == body, p + ": run scripts/build_buyers_guide_es.py"
    # A changed answer shows in English until it is translated; a few at a time is normal.
    assert len(missing) <= 60, missing[:5]


def test_numbers_and_contacts_are_the_same():
    for en, es in ES.items():
        assert es.strip(), en
        assert collections.Counter(NUM.findall(en)) == collections.Counter(NUM.findall(es)), (en, es)
        assert sorted(x.lower() for x in CONTACT.findall(en)) == sorted(x.lower() for x in CONTACT.findall(es)), (en, es)


def test_never_in_english_mode_and_marked_unofficial():
    js = (REPO / "public/buyers-guide.js").read_text(encoding="utf-8")
    assert 'inSpanish() ? get("buyers-guide.es.json") : null' in js
    assert "Traducción no oficial" in js
