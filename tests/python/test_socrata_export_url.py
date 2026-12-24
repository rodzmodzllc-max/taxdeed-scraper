"""Socrata retired `/api/views/<id>/rows.csv?accessType=DOWNLOAD` (HTTP 410 "feature_deprecated",
sunset 2026-12-17). East Baton Rouge then failed every run and its listings aged out of the public count.
The supported file is `/api/v3/views/<id>/export.csv`, same columns, same order."""
import pathlib
import re

from harvesters.otc.adapters import louisiana

ROOT = pathlib.Path(__file__).resolve().parents[2]


def test_louisiana_reads_the_supported_socrata_export():
    for url in (louisiana.EBR_CSV_URL, louisiana.EBR_PARCEL_CSV_URL):
        assert re.fullmatch(r"https://data\.brla\.gov/api/v3/views/[a-z0-9]{4}-[a-z0-9]{4}/export\.csv", url), url


def test_no_harvester_or_registry_row_uses_the_retired_export():
    paths = [*ROOT.glob("harvesters/**/*.py"), *ROOT.glob("scripts/*.py"), ROOT / "data/county_source_registry.csv"]
    hits = [str(p.relative_to(ROOT)) for p in paths if "rows.csv?accessType=DOWNLOAD" in p.read_text(encoding="utf-8")]
    assert not hits, hits
