# Learn page (`#/learn`)

Owner's request (2026-12-09): "Build and what we should charge for coming soon and want to facilitate and enhance by
teaching people how its done". Many social-media groups sell paid "master classes" on tax-deed investing; TAXACQ
teaches the process itself. The free part is built; the parts that may be charged for later show as "Coming soon"
(no price, no payment, no sign-up form, no button).

## Files

| file | what |
|---|---|
| `public/learn.json` | the lessons, hand-written, English (greeting, disclaimer, steps, three courses, coming-soon cards), and the `videos` setting |
| `public/learn-states.json` | Learn by state: per state and ledger, `eligibility` (generated, see below), `local_name`, `summary`, `key_facts`, `sources` (title, url, quote, observed_on) |
| `scripts/build_learn_eligibility.py` | copies `data/state_ledgers.csv` `eligibility` into `learn-states.json` (`--check` pinned by `test_learn.py`) |
| `public/learn.js` | the page module, loaded on demand by `app.js` (`showPage("learn")` -> `import("./learn.js")`) |
| `public/learn.css` | its styles (identity.css tokens: forest, brass, card, ink; light and dark) |
| `public/lang-es.js` | Spanish for every visible string, including every lesson sentence |
| `tests/python/test_learn.py` | pins the structure and the content rules |
| `tests/run_test.mjs` | the `learn*` checks (page, lessons, progress, Listen, coming soon, guide link, Spanish) |

All four data/module files are mirrored (`sync-public-to-root.yml` FILES, `DEPLOYED_BUNDLE_FILES`), precached by `sw.js`
(`tdw-shell-v225`; `learn-states.json` since v225) and revalidated (`_headers` no-cache).

## Page

- **Route:** `#/learn`, `#/learn?lesson=<id>` (opens that lesson). Reached from the "How TAXACQ works" page (in the
  account menu; group "Learn how buying works") and the Buyer's Guide hero ("New to this? Free lessons ..."), which
  is in the header. Not a separate account-menu entry: the menu is capped short (`tests/audit/simpler-app.mjs`).
- **Guide character:** an inline SVG avatar in the app's forest / brass (no image file, no outside service) and a
  one-line greeting from `learn.json`.
- **Courses:** one per ledger, plus "Before you buy" (below), in the app's names (Available, Auctions, Liens & Certificates), five lessons each in the
  Buyer's Guide journey order: Find it, Check before you commit, How to buy, After you buy, Risks. Each lesson: short
  paragraphs, 3-5 "What to do" steps, a link to the Buyer's Guide step, a line to ask the county office, a title
  company or an attorney, and the footer "Educational only. Not legal, tax or investment advice."
- **Guide link:** `#/guide?ledger=<LEDGER>&county=<county>&step=<find|check|buy|after|risks>`. The state is the page;
  the county is the guide's county, else the List's single selected county, else none (statewide). `app.js` reads
  `step` once (`GUIDE_PAGE.step`), scrolls to `#bgStep-<step>` and focuses its heading; it is not kept in the guide's
  own hash.
- **Listen:** `window.speechSynthesis` only, one utterance per paragraph, `en-US` or `es-US` (the Spanish switch).
  It reads the text on screen, so in Spanish it reads the Spanish text. Press again to stop; leaving the page stops
  it. No button is drawn where the browser has no speech engine. No network, no key.
- **Progress:** "Mark as done" per lesson, stored in `localStorage` `tdw_learn_done_v1` (a list of lesson ids); each
  course shows "N of 5 done". Nothing is sent to the server.
- **Before you buy** (2026-12-14, from the questions beginners ask most in the tax-sale groups,
  `out/ads/learn-research/group-questions.md`): a fourth course after the three ledger courses, no ledger of its own
  (`data-learn-course="before-you-buy"`, brass top rule), five lessons: Who can buy (individuals, companies / LLCs,
  buyers outside the United States, the IRS taxpayer forms named without their numbers), Tax sale or mortgage
  foreclosure?, Claims that may survive a tax sale (federal tax liens and the IRS's own redemption right in general
  terms, code / utility / assessment liens, easements and restrictions), Redeemable deeds (links to the **Texas**
  guide: a lesson may carry `ledger` and `guide_state`; `ctx.guideHref(ledger, step, state)` opens that state's page)
  and Before you pay for a course (a neutral checklist, names no one; `test_learn.py` checks for known names).
- **Myth vs fact** (`learn.json` `myths`, `mythsHtml()`): seven cards after the courses, each a myth, the general fact
  and a link to the Buyer's Guide step with the sourced rule for the reader's state, then the disclaimer. Same rules
  as the lessons (no digits, no advice, "guarantee" only as "does not guarantee", Spanish for every string).
- **Coming soon:** the paid modules P1-P9 of `out/ads/learn-research/learn-coverage.md` section 4d - State deep dives,
  Practice case studies, Due-diligence toolkit, Budget to bid, After the sale, Certificates in depth, Over-the-counter
  and land-bank buying, Quizzes and a certificate of completion, Rule-change updates. Muted cards with the words
  "Coming soon"; no price, no link, no button.

## More free courses (2026-12-14, second pass)

From `out/ads/learn-research/learn-coverage.md` section 3 (everything it marks free). Eleven courses, 62 lessons, in
four groups (`learn.json` `groups`; each course has `group`; `groupsHtml()` draws a heading per group):

| group | courses (lessons) |
|---|---|
| `start` Start here | Start here (5: three ways to buy, lien / deed / redeemable, the eligibility labels, your first ten minutes, words you will see); Reading a property record (6: the card, what the number means, How to acquire, where each fact came from, "not verified", pictures and outlines) |
| `ledgers` Each kind of sale | Available, Auctions, Liens & Certificates, Before you buy (unchanged, 5 each) |
| `deeper` Go deeper | Check from home (6, incl. the bid sheet); Money (4); After you win (6: recording, deed types, quiet title and title insurance, possession, selling, surplus); Bidding and certificates in depth (5) |
| `tutorials` Using TAXACQ | 10 how-to lessons: search and filters, the map, County Intelligence and the Buyer's Guide, the watchlist, saved searches / Watch a county / alerts, Compare, My Research and the guided path, the public pages (sale calendar, low-amount lists, sold prices), who can help you finish, Spanish / Listen / install. Compare properties side by side (the Compare feature, PR #389) is the fifth Using TAXACQ lesson, so the course has ten. |

A lesson may carry three kinds of link, drawn after "What to do":

- `read`: `[{title, href}]`, public pages on this site (`/guides/start`, `/guides/lien-states`, `/guides/redemption`,
  `/guides/`, `/listings/...`, `/list-your-company`). `/guides/{st}/over-the-counter` is the reader's state and is
  drawn only where that state sells Available (`stateSells()`, the same eligibility the state cards read); the public
  lesson page lists every such state instead.
- `see`: a ledger; "See ... now" opens that list (`#/lands`, `#/auctions`, `#/certificates`). On the three Find it lessons.
- `try`: `{label, href}`, "Try it": an app route (`#/list`, `#/map`, `#/watchlist`, ...) or a public page. Every Using
  TAXACQ lesson has one, and so do the record tutorials (Reading a property record, the bid sheet, first ten minutes,
  tracking many properties). `test_learn.py` checks every route against `routeFromHash()`'s segments and every path
  against a built page.

The Available How to buy lesson now names the acquisition modes (online, form, mail, phone, in person, several
steps). Four more myth cards: a tiny lien gets you the house, the rate is fixed, the cheapest is the best one to buy,
the list figure is the total. The public `/learn` pages (`scripts/build_public_guides.py`) carry the same groups and
links (`lesson_links()`; a hash link becomes `/#/...`).

## Learn by state (2026-12-10)

Owner: "The learn page would be something separate... if you click a state, you have the 3 ledgers and a 90-second
video [per ledger]. If it's a lien and they don't offer it in that state, make a small video: this product is not
offered here [pointing to the other videos]."

- **Route:** `#/learn?state=<code>` (any `STATE_META` state; `?lesson=` still works alongside). Without `state` the
  page's own state is shown. Changing the picker rewrites the hash (replaceState). Switching the app's state in the
  header drops `state`, so the new state's cards show.
- **One truth for "is this sold here" (2026-12-14):** a card's look comes from the ledger's `eligibility`, which
  `scripts/build_learn_eligibility.py` copies from `data/state_ledgers.csv` - the record the Buyer's Guide's
  `offered` and the app's ledger strip read. `test_learn.py` pins the CSV, `learn-states.json` and
  `buyers-guide.json` equal. Rerun the script after editing `state_ledgers.csv`. (Before this, Learn kept its own
  hand-written YES / NO and said "Not sold in Wyoming" for Auctions while the app listed Albany's lien sale there.)
- **Cards:** one per ledger (Available / Auctions / Liens & Certificates, ledger colours), from
  `learn-states.json` only - nothing is added or rounded:
  - `OFFERED` / `COUNTY_DEPENDENT`: "Offered in <State>" / "Offered county by county in <State>" ("parish by
    parish" in Louisiana), "Called here: <local_name>", the ledger's video tile, the summary, "Key facts", and
    "Source: <title>" links (https only) with the date they were checked.
  - `NOT_OFFERED` (the record allows it only with evidence; no state has one today): "Not sold in <State>", the
    reason (the bracketed part of `local_name`), the not-offered clip, the summary, and buttons to the other two
    ledgers' videos (they play the video if it is set, else scroll to and focus that tile).
  - anything else (`NOT_VERIFIED`, `SOURCE_RESTRICTED`, missing): "Not verified yet for <State>", the summary (what
    we have read so far, never "does not sell"), a line that it is not confirmed, and a link to the Buyer's Guide for
    that ledger on that state's page. It never says "Offered" or "Not sold".
  - A state missing from the file shows all three as not verified.
- **The not-offered clip** (`media/not-offered.mp4`, no voice) carries its words in `media/not-offered.en.vtt`;
  its last caption is generic ("Open one of the other two lists ...") because the missing ledger can be any of
  the three.
- **Language:** the state text (local name, summary, facts, source titles) stays in English (`data-no-lang`), like
  the Buyer's Guide answers; in Spanish a line says so. All chrome is in `lang-es.js` (badges via `patterns`).
- **Statute numbers** are allowed in the state facts; the no-digit rule below is for the course lessons only.

### Videos: where the files go

`public/learn.json`:

```json
"videos": {
  "AVAILABLE":          {"url": "/media/learn-available.mp4", "captions": "/media/learn-available.vtt"},
  "AUCTIONS":           {"url": "", "captions": ""},
  "LIENS_CERTIFICATES": {"url": "", "captions": ""},
  "notOffered":         {"url": "", "captions": ""}
}
```

The three ledger videos are general (the same for every state); `notOffered` is the one "this is not offered here"
clip. A url must be a file on this site (the CSP allows media from 'self'; any other origin is ignored). While a url
is empty the tile is a "Video coming soon" poster with no link. Set, the tile is a button that opens `#learnPlayer`:
the landing page's `#introPlayer` pattern (native `<dialog>`, the WebVTT captions track when `captions` is set, Esc /
close / backdrop close it, focus returns to the tile). Put the files in the repo (e.g. `public/media/`, and add them
to the sync FILES list) or another same-origin path, then bump `sw.js`. Tests can set one without editing the file:
`(await import('/learn.js')).setVideo('AUCTIONS', { url: '/media/x.mp4' })`.

## Content rules (pinned by `tests/python/test_learn.py`)

- General educational facts that hold across states; "in many states / in some states" where practice varies.
- No number at all in any lesson (no fee, rate, percentage, dollar amount, deadline or statute). Every state or county
  fact lives in the Buyer's Guide, which cites its official source; the lessons link there.
- No investment, legal or tax advice; never "a good deal", never a promised return ("guarantee" appears only as
  "does not guarantee").
- Every visible string has a Spanish entry in `lang-es.js`.

## Adding or changing a lesson

Edit `public/learn.json`, add the Spanish for every new or changed sentence to `public/lang-es.js` (exact English
text as the key), copy the changed files to the repo root, bump `sw.js`, and run
`python -m pytest -q tests/python/test_learn.py`.
