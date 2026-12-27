// ==================== Terrain look: living map & time (2026-10-25) ====================
// One of the two trial List experiences behind the header "Look" switch
// (app.js installLookSwitch). It draws the rows the List just filtered (the
// tdw:rendered payload) into #xpStage as a light survey sheet:
//   AUCTIONS     - driven by TIME: a sale-day scrubber (next 45 days, rings
//                  sized by how many lots sell that day, earlier / later /
//                  undated at the ends). A day drops its lots as pins on a
//                  decorative plat and as cards. A pin is placed only from a
//                  row's own latitude / longitude; a lot without them says
//                  "Not yet geocoded" and gets no pin.
//   AVAILABLE    - about PLACE: one story per county (its name as the head,
//                  its cards in a snapping rail; per-county counts live only
//                  in the app's shared "Now showing" bar), each card with the app's own imagery
//                  ladder and the acquisition path as a trail of waypoints
//                  (verified steps only; otherwise "Not yet verified").
//   LIENS        - no map (a certificate is not land): tax years as strata;
//                  a stratum opens to survey tags that flip to the facts the
//                  source published.
// Every label and figure comes from the app's own helpers (detail.api), so
// nothing here names or computes a figure. Opening a record always calls the
// app's real property page (api.openDetail).
// No imports, same-origin only. Draws only while
// window.__tdwExperience.name === "terrain".

const NAME = "terrain";
const PAGE = 48;            // auction lots per day, first draw / per "Show more"
const STORY_PAGE = 6;       // county stories whose cards draw at once (later ones fill in on scroll)
const STORY_CARDS = 8;      // cards per story at first (6 x 8 = 48)
const STORY_MORE = 16;
const TAG_PAGE = 24;        // certificate tags per open stratum
const WINDOW_DAYS = 45;

const S = {
  scene: "",
  auction: { day: null, sel: null, limit: {}, dayKey: "" },
  laft: { cards: {}, groups: null },
  certificate: { open: new Set(), flipped: new Set(), limit: {}, justOpened: null, inited: false }
};
let LAST = null;            // last payload drawn
let BY_ID = new Map();      // id -> row, for the rows on screen
let BOUND = false;

const reduced = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
const isNum = v => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
const hasCoords = p => isNum(p.latitude) && isNum(p.longitude) && !(Number(p.latitude) === 0 && Number(p.longitude) === 0);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function todayUTC() { const t = new Date(); return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()); }
function saleDayOffset(p) {
  const s = String(p.sale_date || "").slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - todayUTC()) / 86400000);
}
function bucketOf(p) {
  const d = saleDayOffset(p);
  if (d === null) return "undated";
  if (d < 0) return "past";
  if (d >= WINDOW_DAYS) return "later";
  return "d" + d;
}
function dayDate(i) { return new Date(todayUTC() + i * 86400000); }
function urgency(i) { return i === 0 ? "u-today" : i <= 3 ? "u-near" : i <= 14 ? "u-mid" : "u-far"; }

// ---------- stage lifecycle ----------
function stageEl() { return document.getElementById("xpStage"); }
function active() { const x = window.__tdwExperience; return !!(x && x.name === NAME); }
function teardown() {
  removePanel();
  const stage = stageEl();
  if (STORY_IO) { STORY_IO.disconnect(); STORY_IO = null; }
  if (stage && stage.dataset.xp === NAME) { stage.innerHTML = ""; delete stage.dataset.xp; }
  if (document.documentElement.dataset.experienceReady === NAME) delete document.documentElement.dataset.experienceReady;
}

function draw(detail, opts) {
  if (!active()) { teardown(); return; }
  const d = detail || window.__tdwLastRender;
  const stage = stageEl();
  if (!d || !stage) return;
  const api = d.api || (window.__tdwExperience && window.__tdwExperience.api);
  if (!api) return;
  LAST = d;
  S.width = stage.clientWidth || 0;
  const rows = Array.isArray(d.rows) ? d.rows : [];
  if (!rows.length) {
    // Nothing to draw: give the List back its own empty state, which says
    // WHICH zero this is (loading, withheld, no inventory, failed read).
    teardown();
    return;
  }
  const ledger = d.ledger === "laft" || d.ledger === "certificate" ? d.ledger : "auction";
  const enter = S.scene !== ledger;
  S.scene = ledger;
  BY_ID = new Map();

  // Keep horizontal scroll positions across a redraw.
  const keep = {};
  stage.querySelectorAll("[data-xt-keep]").forEach(el => { keep[el.dataset.xtKeep] = el.scrollLeft; });

  let html;
  if (ledger === "auction") html = auctionView(rows, api, enter, opts);
  else if (ledger === "laft") html = availableView(rows, api, enter);
  else html = liensView(rows, api, enter);

  stage.dataset.xp = NAME;
  stage.innerHTML = html;
  stage.querySelectorAll("[data-xt-keep]").forEach(el => {
    if (keep[el.dataset.xtKeep] !== undefined) el.scrollLeft = keep[el.dataset.xtKeep];
  });
  if (ledger === "auction" && (enter || (opts && opts.centerDay))) centerSelectedDay(stage);
  try { api.hydrateVisuals(stage); } catch {}
  bind(stage);
  if (ledger === "laft") watchLazyStories(stage);
  else if (STORY_IO) { STORY_IO.disconnect(); STORY_IO = null; }
  // The app's shared "Now showing" county bar follows the data-county-head
  // marks; called on every ledger so it hides where there are none.
  if (typeof api.installCountyNowBar === "function") {
    try { api.installCountyNowBar(stage, ledger === "laft" ? { beforeJump: head => fillStoriesBefore(stage, head) } : undefined); } catch {}
  }
  document.documentElement.dataset.experienceReady = NAME;
  fillPanelSoon();
}

// ---------- shared bits ----------
function stakeSvg() {
  return `<svg class="xt-stake" viewBox="0 0 16 26" aria-hidden="true"><rect x="1" y="2" width="3.5" height="23" rx="1.5" fill="#A4512A"/><path d="M4.5 3h10l-3 4 3 4h-10z" fill="#7E3B1C"/></svg>`;
}
function watchBtn(p, api) {
  const on = !!api.isWatched(p.id);
  return `<button type="button" class="xt-btn xt-btn-quiet${on ? " on" : ""}" data-action="bidlist" data-pid="${api.esc(p.id)}" aria-pressed="${on}">` +
    `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>` +
    `${on ? "Saved" : "Save"}</button>` +
    (api.compareBtn ? api.compareBtn(p, "xt-btn xt-btn-quiet") : "");
}
function openBtn(p, api, cls) {
  return `<button type="button" class="xt-btn ${cls || "xt-btn-primary"}" data-xt="open" data-pid="${api.esc(p.id)}">How to buy<span aria-hidden="true">→</span></button>`;   // owner 2026-11-22: opens the Guided checklist
}
// Owner, 2026-11-11: "get as close to the listing as possible ... purchase in
// the less clicks as possible". A row that carries the source's own page for
// this property gets that page one tap from the list. Rows with only a list
// page get no button here: the record says what to look for there.
function listingBtn(p, api) {
  const s = api.recordSourceLink ? api.recordSourceLink(p) : null;
  if (!s || s.scope !== "property") return "";
  return `<a class="xt-btn xt-btn-quiet xt-listing" href="${api.esc(s.href)}" target="_blank" rel="noopener" data-auction-link="property" data-xt-listing>Open listing<span aria-hidden="true">↗</span></a>`;
}
// Card title (investor sprint, owner 2026-11-12): the street address, or
// "Parcel <number>" with "<County>, <ST>" under it - never the legal
// description, never the parcel twice (api.cardTitle, escaped HTML).
function titleOf(p, api) {
  if (typeof api.cardTitle === "function") return api.cardTitle(p);
  const a = api.realAddress(p);
  return a ? { html: api.esc(a), sub: "", parcelTitle: false } : { html: api.lotTitle(p), sub: "", parcelTitle: true };
}
function titleHtml(p, api) { return titleOf(p, api).html; }
function titleBlock(p, api, tag) {
  const t = titleOf(p, api);
  return `<${tag} class="xt-lot-t${t.parcelTitle ? " xt-lot-t-parcel" : ""}">${t.html}</${tag}>${t.sub ? `<div class="xt-lot-where">${t.sub}</div>` : ""}`;
}
// Lot size on the card (owner, 2026-11-25): app.js's own rule (source acreage,
// else the stored lot area); a record with neither shows no line.
function sizeLine(p, api) {
  const s = typeof api.cardLotSize === "function" ? api.cardLotSize(p) : "";
  return s ? `<div class="xt-size"><span class="xt-size-l">Lot size</span> ${api.esc(s)}</div>` : "";
}
function idRow(p, api) {
  const parts = [];
  const parcel = api.parcelOf(p);
  // A card titled "Parcel <number>" does not repeat it here.
  if (!titleOf(p, api).parcelTitle && parcel && String(parcel).trim()) parts.push(`Parcel # ${api.esc(parcel)}`);
  // The case number is not on the card face (owner, 2026-11-25); the full
  // record shows it.
  return parts.join(" · ");
}
// The county value under its plain name, with what it is one tap away.
function valueLabelHtml(pf, api) {
  const raw = pf.valueLabel || "County value";
  const pl = typeof api.plainValueLabel === "function" ? api.plainValueLabel(raw) : { label: raw, note: "" };
  const info = pl.note && typeof api.infoBubbleHtml === "function"
    ? `<span class="xt-val-info">${api.infoBubbleHtml("i", api.esc(pl.note), { dataAttr: `aria-label="What ${api.esc(pl.label)} means"` })}</span>` : "";
  return `<span class="xt-lbl">${api.esc(pl.label)}</span>${info}`;
}
// The ledger name, the state and the view count live in the List's own title
// (#listCount); a stage head carries only what that title does not.
function heads(api, ledger, title, sub, extra) {
  return `<header class="xt-head xt-glass">
    <h2 class="xt-h1">${title}</h2>
    ${sub ? `<p class="xt-sub">${sub}</p>` : ""}
    ${extra || ""}
  </header>`;
}
function n(x) { return Number(x).toLocaleString("en-US"); }

// Decorative plat: blocks, lots, roads, water, contours. Drawn once and
// cached; it is the ground under the pins, never a map of where they are.
let PLAT_SVG = "";
function platSvg() {
  if (PLAT_SVG) return PLAT_SVG;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const W = 1000, H = 800;
  let blocks = "";
  for (let gy = 0; gy < 7; gy++) {
    for (let gx = 0; gx < 9; gx++) {
      if (rnd() < 0.16) continue;
      const x = 18 + gx * 112 + (gy % 2 ? 20 : 0), y = 14 + gy * 116;
      const w = 84 + rnd() * 12, h = 88 + rnd() * 10;
      const lots = 3 + Math.floor(rnd() * 3);
      let l = "";
      for (let k = 1; k < lots; k++) l += `<line x1="${(x + (w * k) / lots).toFixed(1)}" y1="${y}" x2="${(x + (w * k) / lots).toFixed(1)}" y2="${(y + h).toFixed(1)}"/>`;
      l += `<line x1="${x}" y1="${(y + h / 2).toFixed(1)}" x2="${(x + w).toFixed(1)}" y2="${(y + h / 2).toFixed(1)}"/>`;
      const rot = gx > 5 && gy < 3 ? ` transform="rotate(-9 ${x + w / 2} ${y + h / 2})"` : "";
      blocks += `<g class="xt-blk" style="--b:${(gx + gy) * 28}ms"${rot}><rect x="${x}" y="${y}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2"/>${l}</g>`;
    }
  }
  let contours = "";
  for (let i = 0; i < 6; i++) {
    const cy = 120 + i * 120, a = 26 + rnd() * 30;
    contours += `<path class="xt-draw" pathLength="1" d="M-20 ${cy} C 180 ${(cy - a).toFixed(0)}, 330 ${(cy + a).toFixed(0)}, 520 ${cy} S 860 ${(cy - a).toFixed(0)}, 1030 ${(cy + 10).toFixed(0)}" style="--dl:${200 + i * 70}ms"/>`;
  }
  PLAT_SVG = `<svg class="xt-plat-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <defs><pattern id="xtWet" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#E4ECE6"/><line x1="0" y1="0" x2="0" y2="7" stroke="#CFDDD3" stroke-width="2.2"/></pattern></defs>
    <rect width="${W}" height="${H}" fill="#F1ECE2"/>
    <g class="xt-contours">${contours}</g>
    <g class="xt-blocks">${blocks}</g>
    <path class="xt-water" d="M760 520 C 820 470, 940 480, 980 540 S 960 690, 860 700 S 700 640, 760 520 Z" fill="url(#xtWet)" stroke="#B9CDBF" stroke-width="1.5"/>
    <path class="xt-river xt-draw" pathLength="1" d="M-10 690 C 160 640, 260 720, 420 660 S 640 560, 770 600" style="--dl:120ms"/>
    <g class="xt-roads">
      <path class="xt-draw" pathLength="1" d="M0 360 C 240 330, 520 400, 1000 340" style="--dl:60ms"/>
      <path class="xt-draw" pathLength="1" d="M430 0 C 410 260, 470 520, 440 800" style="--dl:160ms"/>
      <path class="xt-draw" pathLength="1" d="M0 120 L 1000 170" style="--dl:260ms"/>
    </g>
    <text class="xt-plat-lbl" x="130" y="350">sale-day plat</text>
    <text class="xt-plat-lbl xt-plat-w" x="808" y="610">lake</text>
  </svg>`;
  return PLAT_SVG;
}

// ---------- AUCTIONS: time ----------
function auctionView(rows, api, enter, opts) {
  const A = S.auction;
  const buckets = new Map();
  for (const p of rows) {
    const k = bucketOf(p);
    let b = buckets.get(k);
    if (!b) { b = []; buckets.set(k, b); }
    b.push(p);
  }
  // Keep the selected day when it still has lots; otherwise the first day
  // with sales from today on, then later / undated / earlier.
  if (!A.day || !buckets.has(A.day)) {
    let pick = null;
    for (let i = 0; i < WINDOW_DAYS && !pick; i++) if (buckets.has("d" + i)) pick = "d" + i;
    pick = pick || ["later", "undated", "past"].find(k => buckets.has(k)) || "d0";
    A.day = pick; A.sel = null;
  }
  const dayEnter = enter || A.dayKey !== A.day;
  A.dayKey = A.day;

  let max = 1;
  buckets.forEach((v, k) => { if (k.charAt(0) === "d") max = Math.max(max, v.length); });
  let inWindow = 0;
  for (let i = 0; i < WINDOW_DAYS; i++) inWindow += (buckets.get("d" + i) || []).length;

  const cols = [];
  const endCol = (k, label, sub) => {
    const c = (buckets.get(k) || []).length;
    if (!c) return "";
    const on = A.day === k;
    return `<button type="button" class="xt-col xt-col-end${on ? " on" : ""}" data-xt="day" data-day="${k}" aria-pressed="${on}" aria-label="${api.esc(label + ", " + c + (c === 1 ? " lot" : " lots"))}">
      ${on ? `<span class="xt-handle"></span>${stakeSvg()}` : ""}<span class="xt-end-n">${n(c)}</span><span class="xt-colwk">${api.esc(label)}</span><span class="xt-end-sub">${api.esc(sub)}</span></button>`;
  };
  cols.push(endCol("past", "Earlier", "past dates"));
  for (let i = 0; i < WINDOW_DAYS; i++) {
    const dt = dayDate(i), k = "d" + i, c = (buckets.get(k) || []).length, on = A.day === k;
    const size = c ? Math.round(12 + 22 * Math.sqrt(c / max)) : 0;
    const monthStart = dt.getUTCDate() === 1 || i === 0;
    cols.push(`<button type="button" class="xt-col ${urgency(i)}${on ? " on" : ""}${c ? " has" : ""}" data-xt="day" data-day="${k}" aria-pressed="${on}" aria-label="${api.esc(MON[dt.getUTCMonth()] + " " + dt.getUTCDate() + (i === 0 ? ", today" : "") + ", " + (c ? c + (c === 1 ? " lot" : " lots") : "no sales"))}" style="--i:${i}">
      ${monthStart ? `<span class="xt-month">${i === 0 ? "Today" : MON[dt.getUTCMonth()]}</span>` : ""}
      ${on ? `<span class="xt-handle"></span>${stakeSvg()}` : ""}
      ${c ? `<span class="xt-ring" style="--s:${size}px"></span>` : `<span class="xt-tick"></span>`}
      <span class="xt-colnum">${dt.getUTCDate()}</span><span class="xt-colwk">${WK[dt.getUTCDay()]}</span></button>`);
  }
  cols.push(endCol("later", "Later", "after 45 days"));
  cols.push(endCol("undated", "No date", "not scheduled"));

  // Banner for the chosen day.
  const list = buckets.get(A.day) || [];
  let big, sub;
  if (A.day.charAt(0) === "d") {
    const i = Number(A.day.slice(1)), dt = dayDate(i);
    big = `${MON[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
    sub = `${WEEKDAY[dt.getUTCDay()]} · ${i === 0 ? "today" : i === 1 ? "tomorrow" : "in " + i + " days"}`;
  } else if (A.day === "past") { big = "Earlier"; sub = "Sale dates that have passed · results only as published"; }
  else if (A.day === "later") { big = "Later"; sub = "Sales more than 45 days out"; }
  else { big = "No date"; sub = "Sale date not scheduled by the source"; }

  const limit = A.limit[A.day] || PAGE;
  const shown = list.slice(0, limit);
  shown.forEach(p => BY_ID.set(String(p.id), p));

  // Pins: real coordinates only, fitted into the plat box.
  const wide = S.width >= 760; // the CSS switches to two columns at the same container width
  const ar = wide ? 1.05 : 1.3; // width / height, matches the CSS aspect-ratio
  const geo = shown.filter(hasCoords);
  let pins = "";
  if (geo.length) {
    const lat0 = geo.reduce((a, p) => a + Number(p.latitude), 0) / geo.length;
    const k = Math.cos((lat0 * Math.PI) / 180);
    const xs = geo.map(p => Number(p.longitude) * k), ys = geo.map(p => -Number(p.latitude));
    let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const minSpan = 0.04;
    if (x1 - x0 < minSpan) { const c = (x0 + x1) / 2; x0 = c - minSpan / 2; x1 = c + minSpan / 2; }
    if (y1 - y0 < minSpan) { const c = (y0 + y1) / 2; y0 = c - minSpan / 2; y1 = c + minSpan / 2; }
    const W = ar * 100, H = 100, pad = 0.14;
    const sc = Math.min((W * (1 - 2 * pad)) / (x1 - x0), (H * (1 - 2 * pad)) / (y1 - y0));
    const ox = (W - (x1 - x0) * sc) / 2, oy = (H - (y1 - y0) * sc) / 2;
    const urg = A.day.charAt(0) === "d" ? urgency(Number(A.day.slice(1))) : "u-far";
    const caps = geo.length <= 5;
    pins = geo.map((p, idx) => {
      const left = ((ox + (xs[idx] - x0) * sc) / W) * 100;
      const top = ((oy + (ys[idx] - y0) * sc) / H) * 100;
      const amt = api.amountShort(p);
      const sel = A.sel === String(p.id);
      return `<button type="button" class="xt-pin ${urg}${sel ? " sel" : ""}${caps ? " cap" : ""}" data-xt="pin" data-pid="${api.esc(p.id)}" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%;--k:${Math.min(idx, 12)}" aria-label="${api.esc(p.county + ", " + (api.realAddress(p) || "parcel " + (api.parcelOf(p) || "not published")) + ", " + amt.label + " " + amt.text)}">
        <span class="xt-pin-pulse"></span><span class="xt-pin-body"><span class="xt-drop"></span><span class="xt-drop-dot"></span></span>
        <span class="xt-cap"><span class="k">${api.esc(amt.label)}</span><span class="v">${api.esc(amt.text)}</span></span></button>`;
    }).join("");
  }
  const noGeo = shown.length - geo.length;
  // Only the absence is worth a line; with no pin at all the plat's own
  // overlay already says "Not yet geocoded".
  const platNote = geo.length && noGeo ? `${n(noGeo)} not yet geocoded` : "";

  const cards = shown.map((p, i) => auctionCard(p, api, i)).join("");
  const more = list.length > shown.length
    ? `<button type="button" class="xt-more" data-xt="more-day">Show ${n(Math.min(PAGE, list.length - shown.length))} more · ${n(list.length - shown.length)} left this day</button>` : "";

  return `<div class="xp-terrain xt-auction${enter ? " xt-enter" : ""}" data-ledger="auction">
    <div class="xt-grain" aria-hidden="true"></div>
    ${heads(api, "auction", `<span class="xt-banner${dayEnter ? " xt-swap" : ""}"><span class="xt-date">${api.esc(big)}</span><span class="xt-date-sub">${api.esc(sub)}</span></span>`, "", `<div class="xt-count${dayEnter ? " xt-swap" : ""}"><span class="xt-count-n">${n(list.length)}</span><span class="xt-count-l">${list.length === 1 ? "lot" : "lots"}</span></div>`)}
    <section class="xt-scrub xt-glass" aria-label="Sale days">
      <div class="xt-scrub-top"><span class="xt-scrub-k">${stakeSvg()}Next 45 days</span>${inWindow !== rows.length ? `<span class="xt-scrub-total">${n(inWindow)} in window</span>` : ""}</div>
      <div class="xt-ruler" data-xt-keep="ruler" role="group" aria-label="Pick a sale day">${cols.join("")}</div>
    </section>
    <div class="xt-day${dayEnter ? " xt-day-enter" : ""}">
      <div class="xt-plat-wrap xt-glass" data-xt-ping>
        <div class="xt-plat" style="--ar:${ar}">${platSvg()}<div class="xt-pins">${pins}</div>
          ${geo.length ? "" : `<div class="xt-plat-empty"><span>Not yet geocoded</span></div>`}
        </div>
        ${platNote ? `<p class="xt-plat-note">${api.esc(platNote)}</p>` : ""}
      </div>
      <div class="xt-lots-col">
        <ol class="xt-lots" aria-label="Lots on this day">${cards}</ol>
        ${more}
      </div>
    </div>
  </div>`;
}

function auctionCard(p, api, i) {
  const pf = api.previewFacts(p);
  const amt = api.amountShort(p);
  const sel = S.auction.sel === String(p.id);
  const gaps = (api.dataGaps(p) || []).slice(0, 3);
  // A gap listed under "Not on file" is not repeated as a chip.
  const floodGap = gaps.some(g => /flood/i.test(g));
  const geoGap = gaps.some(g => /geocod/i.test(g));
  const flood = pf.flood && !floodGap ? pf.flood.text : null;
  return `<li class="xt-lot${sel ? " sel" : ""}" data-xt="lot" data-pid="${api.esc(p.id)}" data-xt-ping style="--r:${Math.min(i, 10)}">
    <div class="xt-lot-k">${api.cardKickerHtml(p, { singleLedger: true, singleState: true, plain: true })}</div>
    ${titleBlock(p, api, "h3")}
    <div class="xt-ids">${idRow(p, api)}</div>${sizeLine(p, api)}
    <div class="xt-figs">
      <div class="xt-fig xt-fig-main"><span class="xt-lbl">${api.esc(amt.label)}</span><span class="xt-num${amt.state === "not_published" ? " np" : ""}">${api.esc(amt.text)}</span></div>
      <div class="xt-fig">${valueLabelHtml(pf, api)}<span class="xt-num xt-num-s${pf.value ? "" : " np"}">${api.esc(pf.value || "Not published")}</span>${pf.value ? `<span class="xt-fig-note">Not a sale price</span>` : ""}</div>
    </div>
    ${typeof api.mrvHtml === "function" ? api.mrvHtml(p, "xt-mrv") : ""}
    ${typeof api.areaValueHtml === "function" ? api.areaValueHtml(p, "xt-area") : ""}
    <div class="xt-facts">
      ${hasCoords(p) || !geoGap ? `<span class="xt-fact${hasCoords(p) ? " on" : ""}"><i></i>${hasCoords(p) ? "Pinned on the plat" : "Not yet geocoded"}</span>` : ""}
      ${flood ? `<span class="xt-fact"><b>Flood</b> ${api.esc(flood)}</span>` : ""}
    </div>
    ${gaps.length ? `<p class="xt-gaps"><b>Not on file:</b> ${gaps.map(g => api.esc(g)).join(" · ")}</p>` : ""}
    <div class="xt-actions">${openBtn(p, api)}${watchBtn(p, api)}</div>
  </li>`;
}

function centerSelectedDay(stage) {
  const ruler = stage.querySelector(".xt-ruler");
  const on = ruler && ruler.querySelector(".xt-col.on");
  if (!ruler || !on) return;
  requestAnimationFrame(() => {
    const target = on.offsetLeft - ruler.clientWidth / 2 + on.offsetWidth / 2;
    ruler.scrollLeft = Math.max(0, target);
  });
}

// ---------- AVAILABLE: place ----------
// One story per county. The county's name is the story head (marked
// data-county-head for the app's shared "Now showing" bar, which is the one
// place a per-county count appears); the ledger, the state, the program and
// the view count live in the List's own title, so nothing here repeats them.
// Every county head is drawn at once so the bar can reach any county; a
// story's cards are drawn eagerly for the first STORY_PAGE counties and
// filled in as each later story nears the viewport.
const LIST_CTX = { inGroup: true, singleLedger: true, singleState: true, plain: true };
let STORY_IO = null;

function storyLimit(g, si) {
  const L = S.laft;
  if (L.cards[g.county] !== undefined) return L.cards[g.county];
  return si < STORY_PAGE ? STORY_CARDS : 0;
}

// A county-wide way in shared by every drawn card moves up to the story head
// (once), unless it is a path published for one parcel.
function storyTrail(g, api) {
  if (g.rows.length < 2) return "";
  let html = null;
  for (const p of g.rows.slice(0, STORY_CARDS)) {
    const t = trailInfo(p, api);
    if (!t.hoistable) return "";
    if (html === null) html = t.html;
    else if (t.html !== html) return "";
  }
  return html || "";
}

// Under a county's name (owner 2026-11-10): one link to the Buyer's Guide for
// that county instead of the "How to acquire" steps. The steps stay on the
// property page and in the guide itself. A viewer without the guide keeps
// the steps here, so the county's process is never left unreachable.
function storyHeadTrail(g, api, name) {
  if (typeof api.guideAccess === "function" && api.guideAccess()) {
    return `<div class="xt-story-trail xt-story-guide"><button type="button" class="xt-guide-link" data-action="buyersguide" data-county="${api.esc(g.county)}" data-guide-ledger="AVAILABLE">How to acquire in ${api.esc(name)}: Buyer's Guide →</button></div>`;
  }
  return g.headTrail ? `<div class="xt-story-trail">${g.headTrail}</div>` : "";
}

function storyCardsHtml(g, api, lim) {
  const shown = g.rows.slice(0, lim);
  shown.forEach(p => BY_ID.set(String(p.id), p));
  const cards = shown.map((p, i) => availableCard(p, api, i, g.headTrail)).join("");
  const left = g.rows.length - shown.length;
  const more = left > 0 && lim > 0
    ? `<button type="button" class="xt-rail-more" data-xt="more-story" data-county="${api.esc(g.county)}"><span class="xt-rail-more-n">+${n(Math.min(STORY_MORE, left))}</span><span>Show more in ${api.esc(g.county)}</span></button>` : "";
  return cards + more;
}

function availableView(rows, api, enter) {
  const groups = [];
  const index = new Map();
  for (const p of rows) {
    const key = String(p.county || "");
    let g = index.get(key);
    if (!g) { g = { county: key, rows: [] }; index.set(key, g); groups.push(g); }
    g.rows.push(p);
  }
  S.laft.groups = index;
  const unit = api.unitWord ? api.unitWord() : "County";
  // An independent city stored as its own unit is never "<city> County" (audit F35).
  const unitName = c => (api.unitLabel ? api.unitLabel(c) : (/\bcity$/i.test(String(c || "")) ? String(c) : `${c} ${unit}`));

  const stories = groups.map((g, si) => {
    g.headTrail = storyTrail(g, api);
    const lim = storyLimit(g, si);
    const name = unitName(g.county);
    const rail = lim > 0
      ? `<div class="xt-rail" data-xt-keep="rail-${api.esc(g.county)}" role="list">${storyCardsHtml(g, api, lim)}</div>`
      : `<div class="xt-rail xt-rail-lazy" data-xt-keep="rail-${api.esc(g.county)}" data-xt-lazy="${api.esc(g.county)}" role="list" aria-busy="true"></div>`;
    return `<section class="xt-story" id="xtStory${si}" data-n="${Math.min(g.rows.length, 4)}" style="--s:${Math.min(si, 6)}" aria-label="${api.esc(name)}">
      <div class="xt-story-head xt-glass" data-county-head="${api.esc(g.county)}">
        <svg class="xt-story-contour" viewBox="0 0 400 160" preserveAspectRatio="none" aria-hidden="true">
          <path class="xt-draw" pathLength="1" d="M-10 130 C 80 90, 160 150, 260 100 S 380 40, 420 70"/>
          <path class="xt-draw" pathLength="1" d="M-10 100 C 90 60, 170 120, 270 70 S 380 10, 420 40" style="--dl:120ms"/>
          <path class="xt-draw" pathLength="1" d="M-10 70 C 100 30, 180 90, 280 40 S 380 -10, 420 10" style="--dl:240ms"/>
        </svg>
        <span class="xt-locator county-locator minimap minimap-county" data-county="${api.esc(g.county)}" data-frame="state" aria-hidden="true"></span>
        <h3 class="xt-story-t">${api.esc(name)}</h3>
        ${storyHeadTrail(g, api, name)}
      </div>
      ${rail}
    </section>`;
  }).join("");

  return `<div class="xp-terrain xt-laft${enter ? " xt-enter" : ""}" data-ledger="laft">
    <div class="xt-grain" aria-hidden="true"></div>
    <div class="xt-stories">${stories}</div>
  </div>`;
}

// Fill a lazily drawn story in place (no full redraw, so nothing above moves).
function fillStory(stage, rail) {
  const county = rail.dataset.xtLazy;
  const g = S.laft.groups && S.laft.groups.get(county);
  const api = (LAST && LAST.api) || (window.__tdwExperience && window.__tdwExperience.api);
  if (!g || !api) return;
  S.laft.cards[county] = STORY_CARDS;
  rail.innerHTML = storyCardsHtml(g, api, STORY_CARDS);
  rail.classList.remove("xt-rail-lazy");
  rail.removeAttribute("data-xt-lazy");
  rail.removeAttribute("aria-busy");
  try { api.hydrateVisuals(rail); } catch {}
}

// The county bar's jump: fill every lazy story that sits above the target
// head, so its real height is in place before the jump measures (audit F48).
function fillStoriesBefore(stage, head) {
  const lazy = stage.querySelectorAll(".xt-rail-lazy[data-xt-lazy]");
  // Also the target's own cards and the next stories after it (2026-11-12):
  // a county grid is taller than the old one-row rail, and a page still short
  // of the target's rows clamped the jump above the head.
  let after = 0;
  lazy.forEach(rail => {
    if (!(rail.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING) && ++after > 3) return;
    if (STORY_IO) STORY_IO.unobserve(rail);
    fillStory(stage, rail);
  });
}

function watchLazyStories(stage) {
  if (STORY_IO) { STORY_IO.disconnect(); STORY_IO = null; }
  const lazy = stage.querySelectorAll(".xt-rail-lazy[data-xt-lazy]");
  if (!lazy.length) return;
  if (typeof IntersectionObserver !== "function") { lazy.forEach(r => fillStory(stage, r)); return; }
  STORY_IO = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      STORY_IO.unobserve(en.target);
      fillStory(stage, en.target);
    });
  }, { rootMargin: "600px 0px" });
  lazy.forEach(r => STORY_IO.observe(r));
}

function availableCard(p, api, i, headTrail) {
  const pf = api.previewFacts(p);
  const amt = api.amountShort(p);
  let note = "";
  try { note = api.amountInfo(p).note || ""; } catch {}
  // compact: one label on the picture, its credits behind one (i) (2026-11-12).
  const visual = api.propertyVisual(p, "prop-card-photo xt-visual", { omitCounty: true, compact: true });
  // A county-wide process lives in the Buyer's Guide for that county (the
  // county head links to it); a card repeats it only for a viewer without
  // the guide. A path published for this one parcel always stays on its card.
  const ti = trailInfo(p, api);
  const inGuide = ti.hoistable && typeof api.guideAccess === "function" && api.guideAccess();
  const trail = inGuide ? "" : ti.html;
  return `<article class="xt-acard" role="listitem" data-xt="acard" data-pid="${api.esc(p.id)}" data-xt-ping style="--r:${Math.min(i, 8)}">
    <div class="xt-acard-vis">${visual}</div>
    <div class="xt-acard-body">
      <!-- Simpler card (owner, 2026-11-22): the "Buy directly from the county, no
           auction" line and the "How to buy: ..." stamp are gone from the face
           (an administrator still sees the stamp);
           the address or parcel, case number, figures and buttons stay. The full
           page and the Guided checklist still say how to buy. -->
      ${titleBlock(p, api, "h4")}
      ${(() => { const ids = idRow(p, api); return ids ? `<div class="xt-ids">${ids}</div>` : ""; })()}
      ${sizeLine(p, api)}
      ${cardStampHtml(p, api, !window.__tdwIsAdmin)}
      <div class="xt-figs">
        <div class="xt-fig xt-fig-main"><span class="xt-lbl">${api.esc(amt.label)}</span><span class="xt-num-row"><span class="xt-num${amt.state === "not_published" ? " np" : ""}">${api.esc(amt.text)}</span>${amountNoteHtml(note, api)}</span></div>
        <div class="xt-fig">${valueLabelHtml(pf, api)}<span class="xt-num xt-num-s${pf.value ? "" : " np"}">${api.esc(pf.value || "Not published")}</span></div>
      </div>
      ${typeof api.mrvHtml === "function" ? api.mrvHtml(p, "xt-mrv") : ""}
      ${typeof api.areaValueHtml === "function" ? api.areaValueHtml(p, "xt-area") : ""}
      ${typeof api.cardPlainLinesHtml === "function" ? api.cardPlainLinesHtml(p, "xt-plain", { how: false }) : ""}
      ${headTrail && trail === headTrail ? "" : trail}
      <div class="xt-actions">${openBtn(p, api, "xt-btn-primary xt-sage")}${listingBtn(p, api)}${watchBtn(p, api)}</div>
    </div>
  </article>`;
}

// The card's one status stamp, from the record's own data (api.cardStamp,
// the same decision the Classic card stamps with): Verified path / Dated
// list / Path not yet verified / No longer listed. Shown under the card's
// identifiers, so the two looks never disagree (2026-11-10).
const STAMP_KIND = { "stamp-verified": "verified", "stamp-closed": "closed", "stamp-muted": "muted", "stamp-sold": "closed", "stamp-redeemed": "closed", "stamp-soon": "muted", "stamp-date": "muted" };
// onlyVerified (customers, owner 2026-11-30): the one stamp a customer sees is
// "Verified: property link" - this property's own page at the source.
function cardStampHtml(p, api, onlyVerified) {
  if (typeof api.cardStamp !== "function") return "";
  let st = null;
  try { st = api.cardStamp(p); } catch { st = null; }
  if (!st || !st.label) return "";
  if (onlyVerified && st.key !== "verified" && st.key !== "remnant") return "";
  return `<span class="xt-stamp k-${STAMP_KIND[st.cls] || "muted"}" data-stamp="${api.esc(st.key || "")}"${st.title ? ` title="${api.esc(st.title)}"` : ""}>${api.esc(st.label)}</span>`;
}

// The figure's caveat (amountInfo().note, e.g. "Not the price to buy now:
// the county's total adds ...") is folded, never dropped (2026-11-10): its
// lead clause stays on the card as the disclosure's summary and the full
// sentence opens beneath it. A note with no short lead clause folds under
// "About this figure".
function amountNoteHtml(note, api) {
  const t = String(note || "").trim();
  if (!t) return "";
  const m = /^([^:.;]{4,48})[:;.]\s*(.+)$/s.exec(t);
  const lead = m ? m[1] : "About this figure";
  // Owner 2026-11-10: a "+" beside the price; hovering or pressing it shows
  // the caveat in full (folded, never dropped). The whole sentence stays in
  // the DOM for every card.
  return `<span class="xt-amt-plus"><button type="button" class="xt-amt-btn" aria-expanded="false" aria-label="${api.esc(lead)} - why" title="${api.esc(lead)}">+</button>` +
    `<span class="xt-amt-pop" role="note"><b class="xt-amt-lead">${api.esc(lead)}${m ? ":" : ""}</b>${m ? " " + api.esc(m[2]) : " " + api.esc(t)}</span></span>`;
}

function trailInfo(p, api) {
  const a = api.acquisitionOf(p) || { verified: false, label: "Not yet verified", steps: [] };
  // Owner, 2026-11-30: nothing about "how to buy" on a card unless it is
  // verified - an unverified listing shows no How to acquire box at all (the
  // property page still explains the source's process in full).
  if (!a.verified) return { hoistable: true, html: "" };
  const steps = (a.steps || []).filter(Boolean);
  const nodes = [];
  if (steps.length) {
    steps.slice(0, 4).forEach((s, i) => nodes.push(`<li class="wp"><span class="wp-n">${i + 1}</span><span class="wp-t">${api.esc(s)}</span></li>`));
    if (steps.length > 4) nodes.push(`<li class="wp more"><span class="wp-n">+${steps.length - 4}</span><span class="wp-t">more step${steps.length - 4 === 1 ? "" : "s"} on the record</span></li>`);
  } else {
    nodes.push(`<li class="wp"><span class="wp-n">1</span><span class="wp-t">${api.esc(a.label || "")}${a.typeLabel ? ` · ${api.esc(a.typeLabel)}` : ""}</span></li>`);
  }
  if (a.office) nodes.push(`<li class="wp office"><span class="wp-n" aria-hidden="true">⚑</span><span class="wp-t"><b>Office</b> ${api.esc(a.office)}</span></li>`);
  const obs = a.observedOn && /^\d{4}-\d{2}-\d{2}/.test(String(a.observedOn)) ? String(a.observedOn).slice(0, 10) : "";
  let obsText = "";
  if (obs) { try { obsText = api.fmtDateLong(obs); } catch { obsText = obs; } }
  return { hoistable: a.scope !== "property", html: `<div class="xt-trail verified">
    <div class="xt-trail-k">How to acquire · <span>${api.esc(a.label || "")}</span></div>
    <ol>${nodes.join("")}</ol>
    <div class="xt-trail-f">${a.scope === "property" ? "Published for this parcel" : "County process, not an approval for this parcel"}${obsText ? ` · last verified ${api.esc(obsText)}` : ""}</div>
  </div>` };
}

// ---------- LIENS: strata ----------
function liensView(rows, api, enter) {
  const C = S.certificate;
  const groups = new Map();
  for (const p of rows) {
    let key, label, title, sort;
    if (isNum(p.tax_year)) { key = "t" + p.tax_year; title = String(p.tax_year); label = "Tax year"; sort = Number(p.tax_year); }
    else if (/^\d{4}/.test(String(p.issued_date || ""))) { const y = String(p.issued_date).slice(0, 4); key = "i" + y; title = y; label = "Issued (tax year not published)"; sort = Number(y) - 0.5; }
    else { key = "none"; title = "Year not published"; label = "Neither tax year nor issue date published"; sort = -Infinity; }
    let g = groups.get(key);
    if (!g) { g = { key, title, label, sort, rows: [], counties: new Set() }; groups.set(key, g); }
    g.rows.push(p); g.counties.add(p.county);
  }
  const bands = [...groups.values()].sort((a, b) => b.sort - a.sort);
  if (!C.inited && bands.length) { C.open.add(bands[0].key); C.inited = true; }
  const justOpened = C.justOpened; C.justOpened = null;

  const html = bands.map((b, bi) => {
    const open = C.open.has(b.key);
    const cs = [...b.counties].filter(Boolean);
    const countiesTxt = cs.length <= 3 ? cs.join(", ") : `${cs.slice(0, 2).join(", ")} and ${cs.length - 2} more`;
    let body = "";
    if (open) {
      const lim = C.limit[b.key] || TAG_PAGE;
      const shown = b.rows.slice(0, lim);
      shown.forEach(p => BY_ID.set(String(p.id), p));
      const tags = shown.map((p, i) => tagHtml(p, api, i)).join("");
      const left = b.rows.length - shown.length;
      body = `<div class="xt-band-in${justOpened === b.key ? " xt-unclip" : ""}">
        <div class="xt-tagrow" data-xt-keep="tags-${api.esc(b.key)}">${tags}</div>
        ${left > 0 ? `<button type="button" class="xt-more xt-more-plum" data-xt="more-band" data-band="${api.esc(b.key)}">Show ${n(Math.min(TAG_PAGE, left))} more · ${n(left)} left in this layer</button>` : ""}
        <p class="xt-band-hint">Tap a tag to turn it over to the facts the source published.</p>
      </div>`;
    }
    const sil = Math.min(b.rows.length, 4);
    return `<section class="xt-band${open ? " open" : ""}" style="--d:${bi};--rd:${Math.min(bi, 8) * 70}ms" aria-label="${api.esc(b.title + ", " + b.rows.length + " certificates")}" data-xt-ping>
      <svg class="xt-wave" viewBox="0 0 400 16" preserveAspectRatio="none" aria-hidden="true"><path class="xt-draw" pathLength="1" d="M0 9 C 40 2, 80 14, 130 8 S 220 1, 270 8 S 360 15, 400 6" style="--dl:${200 + Math.min(bi, 8) * 70}ms"/></svg>
      <button type="button" class="xt-band-hd" data-xt="band" data-band="${api.esc(b.key)}" aria-expanded="${open}">
        <span class="xt-band-txt"><span class="xt-yr${b.key === "none" ? " ital" : ""}">${api.esc(b.title)}</span>
          <span class="xt-band-lbl">${api.esc(b.label)}${bands.length > 1 ? ` · ${n(b.rows.length)} certificate${b.rows.length === 1 ? "" : "s"}` : ""}${countiesTxt ? ` · ${api.esc(countiesTxt)}` : ""}</span></span>
        <span class="xt-sil" aria-hidden="true">${"<i></i>".repeat(sil)}<span class="xt-chev">⌄</span></span>
      </button>
      ${body}
    </section>`;
  }).join("");

  return `<div class="xp-terrain xt-liens${enter ? " xt-enter" : ""}" data-ledger="certificate">
    <div class="xt-grain" aria-hidden="true"></div>
    ${bands.length > 1 ? heads(api, "certificate", `${n(bands.length)} layers`, "") : ""}
    <div class="xt-strata">${html}</div>
    <section class="xt-bedrock" aria-label="About these records">
      <div class="xt-ruleline"></div>
      <span class="xt-lbl">Bedrock · what this list never shows</span>
      <p>No accrued interest, value, returns or computed expiry. An expiry appears only when the source publishes it. A certificate that leaves a list is never called sold: redeemed, assigned or expired is shown only when the source says so.</p>
    </section>
  </div>`;
}

function tagHtml(p, api, i) {
  const pf = api.previewFacts(p);
  const amt = api.amountShort(p);
  const flipped = S.certificate.flipped.has(String(p.id));
  const rot = ((i * 37) % 7 - 3) * 0.6;
  let expiry = "Expiry not published";
  if (p.expiration_date && /^\d{4}-\d{2}-\d{2}/.test(String(p.expiration_date))) {
    try { expiry = "Expires " + api.fmtDateLong(String(p.expiration_date).slice(0, 10)).replace(/^[A-Za-z]+, /, ""); } catch { expiry = "Expires " + String(p.expiration_date).slice(0, 10); }
  }
  const certNo = p.certificate_no ? String(p.certificate_no) : "";
  // The exact published figure, as the classic certificate card shows it
  // (fmtMoney); amountShort() rounds to whole dollars, which a lien amount
  // must not be. Its label stays amountShort()'s.
  const amtText = pf.bid || amt.text;
  // The tax year is the band this tag hangs in; it is not repeated here.
  const facts = [[pf.parcelLabel || "Account", pf.parcel || "Not published"]]
    .concat((Array.isArray(pf.more) ? pf.more : []).filter(([k]) => !(k === "Tax year" && isNum(p.tax_year))));
  const srcName = pf.source || api.sourceNameFor(p);
  if (srcName) facts.push(["Source", srcName]); // an unnamed source is not "not published" by the source
  facts.push(["Status", api.officialStatusText(p)]);
  const back = facts.map(([k, v]) => `<span class="xt-bk-row"><span class="xt-lbl">${api.esc(k)}</span><span class="xt-bk-v">${api.esc(v)}</span></span>`).join("");
  return `<div class="xt-tag${flipped ? " flipped" : ""}" style="--rot:${rot.toFixed(1)}deg;--t:${Math.min(i, 10) * 45}ms">
    <button type="button" class="xt-tag-flip" data-xt="flip" data-pid="${api.esc(p.id)}" aria-pressed="${flipped}" data-label="${api.esc("Certificate " + (certNo || "number not published") + ", " + p.county + ", " + amt.label + " " + amtText + ". ")}" aria-label="${api.esc("Certificate " + (certNo || "number not published") + ", " + p.county + ", " + amt.label + " " + amtText + ". " + (flipped ? "Showing published facts; tap to turn back" : "Tap to show published facts"))}">
      <svg class="xt-string" viewBox="0 0 20 34" aria-hidden="true"><path d="M10 0 C 4 10, 16 18, 10 30" fill="none" stroke="#B9A7BA" stroke-width="1.4"/></svg>
      <span class="xt-tag-inner">
        <span class="xt-face front">
          <span class="xt-hole"></span>
          <span class="xt-lbl">Cert</span>
          <span class="xt-tag-id${certNo ? "" : " np"}">${api.esc(certNo || "Not published")}</span>
          <span class="xt-lbl xt-mt">${api.esc(amt.label)}</span>
          <span class="xt-tag-amt${amt.state === "not_published" ? " np" : ""}">${api.esc(amtText)}</span>
          <span class="xt-tag-county">${api.esc(p.county)}</span>
          <span class="xt-tag-exp${p.expiration_date ? "" : " np"}">${api.esc(expiry)}</span>
        </span>
        <span class="xt-face back"><span class="xt-slip">Published facts</span>${back}</span>
      </span>
    </button>
    <div class="xt-tag-actions">${openBtn(p, api, "xt-btn-primary xt-plum xt-btn-s")}${watchBtn(p, api)}</div>
  </div>`;
}

// ---------- interaction ----------
function ping(host, e) {
  if (reduced() || !host || !e || typeof e.clientX !== "number") return;
  const r = host.getBoundingClientRect();
  const s = document.createElement("span");
  s.className = "xt-ping";
  s.style.left = (e.clientX - r.left) + "px";
  s.style.top = (e.clientY - r.top) + "px";
  s.innerHTML = "<i></i><i></i>";
  host.appendChild(s);
  setTimeout(() => s.remove(), 700);
}

function selectLot(stage, pid, fromPin) {
  S.auction.sel = pid;
  stage.querySelectorAll(".xt-pin.sel,.xt-lot.sel").forEach(el => el.classList.remove("sel"));
  const esc = window.CSS && CSS.escape ? CSS.escape(pid) : pid.replace(/"/g, '\\"');
  const pin = stage.querySelector(`.xt-pin[data-pid="${esc}"]`);
  const card = stage.querySelector(`.xt-lot[data-pid="${esc}"]`);
  if (pin) pin.classList.add("sel");
  if (card) {
    card.classList.add("sel");
    if (fromPin) card.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "nearest" });
  }
}

function openRecord(stage, pid) {
  const p = BY_ID.get(pid);
  const api = (LAST && LAST.api) || (window.__tdwExperience && window.__tdwExperience.api);
  if (!p || !api) return;
  const esc = window.CSS && CSS.escape ? CSS.escape(pid) : pid;
  const card = stage.querySelector(`[data-pid="${esc}"].xt-lot, [data-pid="${esc}"].xt-acard`) ||
    (stage.querySelector(`.xt-tag-flip[data-pid="${esc}"]`) || {}).parentElement;
  if (card && card.classList && !reduced()) {
    card.classList.add("xt-opening");
    setTimeout(() => { card.classList.remove("xt-opening"); api.openDetail(p); }, 260);
  } else api.openDetail(p);
}

function bind(stage) {
  if (BOUND) return;
  BOUND = true;
  stage.addEventListener("pointerdown", e => {
    if (stage.dataset.xp !== NAME) return;
    const host = e.target.closest("[data-xt-ping]");
    if (host && stage.contains(host)) ping(host, e);
  });
  stage.addEventListener("click", e => {
    if (stage.dataset.xp !== NAME) return;
    const t = e.target.closest("[data-xt]");
    if (!t || !stage.contains(t)) return;
    const kind = t.dataset.xt;
    // A click on an inner button / link of a card is that control's, not the card's.
    if ((kind === "lot" || kind === "acard") && e.target.closest("button, a")) return;
    const pid = t.dataset.pid ? String(t.dataset.pid) : "";
    if (kind === "day") {
      if (S.auction.day === t.dataset.day) return;
      S.auction.day = t.dataset.day; S.auction.sel = null;
      draw(LAST, { centerDay: false });
    } else if (kind === "pin") {
      selectLot(stage, pid, true);
    } else if (kind === "lot") {
      selectLot(stage, pid, false);
    } else if (kind === "open") {
      openRecord(stage, pid);
    } else if (kind === "acard") {
      // whole-card tap is decoration only; the Open record button opens it
    } else if (kind === "more-day") {
      S.auction.limit[S.auction.day] = (S.auction.limit[S.auction.day] || PAGE) + PAGE;
      draw(LAST);
    } else if (kind === "more-story") {
      const c = t.dataset.county;
      const cur = S.laft.cards[c] !== undefined ? S.laft.cards[c] : STORY_CARDS;
      S.laft.cards[c] = cur + STORY_MORE;
      draw(LAST);
    } else if (kind === "band") {
      const k = t.dataset.band;
      if (S.certificate.open.has(k)) S.certificate.open.delete(k);
      else { S.certificate.open.add(k); S.certificate.justOpened = k; }
      draw(LAST);
    } else if (kind === "more-band") {
      const k = t.dataset.band;
      S.certificate.limit[k] = (S.certificate.limit[k] || TAG_PAGE) + TAG_PAGE;
      draw(LAST);
    } else if (kind === "flip") {
      const tag = t.closest(".xt-tag");
      const on = !S.certificate.flipped.has(pid);
      if (on) S.certificate.flipped.add(pid); else S.certificate.flipped.delete(pid);
      if (tag) tag.classList.toggle("flipped", on);
      t.setAttribute("aria-pressed", String(on));
      if (t.dataset.label) t.setAttribute("aria-label", t.dataset.label + (on ? "Showing published facts; tap to turn back" : "Tap to show published facts"));
    }
  });
}

// ---------- wiring ----------
window.addEventListener("tdw:rendered", e => {
  if (!active()) { teardown(); return; }
  // Drop flipped / selected ids that are no longer in the rows.
  const rows = e.detail && Array.isArray(e.detail.rows) ? e.detail.rows : null;
  if (rows && (S.certificate.flipped.size || S.auction.sel)) {
    const ids = new Set(rows.map(r => String(r.id)));
    S.certificate.flipped.forEach(id => { if (!ids.has(id)) S.certificate.flipped.delete(id); });
    if (S.auction.sel && !ids.has(S.auction.sel)) S.auction.sel = null;
  }
  draw(e.detail);
});
window.addEventListener("tdw:experience", () => {
  if (!active()) { teardown(); return; }
  S.scene = "";
  draw(window.__tdwLastRender);
});
if (active() && window.__tdwLastRender) draw(window.__tdwLastRender);


// ---------- desktop side panel (Merged, 2026-11-10) ----------
// While no property is selected on a wide List, the panel beside the stage
// carries a summary of the properties in view: how many, across how many
// counties, and the ways in the records themselves state (acquisitionOf,
// each with how many properties it covers - never a per-county count, which
// lives only in the shared county bar). Chosen over auto-selecting the
// first property, which would record a property view nobody made and
// rewrite the address bar. The panel stays app.js's: selecting a property
// replaces this, clearing it brings the empty state back and this refills.
// The total in view is the List title's number alone; the summary names
// only what the title does not (counties, sale days, ways in).
// var, not let: draw() runs from the wiring above before this line is reached.
var PANEL_MO = null, PANEL_T = 0;
function fillPanelSoon() {
  if (PANEL_T) return;
  PANEL_T = setTimeout(() => { PANEL_T = 0; fillPanel(); }, 0);
}
function removePanel() {
  const panel = document.getElementById("detailPanel");
  const own = panel && panel.querySelector(`:scope > .xp-panelsum[data-xp="${NAME}"]`);
  if (own) own.remove();
}
function fillPanel() {
  const panel = document.getElementById("detailPanel");
  if (!panel) return;
  if (!PANEL_MO && typeof MutationObserver === "function") {
    PANEL_MO = new MutationObserver(() => { if (active()) fillPanelSoon(); });
    PANEL_MO.observe(panel, { childList: true });
  }
  const empty = panel.querySelector(":scope > .detail-panel-empty");
  const api = (LAST && LAST.api) || (window.__tdwExperience && window.__tdwExperience.api);
  const rows = LAST && Array.isArray(LAST.rows) ? LAST.rows : [];
  if (!active() || S.scene !== "laft" || !empty || !api || !rows.length || document.documentElement.dataset.experienceReady !== NAME) { removePanel(); return; }
  const html = availablePanelHtml(rows, api);
  const old = panel.querySelector(":scope > .xp-panelsum");
  if (old && old.dataset.xp === NAME && old.__html === html) return;
  // This module's own box is updated in place: replacing it would replay its
  // entrance animation on every deck step or slip lift.
  if (old && old.dataset.xp === NAME) { old.innerHTML = html; old.__html = html; return; }
  const box = document.createElement("section");
  box.className = "xp-panelsum";
  box.dataset.xp = NAME;
  box.setAttribute("aria-label", "Summary of the properties in this list");
  box.innerHTML = html;
  box.__html = html;
  if (old) old.replaceWith(box); else panel.insertBefore(box, empty);
}
function availablePanelHtml(rows, api) {
  const esc = api.esc;
  const counties = new Set(rows.map(p => p.county).filter(Boolean)).size;
  const unit = api.unitWord ? String(api.unitWord()) : "County";
  const unitL = unit.toLowerCase();
  const plural = /[^aeiou]y$/.test(unitL) ? unitL.slice(0, -1) + "ies" : /(s|sh|ch|x|z)$/.test(unitL) ? unitL + "es" : unitL + "s";
  // The ways in, as the records state them. Verified ways first (by how
  // many properties they cover), then the unverified remainder.
  const ways = new Map();
  let unverified = 0, noPath = 0;
  for (const p of rows) {
    let a = null;
    try { a = api.acquisitionOf(p); } catch {}
    if (!a || !a.verified) { if (a && a.mode === "none") noPath++; else unverified++; continue; }
    const k = String(a.label || "Verified process");
    ways.set(k, (ways.get(k) || 0) + 1);
  }
  const word = c => `${n(c)} ${c === 1 ? "property" : "properties"}`;
  const sorted = [...ways.entries()].sort((a, b) => b[1] - a[1]);
  const list = sorted.slice(0, 4).map(([k, c]) => `<li><span>${esc(k)}</span><span class="xps-sub">${word(c)}</span></li>`);
  const rest = sorted.slice(4).reduce((t, e) => t + e[1], 0);
  if (rest) list.push(`<li><span>Other verified ways</span><span class="xps-sub">${word(rest)}</span></li>`);
  if (unverified) list.push(`<li class="unv"><span>How to buy: not yet confirmed</span><span class="xps-sub">${word(unverified)}</span></li>`);
  if (noPath) list.push(`<li class="unv"><span>No purchase path (stated by the source)</span><span class="xps-sub">${word(noPath)}</span></li>`);
  const first = rows[0];
  const t = titleHtml(first, api);
  const where = api.unitLabel ? api.unitLabel(first.county) : first.county + " " + unit;
  return `<p class="xps-k">In this list</p>
    <h3 class="xps-t">Across ${n(counties)} ${counties === 1 ? unitL : plural}</h3>
    <div class="xps-how"><span class="xps-k">How to acquire here</span><ul class="xps-ways">${list.join("")}</ul></div>
    <button type="button" class="xps-open" data-xps-open="${esc(String(first.id))}">Open the first property<span class="xps-open-t">${t} · ${esc(where)}</span></button>
    <p class="xps-hint">Or open any property's record from its card.</p>`;
}
document.addEventListener("click", e => {
  const b = e.target.closest && e.target.closest('#detailPanel .xp-panelsum[data-xp="' + NAME + '"] [data-xps-open]');
  if (!b || !active()) return;
  const id = String(b.dataset.xpsOpen);
  const p = BY_ID.get(id) || ((LAST && LAST.rows) || []).find(r => String(r.id) === id);
  const api = (LAST && LAST.api) || (window.__tdwExperience && window.__tdwExperience.api);
  if (p && api) api.openDetail(p);
});

if (typeof document !== "undefined" && !window.__xtAmtBound) {
  window.__xtAmtBound = true;
  const closeAll = except => document.querySelectorAll(".xt-amt-plus.open").forEach(w => {
    if (w === except) return;
    w.classList.remove("open");
    const b = w.querySelector(".xt-amt-btn"); if (b) b.setAttribute("aria-expanded", "false");
  });
  document.addEventListener("click", e => {
    const btn = e.target && e.target.closest ? e.target.closest(".xt-amt-btn") : null;
    if (!btn) { if (!(e.target && e.target.closest && e.target.closest(".xt-amt-plus"))) closeAll(null); return; }
    e.preventDefault(); e.stopPropagation();
    const wrap = btn.parentElement;
    const on = !wrap.classList.contains("open");
    closeAll(wrap);
    wrap.classList.toggle("open", on);
    btn.setAttribute("aria-expanded", String(on));
  }, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeAll(null); });
}
