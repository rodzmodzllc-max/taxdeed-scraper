"""Phase 16 (Production Deployment Hygiene & Frontend Mirror-Sync Gate)
tests.

Phase 15 found the root-level `app.js` (the file `.github/workflows/
sync-public-to-root.yml`'s own header comment says Cloudflare Pages
actually deploys from) was several days stale relative to `public/app.js`
within this checkout. Phase 16's investigation found the real
`sync-public-to-root.yml` mechanism itself is not broken - verified
directly against the actual upstream repository (`origin/main`), where
every deployed-bundle file's root copy and `public/` copy are byte-
identical across the commit history. The drift Phase 15 found was local
to this checkout: `public/app.js` had been edited without the mirror
step ever running against those particular edits (the mirror workflow
only runs on an actual GitHub push, so a checkout whose commits are
never pushed can drift indefinitely between the two copies even though
the real mechanism is sound).

This file guards the narrow, provable part of that problem: that
whichever checkout this test suite runs in keeps every deployed-bundle
file's root copy and `public/` copy byte-identical, so this exact class
of local drift is caught immediately rather than silently accumulating
again. It cannot detect - and does not claim to detect - divergence
between this checkout and a remote `origin/main` it may not have access
to; that is a git-remote question, not a repository-content one, and is
explicitly out of scope for a test that only reads local files.

No source is contacted, no production Supabase project is touched, no
network call is made - this file only reads local repository files.
"""

from __future__ import annotations

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

# Exactly the FILES list from .github/workflows/sync-public-to-root.yml,
# kept in sync with that file deliberately (not derived from it
# automatically) so a change to one is a visible, reviewable prompt to
# check the other - the same discipline that workflow's own comments
# already ask of a human editor ("Update this list if the deployed file
# set ever changes - and the guard step below will fail the build if you
# forget"). This test is that same guard, run locally instead of in CI.
DEPLOYED_BUNDLE_FILES = (
    # 2026-10-05 paid beta: the paid-beta source scope and the legal pages.
    "commercial-scope.json",
    "legal.css",
    "list-your-company.css", "list-your-company.js",   # 2026-12-08 free company directory (the page itself is root-only since 2026-12-14, built by scripts/build_public_guides.py)
    "legal.js",
    "terms.html",
    "privacy.html",
    "acceptable-use.html",
    "source-disclaimer.html",
    "data-sources.html", "education-disclaimer.html", "partner-disclosure.html", "copyright.html", "accessibility.html",   # 2026-12-16
    "_headers",
    "admin.html",   # 2026-09-30 admin area (/admin) and its module
    "admin.js",
    "app.js",
    # 2026-10-20 parcel boundaries from the approved parcel-geometry sources.
    "parcel-boundary.js",
    "deals.js", "deals.css",   # 2026-12-26 admin-only Foreclosure & Probate deal sheet (lazy-loaded)
    "alert-words.js",          # 2026-12-31 alerts in your own words (lazy-loaded)
    "walk-away.js",            # 2027-01-02 walk-away bid calculator (lazy-loaded)
    # 2026-11-10 shared MapLibre / Google loaders, the 3D parcel camera, the
    # property mini-map and admin Street View (lazy-imported, no <script> tag).
    "map-3d.js",
    # 2026-10-25 look switch: the two trial List experiences (app.js loads
    # them only when picked).
    "experience-tactile.css",
    "experience-tactile.js",
    "experience-terrain.css",
    "experience-terrain.js",
    "experience-merged.css",
    "experience-merged.js",
    # 2026-10-29 Buyer's Guide page module (loaded by app.js on #/guide).
    "buyers-guide.js",
    "bid-sheet.js",   # 2026-12-07 "Check before you bid" sheet and calendar file (lazy-imported)
    "buyers-guide.css",
    "learn.js", "learn.css", "learn.json", "learn-states.json",   # 2026-12-09 Learn page (loaded by app.js on #/learn; by state 2026-12-10)
    # 2026-11-09 Home, shell chrome and the secondary pages (loaded on every page).
    "home.css",
    # 2026-11-10 property page layout (first screen, research index).
    "property.css",
    # 2026-10-03 boot resilience: startup watchdog + supabase-js loader and
    # its same-origin fallback copy.
    "boot.js",
    "lang.js",
    "lang-es.js",
    "supabase-loader.js",
    "supabase-js.umd.js",
    # Added Phase 54/55 (map page rebuild + satellite basemap toggle). Both
    # went into sync-public-to-root.yml's FILES list at the time but not into
    # this one, which turned main red on every push until it was noticed -
    # which is the exact drift the companion test below exists to catch.
    "county-centroids.json",
    "satellite-map.js",
    "source-inventory.json",
    "available-coverage.json",
    "available-terms.json",
    "county-intelligence.json",
    "closing-help.json", "title-agencies-tx.json",   # 2026-12-08 who can help you finish
    "finish-partners.json",       # 2026-12-30 named Florida firms in who can help you finish
    "ui-features.json",           # 2026-12-29 Admin > Features list (migration 078)
    "county-records.json",   # 2026-10-05 county intelligence dossier
    "buyers-guide.es.json",       # 2026-12-15 the guide in Spanish (scripts/build_buyers_guide_es.py)
    "buyers-guide.json",          # 2026-10-29 Buyer's Guide (scripts/build_buyers_guide.py)
    "state-rules.json",           # 2026-10-10 state rules page (scripts/build_state_rules.py)
    "identity.css",               # 2026-10-05 identity design language (TAXACQ)
    "motion.css",                 # 2026-11-10 app-wide motion system (loaded last)
    "acquisition-evidence.json",
    "explore.css",
    "explore.js",
    "fl-cities.json",
    "fl-zips.json",
    "index.html",
    "manifest.webmanifest",
    "styles.css",
    "sw.js",
    "tx.html",
    "tx-counties.svg",
    "la.html",           # 2026-09-30 state-expansion sprint: Louisiana page
    "la-parishes.svg",   # and its parish basemap
    # 2026-09-30 six-state expansion: each state's page and county basemap.
    "mi.html", "mi-counties.svg",
    "wy.html", "wy-counties.svg",
    "sc.html", "sc-counties.svg",
    "co.html", "co-counties.svg",
    "wi.html", "wi-counties.svg",
    "mo.html", "mo-counties.svg", "ok.html", "ok-counties.svg",
    "pa.html", "pa-counties.svg", "mn.html", "mn-counties.svg", "tn.html", "tn-counties.svg", "az.html", "az-counties.svg", "al.html", "al-counties.svg",
)


def test_every_deployed_bundle_file_matches_between_root_and_public():
    """Regression guard for the exact defect Phase 15 found and Phase 16
    root-caused: a deployed-bundle file edited under public/ without its
    root-level mirror copy being updated to match. Cloudflare Pages
    deploys from the repository root (per sync-public-to-root.yml's own
    header comment); a checkout where these two diverge means whatever
    the root copy says is what's actually live, not whatever public/
    says - exactly the trap this phase fell into."""
    mismatches = []
    for name in DEPLOYED_BUNDLE_FILES:
        root_path = REPO_ROOT / name
        public_path = REPO_ROOT / "public" / name
        if not root_path.exists() or not public_path.exists():
            mismatches.append(f"{name}: missing at {'root' if not root_path.exists() else 'public/'}")
            continue
        if root_path.read_bytes() != public_path.read_bytes():
            mismatches.append(f"{name}: root and public/ copies differ")
    assert not mismatches, (
        "Deployed-bundle file(s) out of sync between root and public/ - "
        "Cloudflare Pages serves the ROOT copy, so this checkout's root "
        "copy is stale relative to the intended (public/) source: "
        + "; ".join(mismatches)
    )


def test_deployed_bundle_files_list_matches_the_ci_workflows_own_list():
    """Guards DEPLOYED_BUNDLE_FILES itself against drifting from the real
    source of truth - the FILES list inside
    .github/workflows/sync-public-to-root.yml - so this test can't give a
    false sense of coverage after a file is added to the deployed bundle
    but only taught to one of the two lists."""
    workflow = (REPO_ROOT / ".github" / "workflows" / "sync-public-to-root.yml").read_text()
    line = next(l for l in workflow.splitlines() if l.strip().startswith('FILES="'))
    workflow_files = tuple(line.split('"')[1].split())
    assert set(workflow_files) == set(DEPLOYED_BUNDLE_FILES), (
        f"DEPLOYED_BUNDLE_FILES {sorted(DEPLOYED_BUNDLE_FILES)} no longer matches "
        f"sync-public-to-root.yml's own FILES list {sorted(workflow_files)} - "
        "update whichever one is behind"
    )


def test_public_icons_directory_matches_root_icons_directory():
    """The FILES list only names flat files; icons/ is mirrored wholesale
    by the workflow's own separate rsync step - covered here the same
    way, by content rather than by trusting the workflow ran."""
    root_icons = REPO_ROOT / "icons"
    public_icons = REPO_ROOT / "public" / "icons"
    if not public_icons.is_dir():
        return  # nothing to compare if this checkout has no icons/ at all
    assert root_icons.is_dir(), "public/icons exists but root icons/ is missing"
    public_names = {p.name for p in public_icons.iterdir() if p.is_file()}
    root_names = {p.name for p in root_icons.iterdir() if p.is_file()}
    assert public_names == root_names, (
        f"icon file sets differ: public/ has {sorted(public_names)}, "
        f"root has {sorted(root_names)}"
    )
    for name in public_names:
        assert (root_icons / name).read_bytes() == (public_icons / name).read_bytes(), (
            f"icons/{name} differs between root and public/"
        )


def test_admin_page_links_the_deal_sheet():
    """2026-12-26: the admin page's tools link the administrator's deal sheet route."""
    html = (REPO_ROOT / "public" / "admin.html").read_text(encoding="utf-8")
    assert 'id="adminDealsLink" href="index.html#/admin/deals"' in html
