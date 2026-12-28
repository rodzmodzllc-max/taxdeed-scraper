// Foreclosure & Probate deal sheet (#/admin/deals, owner 2026-12-26).
//
// A private page for an administrator's own research: the research lists named in
// DEAL_LISTS (exact names) become tabs, and every item in them a deal card built from
// the property record plus the item's own note and diligence (jsonb). Any key of
// the diligence may be missing; a missing part is left out, never guessed.
//
// Reads go through the existing research RLS (research_items.user_id = auth.uid()),
// so the page shows only the signed-in account's own lists. app.js shows the entry
// and the route to administrators only; this module refuses to draw for anyone else.
// Owner names and the Zillow figures the owner records appear on this route only:
// never on public pages, the sitemap or the static guides.

// The lists shown, by exact name, in tab order (owner 2026-12-26). `names` holds a list's current
// name and the name it had before (the two foreclosure lists were renamed the same day). `kind` is
// the item's kind when its own diligence does not name one.
// The three "Marc - Top picks - " lists are matched by name prefix and come first (owner 2026-12-27).
export const DEAL_LISTS = [
  { tab: "Available", prefix: "Marc - Top picks - Available", kind: "available" },
  { tab: "Auctions", prefix: "Marc - Top picks - Auctions", kind: "auction" },
  { tab: "Liens & certificates", prefix: "Marc - Top picks - Liens", kind: "lien" },
  { tab: "Foreclosure - Florida", names: ["Marc - Foreclosure - Florida bigger properties under $50K", "Marc - Florida bigger properties under $50K"], kind: "foreclosure" },
  { tab: "Foreclosure - Texas", names: ["Marc - Foreclosure - Texas best buys", "Marc - Texas best buys"], kind: "foreclosure" },
  { tab: "Probate", names: ["Marc - Florida probate (estate-owned) tax sales"], kind: "probate" },
];
const KIND_LABELS = { available: "Available", auction: "Auction", lien: "Lien", foreclosure: "Foreclosure", probate: "Probate" };
const listIs = (l, name) => typeof name === "string" && (l.prefix ? name.startsWith(l.prefix) : (l.names || []).includes(name));
// The first three tabs are ledger views (owner 2026-12-28: "the top properties for each ledger, per state"):
// each one gathers its "Top picks" list plus every "Marc - <State> best buys" list's items of that ledger.
const LEDGER_KINDS = ["available", "auction", "lien"];
const SOURCE_KIND = { laft: "available", auction: "auction", certificate: "lien" };
const BEST_BUYS = /^Marc - (.+) best buys$/;
// A per-state "best buys" list: not one of DEAL_LISTS' own names (the old "Marc - Texas best buys" is the Texas foreclosure tab).
export const isStateBestBuys = name => typeof name === "string" && BEST_BUYS.test(name) && !DEAL_LISTS.some(l => listIs(l, name));
const STATE_NAMES = { AL: "Alabama", AZ: "Arizona", CO: "Colorado", FL: "Florida", LA: "Louisiana", MI: "Michigan", MN: "Minnesota", MO: "Missouri",
  OK: "Oklahoma", PA: "Pennsylvania", SC: "South Carolina", TN: "Tennessee", TX: "Texas", WI: "Wisconsin", WY: "Wyoming" };
const stateName = c => STATE_NAMES[c] || c || "State not on file";
const SORTS = { sale: "Soonest sale", spread: "Biggest spread", bid: "Lowest price" };
const VERDICTS = { go: "Go", check: "Check", skip: "Skip" };
const S = { lists: [], items: [], tabs: [], tab: null, sort: "sale", verdict: "all", kind: "all", st: "all", root: null, ctx: null };

const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = v => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
const money = v => { const n = num(v); return n === null ? "" : "$" + Math.round(n).toLocaleString("en-US"); };
const url = v => (typeof v === "string" && /^https?:\/\//i.test(v.trim()) ? v.trim() : "");
const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const isoDay = v => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "");

export function listConfig(name) {
  return DEAL_LISTS.find(l => listIs(l, name)) || null;
}

function daysLeft(day) {
  if (!day) return null;
  const t = Date.parse(day + "T12:00:00Z");
  if (isNaN(t)) return null;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  return Math.round((t - today) / 86400000);
}
function fmtDay(day) {
  const t = Date.parse(day + "T12:00:00Z");
  return isNaN(t) ? day : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

// One flat view of an item: the property record's facts, overridden by what the
// owner recorded in the diligence where the diligence names it.
export function dealOf(item, p, listKind) {
  p = p || {};
  const d = obj(item.diligence);
  // Older items carry a top-level zestimate only: it stands in for the Zillow block.
  const z = Object.keys(obj(d.zillow)).length ? obj(d.zillow) : (num(d.zestimate) !== null ? { zestimate: d.zestimate } : {}), pr = obj(d.pricing), sale = obj(d.sale), links = obj(d.links);
  // The record's point, else one the owner recorded in the diligence.
  const lat = num(p.latitude) ?? num(d.latitude) ?? num(d.lat) ?? num(obj(d.location).lat);
  const lon = num(p.longitude) ?? num(d.longitude) ?? num(d.lon) ?? num(d.lng) ?? num(obj(d.location).lon) ?? num(obj(d.location).lng);
  const bid = num(pr.opening_bid) ?? num(p.bid);
  const countyValue = num(pr.county_value) ?? num(p.market) ?? num(p.assessed);
  const zest = num(z.zestimate);
  const pct = num(pr.pct_of_zestimate) ?? (bid !== null && zest ? Math.round(bid / zest * 1000) / 10 : null);
  const spread = num(pr.spread) ?? (bid !== null && zest !== null ? zest - bid : null);
  const saleDay = isoDay(sale.date) || isoDay(p.sale_date);
  return {
    id: String(item.property_id), item, p, d,
    verdict: VERDICTS[d.verdict] ? d.verdict : "",
    kind: KIND_LABELS[d.kind] ? d.kind : (listKind || ""),
    price: num(pr.price), certCost: num(pr.certificate_cost),
    cost: bid ?? num(pr.price) ?? num(pr.certificate_cost),
    zillow: z,
    address: p.address || "Address not on file",
    county: p.county || "", state: p.state || (p.id ? "FL" : ""),   // the app's regionOf(): a record without a state is Florida's
    lat, lon, bid, countyValue, zest, pct, spread, saleDay,
    days: daysLeft(saleDay),
    beds: num(z.beds) ?? num(p.bedrooms), baths: num(z.baths) ?? num(p.bathrooms),
    sqft: num(z.sqft) ?? num(p.living_area), year: num(z.year_built) ?? num(p.year_built),
    links: {
      street: lat !== null && lon !== null ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}` : url(links.street_view),
      maps: url(links.google_maps) || (lat !== null && lon !== null ? `https://www.google.com/maps?q=${lat},${lon}` : ""),
      appraiser: url(links.appraiser) || url(p.url_appraiser),
      auction: url(sale.auction_url) || url(p.url_auction),
      clerk: url(links.clerk) || url(obj(d.probate).clerk_url),
      records: url(links.official_records) || url(obj(d.liens).official_records),
      probate: url(links.probate_search),
      zillow: url(links.zillow) || url(z.url),
      buy: url(obj(d.buy).url),
      buy2: url(links.buy) && url(links.buy) !== url(obj(d.buy).url) ? url(links.buy) : "",
    },
  };
}

export function sortDeals(deals, how) {
  const big = Number.POSITIVE_INFINITY;
  const key = {
    sale: x => (x.days === null || x.days < 0 ? big : x.days),
    spread: x => (x.spread === null ? big : -x.spread),
    bid: x => (x.cost === null ? big : x.cost),
  }[how] || (() => 0);
  return deals.slice().sort((a, b) => key(a) - key(b) || a.address.localeCompare(b.address));
}

// A stored photo, else the USDA aerial the property cards use, else a plain note. A picture that
// fails to load is replaced by the note (see bind()).
// The card's coordinates (the record's, else the diligence's) go to the picture ladder.
function picturesFor(x) {
  if (!S.ctx || typeof S.ctx.pictures !== "function" || x.lat === null || x.lon === null) return [];
  return (S.ctx.pictures({ latitude: x.lat, longitude: x.lon }) || []).filter(pc => pc && url(pc.url));
}
function aerialHtml(x, pics, i) {
  const pc = pics[i];
  return `<figure class="dl-photo dl-aerial" data-dl-pics="${esc(JSON.stringify(pics.slice(i + 1)))}"><img data-dl-img="aerial" src="${esc(url(pc.url))}" alt="Aerial view of ${esc(x.address)}" loading="lazy"><figcaption>${esc(pc.label || "Aerial")}</figcaption></figure>`;
}
function photoHtml(x) {
  // 2026-12-27: the app's shared thumbnail (stored photo, satellite tiles, USDA aerial, then the note).
  if (S.ctx && typeof S.ctx.thumbHtml === "function") {
    return S.ctx.thumbHtml({ photo_url: x.p.photo_url, latitude: x.lat, longitude: x.lon }, `Picture of ${x.address}`);
  }
  const src = url(x.p.photo_url);
  const pics = picturesFor(x);
  if (src) return `<figure class="dl-photo dl-aerial" data-dl-pics="${esc(JSON.stringify(pics))}"><img data-dl-img="photo" src="${esc(src)}" alt="Photo of ${esc(x.address)}" loading="lazy"></figure>`;
  if (pics.length) return aerialHtml(x, pics, 0);
  return `<div class="dl-photo dl-nophoto">No photo on file</div>`;
}
function mapHtml(x) {
  if (x.lat === null || x.lon === null) return `<div class="dl-map dl-nomap">No map point on file</div>`;
  return `<iframe class="dl-map" title="Map of ${esc(x.address)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://www.google.com/maps?q=${x.lat},${x.lon}&amp;z=18&amp;output=embed"></iframe>`;
}
function buttonsHtml(x) {
  const b = [["buy", "Buy / county list"], ["buy2", "Buy"], ["street", "Street View"], ["maps", "Google Maps"], ["appraiser", "County appraiser"], ["auction", "Auction"], ["clerk", "Clerk / probate search"], ["probate", "Probate search"], ["records", "Official records"], ["zillow", "Zillow"]];
  const out = b.filter(([k]) => x.links[k]).map(([k, label]) => `<a class="dl-btn" data-dl-link="${k}" href="${esc(x.links[k])}" target="_blank" rel="noopener">${label}</a>`);
  return out.length ? `<div class="dl-btns">${out.join("")}</div>` : "";
}
function row(label, value, cls) {
  return value === "" || value === null || value === undefined ? "" : `<div class="dl-row${cls ? " " + cls : ""}"><span>${esc(label)}</span><b>${value}</b></div>`;
}
function pricingHtml(x) {
  const z = x.zillow;
  const range = num(z.low) !== null && num(z.high) !== null ? ` <small>(${esc(money(z.low))} – ${esc(money(z.high))})</small>` : "";
  const pr = obj(x.d.pricing);
  const pct = v => (num(v) !== null ? esc(num(v) + "%") : "");
  const rows = [
    row("Opening bid", esc(money(x.bid))),
    row(pr.price_kind ? "Price (" + String(pr.price_kind) + ")" : "Price", esc(money(x.price))),
    row("Certificate cost", esc(money(x.certCost))),
    row("Lien to value", pct(pr.lien_to_value_pct)),
    row("Interest rate", pct(pr.interest_rate)),
    row("Max return", num(pr.max_return) !== null ? (String(pr.max_return).includes("%") ? esc(pr.max_return) : esc(money(pr.max_return))) : (typeof pr.max_return === "string" ? esc(pr.max_return) : "")),
    x.zest !== null ? row("Zillow estimate", esc(money(x.zest)) + range) : "",
    row("County value", esc(money(x.countyValue))),
    row("Bid as % of Zestimate", x.pct !== null ? esc(x.pct + "%") : ""),
    row("Spread", x.spread !== null ? esc(money(x.spread)) : "", x.spread !== null && x.spread > 0 ? "dl-pos" : ""),
    row("Rent estimate", num(z.rent_zestimate) !== null ? esc(money(z.rent_zestimate) + " / mo") : ""),
  ].join("");
  return rows ? `<section class="dl-block"><h3>Pricing</h3>${rows}</section>` : "";
}
function compsHtml(x) {
  const comps = Array.isArray(x.d.comps) ? x.d.comps.filter(c => c && typeof c === "object") : [];
  if (!comps.length) return "";
  const cell = v => `<td>${esc(v == null ? "" : v)}</td>`;
  const body = comps.map(c => `<tr>${cell(c.address)}${cell([c.beds != null ? c.beds + " bd" : "", c.baths != null ? c.baths + " ba" : "", num(c.sqft) !== null ? Number(c.sqft).toLocaleString("en-US") + " sq ft" : ""].filter(Boolean).join(" · "))}${cell(money(c.sold_price))}${cell(c.sold_ago)}${cell(money(c.zestimate))}${cell(c.note)}</tr>`).join("");
  return `<section class="dl-block"><h3>Comps</h3><div class="dl-tablewrap"><table class="dl-comps"><thead><tr><th>Address</th><th>Size</th><th>Sold</th><th>When</th><th>Zestimate</th><th>Note</th></tr></thead><tbody>${body}</tbody></table></div></section>`;
}
function certificateHtml(x) {
  const c = obj(x.d.lien_terms);
  const rows = [row("Certificate", esc(c.certificate_no || "")), row("Tax year", esc(c.tax_year || "")), row("Issued", esc(c.issued || "")), row("Expires", esc(c.expires || "")),
    row("Redemption ends", esc(c.redemption_ends || "")), row("Redemption period", num(c.redemption_months) !== null ? esc(num(c.redemption_months) + " months") : "")].join("");
  return rows ? `<section class="dl-block" data-dl-block="certificate"><h3>Certificate</h3>${rows}</section>` : "";
}
function liensHtml(x) {
  const l = obj(x.d.liens);
  if (!Object.keys(l).length) return "";
  if (l.status !== "checked") return `<section class="dl-block"><h3>Liens &amp; mortgages</h3><p class="dl-muted" data-dl-liens="not_checked">Not checked yet</p>${l.summary ? `<p>${esc(l.summary)}</p>` : ""}</section>`;
  const items = Array.isArray(l.items) ? l.items.filter(i => i && typeof i === "object") : [];
  const list = items.map(i => `<li><b>${esc(i.type || "Item")}</b>${i.holder ? " · " + esc(i.holder) : ""}${num(i.amount) !== null ? " · " + esc(money(i.amount)) : ""}${i.recorded ? " · recorded " + esc(i.recorded) : ""}${i.note ? `<br><small>${esc(i.note)}</small>` : ""}</li>`).join("");
  return `<section class="dl-block"><h3>Liens &amp; mortgages</h3>${l.summary ? `<p>${esc(l.summary)}</p>` : ""}${list ? `<ul class="dl-liens">${list}</ul>` : (l.summary ? "" : `<p class="dl-muted">None found</p>`)}${url(l.tax_deed_file) ? `<p class="dl-src"><a href="${esc(url(l.tax_deed_file))}" target="_blank" rel="noopener">Tax deed file</a></p>` : (typeof l.tax_deed_file === "string" && l.tax_deed_file ? `<p class="dl-src">Tax deed file: ${esc(l.tax_deed_file)}</p>` : "")}${l.source ? `<p class="dl-src">Source: ${esc(l.source)}</p>` : ""}</section>`;
}
function probateHtml(x) {
  const pb = obj(x.d.probate);
  const owner = pb.owner_of_record || x.p.owner_name || "";
  const rows = [row("Owner of record", esc(owner)), row("Case", esc(pb.case_no || "")), row("Court", esc(pb.court || "")), row("Status", esc(pb.status || ""))].join("");
  if (!rows && !pb.note) return "";
  if (x.kind !== "probate" && x.kind !== "foreclosure" && !Object.keys(pb).length) return `<section class="dl-block"><h3>Owner</h3>${rows}</section>`;
  return `<section class="dl-block"><h3>${x.kind === "foreclosure" ? "Owner &amp; case" : "Probate"}</h3>${rows}${pb.note ? `<p>${esc(pb.note)}</p>` : ""}</section>`;
}
function factsHtml(x) {
  const flood = obj(x.d.flood), road = obj(x.d.road);
  const floodText = flood.label || flood.zone ? [flood.zone ? "Zone " + flood.zone : "", flood.label || ""].filter(Boolean).join(" · ") : (x.p.flood_zone ? "Zone " + x.p.flood_zone : "");
  const size = [x.beds !== null ? x.beds + " bd" : "", x.baths !== null ? x.baths + " ba" : "", x.sqft !== null ? x.sqft.toLocaleString("en-US") + " sq ft" : "", x.year !== null ? "built " + x.year : ""].filter(Boolean).join(" · ");
  const sale = x.saleDay ? `${esc(fmtDay(x.saleDay))}${obj(x.d.sale).kind ? " · " + esc(obj(x.d.sale).kind) : ""}${x.days !== null ? ` <span class="dl-days${x.days < 0 ? " dl-past" : x.days <= 7 ? " dl-soon" : ""}" data-dl-days="${x.days}">${x.days < 0 ? `${-x.days} days ago` : x.days === 0 ? "today" : `${x.days} day${x.days === 1 ? "" : "s"} left`}</span>` : ""}` : "";
  return `<section class="dl-block dl-facts">${row("Sale", sale)}${row("Home", esc(size))}${row("Flood", esc(floodText))}${row("Road", esc(road.label || ""))}${row("Checked", esc(isoDay(x.d.checked) ? fmtDay(isoDay(x.d.checked)) : ""))}${row("Source", typeof x.d.source === "string" ? esc(x.d.source) : "")}</section>`;
}
function cardHtml(x) {
  const note = x.item.note ? `<section class="dl-block"><h3>Notes</h3><p class="dl-note">${esc(x.item.note)}</p></section>` : "";
  return `<article class="dl-card" data-dl-pid="${esc(x.id)}" data-dl-item="${esc(x.item.id)}" data-dl-verdict="${esc(x.verdict || "none")}">
    <header class="dl-head">
      <div><h2 class="dl-addr">${esc(x.address)}</h2><p class="dl-place">${esc([x.county ? x.county + " County" : "", x.state].filter(Boolean).join(", "))}${x.kind ? ` · <span class="dl-kind">${KIND_LABELS[x.kind]}</span>` : ""}</p></div>
      ${x.verdict ? `<span class="dl-verdict dl-v-${x.verdict}">${VERDICTS[x.verdict]}</span>` : ""}
    </header>
    ${typeof x.d.summary === "string" && x.d.summary ? `<p class="dl-lead">${esc(x.d.summary)}</p>` : ""}
    ${obj(x.d.buy).how ? `<p class="dl-how"><b>How to buy:</b> ${esc(obj(x.d.buy).how)}</p>` : ""}
    <div class="dl-media">${photoHtml(x)}${mapHtml(x)}</div>
    ${buttonsHtml(x)}
    <div class="dl-grid">${pricingHtml(x)}${certificateHtml(x)}${factsHtml(x)}${probateHtml(x)}${liensHtml(x)}</div>
    ${compsHtml(x)}
    ${note}
  </article>`;
}

// The item's ledger, for a per-state best-buys list: the record's own ledger, else the diligence's kind.
function ledgerOf(item, p) {
  const k = obj(item.diligence).kind;
  return SOURCE_KIND[(p || {}).source] || (LEDGER_KINDS.includes(k) ? k : "available");
}
// Tabs in owner order. A ledger tab keeps its "Top picks" list's id (so a link to that list still opens it);
// a ledger tab whose list is not on the account yet still shows when best-buys items fill it.
export function buildTabs(lists, items, byId) {
  const tabs = [];
  const best = lists.filter(l => isStateBestBuys(l.name));
  for (const cfg of DEAL_LISTS) {
    const own = lists.filter(l => listIs(cfg, l.name));
    const rows = [];
    const seen = new Set();
    const add = (i, kind) => { const k = String(i.property_id); if (seen.has(k)) return; seen.add(k); rows.push({ item: i, kind }); };
    for (const l of own) items.filter(i => i.list_id === l.id).forEach(i => add(i, cfg.kind));
    if (cfg.prefix && LEDGER_KINDS.includes(cfg.kind)) {
      for (const l of best) items.filter(i => i.list_id === l.id && ledgerOf(i, byId(String(i.property_id))) === cfg.kind).forEach(i => add(i, cfg.kind));
    }
    if (!own.length && !rows.length) continue;
    tabs.push({ id: own.length ? own[0].id : "ledger-" + cfg.kind, label: cfg.tab, title: own.map(l => l.name).join(" · ") || cfg.tab, rows });
  }
  return tabs;
}
function deals() {
  const tab = S.tabs.find(t => t.id === S.tab);
  if (!tab) return [];
  const byId = S.ctx.propertyById;
  return tab.rows.map(r => dealOf(r.item, byId(String(r.item.property_id)), r.kind));
}
function draw() {
  const all = deals();
  const counts = { go: 0, check: 0, skip: 0, none: 0 };
  all.forEach(x => { counts[x.verdict || "none"]++; });
  const byState = {};
  all.forEach(x => { byState[x.state || ""] = (byState[x.state || ""] || 0) + 1; });
  const states = Object.keys(byState).sort((a, b) => stateName(a).localeCompare(stateName(b)));
  if (S.st !== "all" && !byState[S.st]) S.st = "all";
  const shown = sortDeals(all.filter(x => (S.verdict === "all" || (x.verdict || "none") === S.verdict) && (S.kind === "all" || x.kind === S.kind) && (S.st === "all" || (x.state || "") === S.st)), S.sort);
  const tabs = S.tabs.length > 1 ? `<div class="dl-tabs" role="tablist">${S.tabs.map(t => `<button type="button" role="tab" class="dl-tab${t.id === S.tab ? " on" : ""}" aria-selected="${t.id === S.tab}" data-dl-tab="${esc(t.id)}" title="${esc(t.title)}">${esc(t.label)} <span>${t.rows.length}</span></button>`).join("")}</div>` : "";
  // All states and more than one of them: one heading per state, cards sorted within it.
  const grouped = S.st === "all" && states.length > 1;
  const cards = !shown.length ? `<p class="dl-muted">${all.length ? "Nothing matches these filters." : "No properties in this list yet."}</p>`
    : grouped ? states.map(st => { const g = shown.filter(x => (x.state || "") === st); return g.length ? `<section class="dl-stategroup" data-dl-state="${esc(st)}"><h2 class="dl-statehead">${esc(stateName(st))} <span>${g.length}</span></h2>${g.map(cardHtml).join("")}</section>` : ""; }).join("")
    : shown.map(cardHtml).join("");
  const opt = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}"${k === cur ? " selected" : ""}>${v}</option>`).join("");
  S.root.innerHTML = `<div class="dl-page" data-no-lang>
    <p class="dl-eyebrow">Admin only</p>
    <h1 class="dl-title">Foreclosure &amp; Probate list</h1>
    ${tabs}
    <div class="dl-counts" aria-label="Count by verdict">
      <span class="dl-count dl-v-go" data-dl-count="go">Go <b>${counts.go}</b></span>
      <span class="dl-count dl-v-check" data-dl-count="check">Check <b>${counts.check}</b></span>
      <span class="dl-count dl-v-skip" data-dl-count="skip">Skip <b>${counts.skip}</b></span>
      ${counts.none ? `<span class="dl-count" data-dl-count="none">No verdict <b>${counts.none}</b></span>` : ""}
    </div>
    <div class="dl-tools">
      <label>Sort <select id="dlSort">${opt(SORTS, S.sort)}</select></label>
      <label>Verdict <select id="dlVerdict">${opt({ all: "All", go: "Go", check: "Check", skip: "Skip", none: "No verdict" }, S.verdict)}</select></label>
      <label>Type <select id="dlKind">${opt(Object.assign({ all: "All" }, KIND_LABELS), S.kind)}</select></label>
      ${states.length > 1 ? `<label>State <select id="dlState">${opt(Object.assign({ all: `All states (${all.length})` }, Object.fromEntries(states.map(st => [st, `${stateName(st)} (${byState[st]})`]))), S.st)}</select></label>` : ""}
    </div>
    <div class="dl-cards">${cards}</div>
  </div>`;
  if (S.ctx && typeof S.ctx.thumbHydrate === "function") S.ctx.thumbHydrate(S.root);
}

function bind() {
  if (S.root.dataset.dlBound) return;
  S.root.dataset.dlBound = "1";
  S.root.addEventListener("error", e => {
    const img = e.target;
    if (!img || img.tagName !== "IMG" || !img.hasAttribute("data-dl-img")) return;
    const box = img.closest(".dl-aerial") || img;
    // The next picture in the ladder, else the plain note.
    let rest = [];
    try { rest = JSON.parse(box.getAttribute("data-dl-pics") || "[]"); } catch { rest = []; }
    const next = rest.find(pc => pc && url(pc.url));
    if (next) {
      img.src = url(next.url);
      let cap = box.querySelector("figcaption");
      if (!cap) { cap = document.createElement("figcaption"); box.appendChild(cap); }
      cap.textContent = next.label || "Aerial";
      img.setAttribute("data-dl-img", "aerial");
      box.setAttribute("data-dl-pics", JSON.stringify(rest.slice(rest.indexOf(next) + 1)));
      return;
    }
    const note = document.createElement("div");
    note.className = "dl-photo dl-nophoto";
    note.textContent = "No photo on file";
    box.replaceWith(note);
  }, true);
  S.root.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "dlSort") S.sort = t.value;
    else if (t.id === "dlVerdict") S.verdict = t.value;
    else if (t.id === "dlKind") S.kind = t.value;
    else if (t.id === "dlState") S.st = t.value;
    else return;
    draw();
  });
  S.root.addEventListener("click", e => {
    const b = e.target.closest("[data-dl-tab]");
    if (!b) return;
    S.tab = b.getAttribute("data-dl-tab");
    S.st = "all";
    draw();
  });
}

function ensureCss() {
  if (document.getElementById("dlCss")) return;
  const l = document.createElement("link");
  l.id = "dlCss"; l.rel = "stylesheet"; l.href = "deals.css";
  document.head.appendChild(l);
}

// ctx: { sb, isAdmin, propertyById(id) -> row or undefined, fetchProperties(ids) -> Promise<rows> }
export async function render(root, ctx) {
  S.root = root; S.ctx = ctx;
  if (!ctx || !ctx.isAdmin) { root.innerHTML = ""; return { shown: false }; }
  ensureCss();
  root.innerHTML = `<div class="dl-page"><p class="dl-muted">Loading the list…</p></div>`;
  const ls = await ctx.sb.from("research_lists").select("id,name,created_at");
  if (ls.error) { root.innerHTML = `<div class="dl-page"><p class="dl-muted">The research lists could not be read right now.</p></div>`; return { shown: true, error: true }; }
  const order = n => { const i = DEAL_LISTS.findIndex(l => listIs(l, n)); return i < 0 ? DEAL_LISTS.length : i; };
  S.lists = (ls.data || []).filter(l => listConfig(l.name) || isStateBestBuys(l.name)).sort((a, b) => order(a.name) - order(b.name) || String(a.created_at || "").localeCompare(String(b.created_at || "")));
  S.items = [];
  if (S.lists.length) {
    const it = await ctx.sb.from("research_items").select("id,list_id,property_id,note,diligence,saved_at").in("list_id", S.lists.map(l => l.id));
    if (it.error) { root.innerHTML = `<div class="dl-page"><p class="dl-muted">The list items could not be read right now.</p></div>`; return { shown: true, error: true }; }
    S.items = it.data || [];
    const missing = Array.from(new Set(S.items.map(i => String(i.property_id)).filter(id => !ctx.propertyById(id))));
    if (missing.length && ctx.fetchProperties) { try { await ctx.fetchProperties(missing); } catch { /* cards show what the item holds */ } }
  }
  // "Open full research" from a research list (2026-12-27): open the tab holding that item.
  S.tabs = buildTabs(S.lists, S.items, id => ctx.propertyById(id));
  const focus = ctx.focusItem ? S.items.find(i => String(i.id) === String(ctx.focusItem)) : null;
  if (focus) {
    const t = S.tabs.find(t => t.rows.some(r => r.item === focus));
    if (t) { S.tab = t.id; S.verdict = "all"; S.kind = "all"; S.st = "all"; }
  }
  if (!S.tabs.some(t => t.id === S.tab)) S.tab = S.tabs.length ? S.tabs[0].id : null;
  if (!S.tabs.length) {
    root.innerHTML = `<div class="dl-page" data-no-lang><p class="dl-eyebrow">Admin only</p><h1 class="dl-title">Foreclosure &amp; Probate list</h1><p class="dl-muted">None of these research lists is on this account yet: ${DEAL_LISTS.map(l => `"${esc(l.prefix ? l.prefix + "…" : l.names[0])}"`).join(", ")}.</p></div>`;
    return { shown: true, lists: 0 };
  }
  bind();
  draw();
  if (focus) {
    const card = root.querySelector(`[data-dl-item="${CSS.escape(String(focus.id))}"]`);
    if (card) { card.classList.add("dl-focus"); card.scrollIntoView({ block: "start" }); }
  }
  return { shown: true, lists: S.lists.length, tabs: S.tabs.length, items: S.items.length };
}
