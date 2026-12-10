# Learn page (`#/learn`)

Owner's request (2026-12-09): "Build and what we should charge for coming soon and want to facilitate and enhance by
teaching people how its done". Many social-media groups sell paid "master classes" on tax-deed investing; TAXACQ
teaches the process itself. The free part is built; the parts that may be charged for later show as "Coming soon"
(no price, no payment, no sign-up form, no button).

## Files

| file | what |
|---|---|
| `public/learn.json` | the lessons, hand-written, English (greeting, disclaimer, steps, three courses, coming-soon cards) |
| `public/learn.js` | the page module, loaded on demand by `app.js` (`showPage("learn")` -> `import("./learn.js")`) |
| `public/learn.css` | its styles (identity.css tokens: forest, brass, card, ink; light and dark) |
| `public/lang-es.js` | Spanish for every visible string, including every lesson sentence |
| `tests/python/test_learn.py` | pins the structure and the content rules |
| `tests/run_test.mjs` | the `learn*` checks (page, lessons, progress, Listen, coming soon, guide link, Spanish) |

All three files are mirrored (`sync-public-to-root.yml` FILES, `DEPLOYED_BUNDLE_FILES`), precached by `sw.js`
(`tdw-shell-v222`) and revalidated (`_headers` no-cache).

## Page

- **Route:** `#/learn`, `#/learn?lesson=<id>` (opens that lesson). Reached from the "How TAXACQ works" page (in the
  account menu; group "Learn how buying works") and the Buyer's Guide hero ("New to this? Free lessons ..."), which
  is in the header. Not a separate account-menu entry: the menu is capped short (`tests/audit/simpler-app.mjs`).
- **Guide character:** an inline SVG avatar in the app's forest / brass (no image file, no outside service) and a
  one-line greeting from `learn.json`.
- **Courses:** one per ledger in the app's names (Available, Auctions, Liens & Certificates), five lessons each in the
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
- **Coming soon:** County walkthroughs, Printable county checklists, Live monthly Q&A, Practice case studies. Muted
  cards with the words "Coming soon"; no price, no link, no button.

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
