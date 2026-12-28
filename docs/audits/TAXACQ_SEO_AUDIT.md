# TAXACQ technical SEO audit (2026-12-28)

**Scope.** Every public page type on https://taxacq.com, measured live today. Nothing on the site was changed.

**Method.**
- Fetched `/robots.txt` and `/sitemap.xml`.
- Crawled 300 URLs: plain GET with a desktop browser user agent, about 4 requests a second, taxacq.com only. The crawl started at the home page and the 409 sitemap URLs (non-guide pages first), then followed internal links.
- For each HTML page it recorded: status, redirects, `<title>`, meta description, canonical, meta robots, `X-Robots-Tag`, JSON-LD `@type`s, H1s, word count, internal links, `<img>` without `alt`, and scripts and stylesheets.
- County guide duplication was measured with 6-word shingle Jaccard similarity on the `<main>` text of 4 sample pages per state (FL, TX, MI).
- The crawl script and raw output are in the session scratchpad and are not committed.

**Not available to this audit:**
- Google Search Console: impressions, queries, index coverage, Core Web Vitals field data.
- Bing Webmaster Tools.
- Any rank tracker.

The verification file `google31d1c092e406323e.html` is in the repo, so Search Console is set up, but its numbers need the owner's sign-in. **The first thing to do with this audit is to export GSC's "Pages" and "Performance" reports**, so the priorities below can be weighed against real impressions.

---

## 1. Summary

The SEO foundation is much better than average for a site this young:
- every crawled page returns 200;
- every crawled page has a unique title and description and a self-referencing canonical;
- no crawled page is noindexed by accident;
- every crawled page is in the sitemap, and no sitemap URL returned an error;
- every page carries JSON-LD (FAQPage on 192 of 204 county guides, Event on the calendar);
- every image has `alt` text.

The problems are about **depth and uniqueness**, not hygiene:
1. **The calendar is the strongest page type, and Event markup is already live, but it is minimal.** Only 7 of 15 calendar pages carry any Event today: the index has 84 and Florida 78. Nine state pages have 0 events, because the 120-day window has no dated sale for them. The Event objects carry no `endDate`, attendance mode, organizer, image or locality.
2. **County guides are partly near-duplicates.** Two Michigan county guides measured **0.95** text similarity (Clare and Shiawassee). Texas pairs measured 0.69–0.72, and Florida 0.53–0.66. Statewide answers are repeated on every county page, with the county name swapped.
3. **`/listings/*` is thin in the HTML.** About 256–360 words, identical apart from the state name. The actual counts and examples arrive by JavaScript ("Loading listings…"), so the HTML a crawler reads first holds no data unique to the page.
4. **Learn lesson pages have weak titles.** Three lessons share the H1 "Find it", three share "How to buy" and three share "Risks". Their descriptions run as short as 27 characters ("Tax sales carry real risks.").
5. **Small metadata defects:**
   - "statewide rules and **0** county guides" on the Alabama and Arizona state guides;
   - "1 county guides" on 6 states;
   - legal pages and app pages link to `*.html` URLs, each one a 308 redirect hop;
   - most sitemap `lastmod` values say 2026-12-07, although the calendar changes daily.
6. **The app shell is heavy.** The home page and the 13 state pages (`/fl`, `/tx` …) are about 76–82 KB of HTML each, plus `app.js` at **1.67 MB** (514 KB brotli) served with `Cache-Control: no-cache`, plus `styles.css` at 193 KB. Their H1 is "TAXACQ", and their meta descriptions run 253–262 characters. These pages share the home-page template. **Any change to them needs the owner's yes.**

---

## 2. robots.txt and sitemap

| Item | Finding |
|---|---|
| robots.txt | Disallows repo internals (`/data/`, `/docs/`, `/scripts/`, `/supabase/`, `/tests/`, `/out/`, `*.md/.sql/.py/.ps1/.csv`, `/admin`). Declares the sitemap. Correct. The comment notes that these paths are still *served* by Cloudflare Pages: robots.txt is not access control. |
| sitemap.xml | 409 URLs: home, 13 state app pages, 330 guide URLs, 21 `/listings/` URLs, 15 `/tax-sale-calendar/` URLs, 13 `/learn/` URLs, 6 `/es/` URLs, and the legal pages, `/list-your-company` and `/partner-disclosure`. |
| Sitemap vs crawl | All 300 crawled pages were in the sitemap. No orphan 200 pages were found, and no sitemap URL failed. |
| lastmod | 290 of 409 entries say `2026-12-07`; the others say 2026-11-02, 12-08 or 12-16. The calendar pages change with every harvest, but their lastmod does not, so Google gets no freshness signal. |
| Wyoming | `/wy`, `/guides/wy/` and `/guides/wy/albany` are live. `/listings/wy` returns 200 but is left out of the sitemap and the menu on purpose (`NO_LISTINGS = {"WY"}` in `scripts/build_public_listings_pages.py`: no live list until its 2027 sale). `/tax-sale-calendar/wy` returns **404**; nothing links to it. Fine, provided public copy does not say "15 states" where only 14 have listings: the home page says 14, the guides say 15. |
| Not in the sitemap (by design) | Individual properties. They live inside a signed-in app route, so no property URL exists. |

---

## 3. Page types

The table gives values measured live. "LD" is the JSON-LD types.

| Page type | Count crawled | Title | Description | Canonical | robots | LD | Words | Notes |
|---|---|---|---|---|---|---|---|---|
| Home `/` | 1 | "Tax Deed Auctions, Tax Liens & Tax Sale Land Lists – TAXACQ" (59 characters) | 172 characters, says "14 states" | self | none (default index) | Organization, WebSite | 2,330 | H1 is "TAXACQ" (brand only). 82 KB of HTML plus `app.js` 1.67 MB. Off limits without the owner's yes. |
| State app pages `/fl` … `/wi` | 13 | "Texas Tax Sale Properties – TAXACQ" (34–43 characters) | **253–262 characters** (truncated in results) | self | none | WebPage, BreadcrumbList | ~2,260 | H1 "TAXACQ". Same template as home (`scripts/build_state_page.py` from `index.html`). The near-identical shells compete with `/guides/<st>/` and `/listings/<st>` for "<state> tax sale properties". |
| Guides index `/guides/` | 1 | good | good (says 15 states, 297 counties) | self | index,follow | WebPage, BreadcrumbList | 937 | 332 internal links: a strong hub. |
| State guides `/guides/<st>/` | 15 | 68–89 characters | 113–120 characters; **"0 county guides" (AL, AZ), "1 county guides" (CO, OK, TN, WY; "1 parish guides" LA)** | self | index,follow | WebPage, BreadcrumbList, FAQPage | 1,682–5,181 | Good depth. The description template is the defect. |
| County guides `/guides/<st>/<county>` | 204 of 330 | 40–81 characters | 159–209 characters | self | index,follow | Article, BreadcrumbList, FAQPage (192) | 646–5,544 | **Near-duplicates:** see section 4. |
| Other guides (`/guides/start`, `/redemption`, `/lien-states`, `/about`) | 5 | good | good | self | index,follow | Article / AboutPage | 302–4,476 | `/guides/start` (4,476 words) is the best beginner landing page on the site. |
| Calendar index `/tax-sale-calendar/` | 1 | "Tax sale calendar 2027: upcoming county tax sales by date" | good | self | index,follow | WebPage, BreadcrumbList, **Event ×84** | 1,832 | The sale rows are rendered into the HTML by the Pages Function `functions/tax-sale-calendar/[[path]].js` (10-minute cache). Strong page. |
| Calendar states `/tax-sale-calendar/<st>` | 14 | "Florida tax deed sale dates 2027 - county by county" | good | self | index,follow | Event: FL 78, LA 2, TX/PA/CO/WI 1, **AL/AZ/SC/MI/MO/TN/MN/OK 0** | 298–1,981 | Pages with no sale in the next 120 days are thin (about 300–600 words). |
| Listings `/listings/`, `/listings/<st>`, `/listings/{1000,5000}-or-less`, `under-half`, `new-this-week`, `sale-calendar`, `florida-sold-prices` | 21 | 36–69 characters | 107–187 characters | self | index,follow | BreadcrumbList only | **256–361** | The data is JavaScript-rendered (`listings/listings.js` reads published JSON). The server HTML is a template with only the state name swapped. `/listings/sale-calendar` duplicates the intent of `/tax-sale-calendar/`. |
| Learn index `/learn/` | 1 | good | good | self | index,follow | CollectionPage, BreadcrumbList, VideoObject ×10 | 1,010 | Says "Four free tutorials". The 19 classes / 151 lessons are locked (migration 064), so they are not public and not indexable. |
| Learn lessons `/learn/<id>` | 12 | "Available: Find it – TAXACQ Learn" | **27–173 characters**; several under 70 | self | index,follow | Article, BreadcrumbList | 294–410 | H1s repeat: "Find it" ×3, "How to buy" ×3, "Risks" ×3. The titles do not match how people search ("how to buy tax deed property"). |
| Spanish `/es/`, `/es/guides/`, `/es/learn/` … | 6 | good | good | self | index,follow | WebPage etc. | 458–1,313 | hreflang present (3 links) on the home page, the guides index and `/learn/`, but not on county and state guides. Fine while Spanish covers only 6 pages. |
| Legal (terms, privacy, acceptable-use, source-disclaimer, data-sources, education-disclaimer, partner-disclosure, copyright, accessibility) | 9 | good | good | self | none | WebPage | 258–1,374 | The nav links to `terms.html` etc.: **a 308 hop per link**. |
| `/list-your-company` | 1 | "List your company free – TAXACQ" | good | self | index,follow | WebPage, BreadcrumbList | 664 | – |

**Directory pages.** No separate "company directory" page type exists publicly yet. `/list-your-company` is the intake page, and `/partner-disclosure` is its disclosure.

---

## 4. Duplicate and thin content

**County guides.** Similarity of main text (6-word shingles, Jaccard):

| State | Pair | Similarity |
|---|---|---|
| MI | Clare / Shiawassee | **0.95** |
| MI | Clare / Eaton | 0.43 |
| TX | Angelina / Anderson | 0.72 |
| TX | Anderson / Bandera | 0.69 |
| FL | Seminole / Lake | 0.66 |
| FL | Lake / Bradford | 0.53 |

**Interpretation:**
- Where a county has no county-specific verified answer, its page is the statewide answer with the county name swapped (Clare / Shiawassee).
- At 0.95 Google will typically pick one canonical and ignore the rest. That wastes crawl budget and can drag down the perceived quality of the whole `/guides/` folder.
- Pages with county-verified answers (Eaton; most FL counties) are distinct enough.

**What would make each county page unique,** from data the site already has:
- the **next sale date** for that county, from `calendar-v1.json`;
- the **current listing count** per ledger, from the published listings JSON;
- a link to `/tax-sale-calendar/<st>#<county>` and `/listings/<st>`;
- the **county office name and official link** already in `county-records.json` / `source-inventory.json`.

**Pages that still have no county-specific answer and no data** should be `noindex,follow`, or folded into the state guide, until they have one. Rule of thumb: index a county page only if it has at least one county-verified answer **or** a dated sale or listing count.

**Listings pages.** All `/listings/<st>` pages are about 10 KB templates. The unique content (count, examples) is client-side only. Google renders JavaScript but indexes it later and with less weight, and the 404/empty fallback text is what an un-rendered crawl sees.

**Calendar states with no events.** AL, AZ, SC, MI, MO, TN, MN and OK have 0 upcoming dated sales in the 120-day window, so their pages are about 300–600 words of boilerplate. Until a date is published, they should show:
- the **typical sale month** (from the state guides: "Alabama sales are held in May/June", only where a guide answer supports it);
- the last sale date seen;
- the state's listing count.

---

## 5. Structured data

| Type | Where | Assessment |
|---|---|---|
| Organization, WebSite | home | OK. Add `sameAs` (YouTube @taxacq, Facebook Page, Pinterest) so Google ties the social profiles to the brand. Home-page change: owner's yes. |
| FAQPage | 15 state and 192 county guides | Valid. Google shows FAQ rich results only for authoritative government and health sites since 2023, so expect no visual gain. It still helps AI answer engines. Keep. |
| Article | county guides, lessons | OK. Add `dateModified` (already computed as LASTMOD in `build_public_guides.py`) and `author` / `publisher` with a logo, if they are absent from `page_ld()` / `lesson_ld()`. |
| BreadcrumbList | everywhere | OK. |
| VideoObject | `/learn/` ×10 | OK. Confirm each has `thumbnailUrl` and `uploadDate`; Google requires both. |
| **Event** | calendar pages, `functions-lib/tax-sale-calendar.mjs` `eventLd()` | **Present but minimal.** It has `name`, `startDate`, `eventStatus`, `location` (Place, with `addressRegion` and `addressCountry` only), `description`, and `url` when the source link is https. **Missing:** `endDate` (recommended), `eventAttendanceMode` (online sales should be `OnlineEventAttendanceMode` with a `VirtualLocation` url; Google treats a Place without a locality as weak), `addressLocality` (the county seat or county name), `organizer` (the county office), `image`, and `offers` (optional). See fix #1. |
| ItemList / Dataset | listings | None. After fix #3, an `ItemList` of the example properties (no addresses beyond what the public page already shows), or a `Dataset` describing the listing counts, is appropriate. |

**Event policy note.** Google's event guidelines require real, publicly attendable events. A county tax sale is one. Do not mark up a "sale" without a published date, and do not invent end times. The current code already filters to `YYYY-MM-DD` dates inside the window; keep that.

---

## 6. Internal links

**Strong hubs:**
- `/guides/` (332 links);
- `/tax-sale-calendar/tx` (169);
- `/tax-sale-calendar/fl` (101);
- `/tax-sale-calendar/` (81).

**Gaps:**
- County guides carry 36–42 links, and none of them deep-links to that county's calendar row or that state's listings page with the county pre-filtered. Fix #2.
- Learn lessons link to the app guide, but not to `/tax-sale-calendar/` or `/listings/<st>`.
- The `/listings/<st>` "By state" list omits Wyoming (intended), and has no link to `/guides/<st>/`. The "New to this?" link goes to the state guide only.
- **`.html` links.** 9 legal pages, `index.html` and the 13 state app pages link to `terms.html`, `privacy.html`, `acceptable-use.html`, `source-disclaimer.html`, `data-sources.html`, `education-disclaimer.html`, `partner-disclosure.html`, `copyright.html`, `accessibility.html`, `list-your-company.html` and `<st>.html`. Cloudflare answers each with a 308 to the extensionless URL. This is not broken, but it wastes a hop and dilutes signals.
- **Broken internal links: none found** in 300 fetched pages. 136 discovered URLs were not fetched because of the 300 cap: mostly TX county guides, plus the `.html` variants above, which redirect.
- `/cdn-cgi/l/email-protection` links come from Cloudflare's e-mail obfuscation. Harmless. Robots could disallow `/cdn-cgi/`.

---

## 7. Page weight and speed signals (lab, not field data)

| Asset | Size | Notes |
|---|---|---|
| Home HTML | 82 KB | Includes the moving cards. |
| State app HTML `/tx` … | about 76 KB each | Duplicated shell. |
| `app.js` | **1,673 KB raw / 514 KB brotli** | `Cache-Control: no-cache`, so every visit revalidates (cheap 304 with ETag, but still a round trip before parse). Parse and compile of 1.6 MB is the main cost on mobile. |
| `styles.css` | 193 KB raw | – |
| Guide, calendar, learn, listings pages | 10–98 KB HTML; only `/boot.js` (15 KB), the Cloudflare beacon and the e-mail decoder | Light. Good. |
| Calendar index | 98 KB, of which 13 KB is inline JSON-LD | Fine. |

**Recommendations:**
- The public content pages are already light.
- For the app shell, the realistic wins are:
  - (a) fingerprinted filenames (`app.<hash>.js`) with `Cache-Control: public, max-age=31536000, immutable` in `_headers`. Today `no-cache` is presumably there because names are not hashed, so it needs a small build step;
  - (b) `defer` on `app.js` if it is not already deferred;
  - (c) lazy-loading map and 3-D code (`map-3d.js`, `satellite-map.js`) only when the map opens.

  These touch the home template: owner's yes needed.
- Measure first: run PageSpeed Insights on `/` and `/tax-sale-calendar/fl` (mobile), and check GSC Core Web Vitals.

---

## 8. Images and accessibility signals

- All `<img>` on crawled pages have `alt`. Most content pages have exactly one image (the logo).
- No image sitemap. Not needed: properties are not public.
- Pinterest and social traffic would benefit from a page-specific `og:image` on calendar and state-guide pages. Today `og` tags exist; check that `og:image` is a state-specific card instead of the generic logo (optional; image generation is outside this audit).

---

## 9. Prioritized implementation plan

### Top 5: safe to implement now (no home-page or app-template change)

**1. Richer Event schema on calendar pages.** File: `functions-lib/tax-sale-calendar.mjs`, `eventLd(s, st)`.
- `endDate: s.date`. Same day: a tax sale is a one-day event unless the source says otherwise.
- `location.address.addressLocality`: the county or parish name (`place(s.county, st.unit)` is already computed).
- When `s.url` is on a known online-sale host (realauction.com, realtaxdeed.com, realforeclose.com, bid4assets.com, govease.com, lienhub.com, zeusauction.com, sri / civicsource):
  - `eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode"`;
  - `location: [{ "@type": "VirtualLocation", url: s.url }, <the Place>]`.
- Otherwise, when the source says "in person" (only if the JSON carries that field), `OfflineEventAttendanceMode`. **Never guess the mode:** omit it when unknown.
- `organizer: { "@type": "GovernmentOrganization", name: "<County> <office>" }`, only when the calendar JSON carries the office name. Omit otherwise.
- `image: "https://taxacq.com/<existing og image>"`.
- Test: extend the existing calendar tests (`tests/`, search for `renderCalendarPage`) with one online and one unknown-mode row. Validate one live page in Google's Rich Results Test after deploy.
- **Why first:** the calendar is the top acquisition page (15 of 50 tracked visits came through its CTA), and Event rich results put dated rows directly in search results.

**2. Unique data block on every county guide, plus a noindex rule for empty ones.** File: `scripts/build_public_guides.py`, `county_page()` (around line 759) and its `head()` call.
- Add a "This county now" box: next sale date (from the calendar JSON the build already can read, or left to the Pages Function pattern if data must not be committed), listing count per ledger, links to `/tax-sale-calendar/<st>` and `/listings/<st>`, and the official office link.
- **The repo rule that dated data never enters the public repository** (see the comment in `build_public_guides.py` line 1640) means this box should be filled by a Pages Function, `functions/guides/[[path]].js`, mirroring `functions/tax-sale-calendar/[[path]].js` and reusing `CAL_URL`. Anything unexpected returns the static page unchanged, the same pattern.
- In `head()`, emit `<meta name="robots" content="noindex,follow">` for county pages with zero county-verified answers (`county_has_verified(cdata)` already exists). Keep them in navigation, and drop them from `sitemap()`.
- Test: `tests/python` guide-builder tests. Check that the noindexed set equals pages where `county_has_verified` is false.

**3. Server-render the listings counts and examples.** New file: `functions/listings/[[path]].js`, plus a small renderer in `functions-lib/listings.mjs`, following the calendar Function exactly.
- Fetch the published listings JSON that `listings/listings.js` already reads.
- Replace "Loading listings…" with the count per ledger, 3–5 example rows (the same fields the JS shows anonymously) and "Lists checked <date>".
- The JavaScript keeps working on top.
- Add `ItemList` JSON-LD for the examples.
- Also consolidate `/listings/sale-calendar` onto `/tax-sale-calendar/`: set its canonical to `/tax-sale-calendar/` in `scripts/build_public_listings_pages.py`, or 301 it in `_redirects`.

**4. Learn lesson titles, H1s and descriptions.** File: `scripts/build_public_guides.py`, `lesson_page()` (line 1316).
- Titles become search-shaped and unique, for example:
  - "How to find over-the-counter tax land (Available: Find it) – TAXACQ Learn";
  - "How to buy at a tax deed auction – TAXACQ Learn";
  - "Tax lien certificate risks – TAXACQ Learn".
  A per-lesson `seo_title` in `learn.json` is cleanest; fall back to the current pattern.
- H1 becomes `<course>: <lesson>`, not the bare "Find it".
- `desc` becomes the first two sentences, 120–160 characters, instead of `first_sentence()`, which yields 27-character descriptions.
- Add links to `/tax-sale-calendar/` and the lesson's state `/listings/<st>`.

**5. Metadata hygiene batch:**
- **(a)** `scripts/build_public_guides.py` line ~810, the state guide description. Pluralize, and when `len(counties) == 0` say "statewide rules, sale types and official sources" instead of "0 county guides".
- **(b)** The 9 legal pages, in `public/*.html` (the repo-root copies are mirrored): change the `legal-nav` hrefs from `terms.html` to `/terms`, and so on.
- **(c)** Sitemap: give `/tax-sale-calendar/*` and `/listings/*` a `<lastmod>` equal to the publish date. In the job that publishes `calendar-v1.json` (`scripts/publish_public_listings.py`), or by dropping `lastmod` for those entries rather than leaving a stale one. The sitemap is root-only (`sitemap.xml`), written by `sitemap()` in `build_public_guides.py` (line ~1852).
- **(d)** Add `Disallow: /cdn-cgi/` to `robots.txt` (root-only file).

### Next: needs the owner's yes (home or app template)

6. State app pages `/fl` … `/wi` (`scripts/build_state_page.py`, `index.html`):
   - a real H1 ("Florida tax sale properties");
   - descriptions trimmed to about 155 characters;
   - consider `canonical` → `/listings/<st>` or `/guides/<st>/` if GSC shows them competing.
7. Home page:
   - H1 text (it can stay visually the brand, with a visually-hidden descriptive H1);
   - `sameAs` in the Organization JSON-LD;
   - `.html` links in the footer.
8. `app.js` caching and size (hash plus immutable caching; lazy-load map code).
9. Make the "Start here" class public. Locked classes cannot rank. One free public course is the best long-tail asset the site has, and it feeds the enrollment goal. This is a product and policy decision.

### Later

10. hreflang on state and county guides once Spanish covers them.
11. State-specific `og:image` cards for calendar and guide pages (Pinterest).
12. A typical-sale-month line on calendar states with 0 upcoming dates. Only where a guide answer supports the month.

---

## 10. What to measure after the fixes

- GSC → Performance, filtered to pages containing `/tax-sale-calendar/` and `/guides/`. Track impressions, clicks and queries weekly.
- GSC → Enhancements → **Events** (appears once Google picks up the markup): valid versus invalid items.
- GSC → Pages → "Duplicate, Google chose different canonical" count for `/guides/`. It should fall after fix #2.
- `ref_visits`: the `calendar` and `listings-*` sign-up CTA refs are on-site conversion clicks, not traffic sources (see the growth plan). Watch their weekly count as the SEO outcome proxy until GSC numbers are pulled.
