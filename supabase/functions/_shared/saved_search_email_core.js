// supabase/functions/_shared/saved_search_email_core.js
//
// The alerts a person chose to get by e-mail, in one e-mail: right away (at most
// one a sending run, never two within an hour - migration 077), at most one a
// day, or one a week. Grouped per county: new listings of their saved searches
// and county alerts (with a new sale date the county scheduled), then the
// properties on their watchlist (sale-date reminders, published results,
// changes). The subject names the count and the county.
// Pure JS with injected I/O, so node --test runs it
// (tests/billing/saved_search_email.test.mjs) and saved-search-email/index.ts
// only wires the real database and Resend.
//
// Both are the in-app alerts scripts/detect_property_changes.py
// wrote. Who gets an e-mail and which listings may be in it is decided by the
// database (migration 053: claim_saved_search_emails), never by a request.
// Nothing logs an address.

import { esc, validEmail, sendViaResend } from "./approval_notify_core.js";
import { GUIDE_NOTIFY, UUID_RX } from "./guide_notify_core.js";

export const SEARCH_EMAIL = Object.freeze({
  from: GUIDE_NOTIFY.from,
  replyTo: GUIDE_NOTIFY.replyTo,
  site: GUIDE_NOTIFY.site,
  address: GUIDE_NOTIFY.address,   // the postal address the guide alerts already print
  fn: "https://cqnnnvpbocafuvpzfbzu.supabase.co/functions/v1/saved-search-email",
});
export const MAX_SHOWN = 20;

// The switch is in the database (app_settings 'saved_search_email', migration
// 053): off, test (administrators only) or on. The claim enforces it; this copy
// only stops early. Absent, empty, "true" or a typo all mean off.
export function sendingMode(value) { return value === "on" || value === "test" ? value : "off"; }

const line = (v) => String(v ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
const num = (v) => { const n = Number(v); return v !== null && v !== undefined && v !== "" && Number.isFinite(n) && n > 0 ? n : null; };
const money = (n) => "$" + n.toLocaleString("en-US", Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dateText(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
  return m && MONTHS[m[2] - 1] ? `${MONTHS[m[2] - 1]} ${Number(m[3])}, ${m[1]}` : "";
}

// ---- address, or the parcel alone (app.js realAddress / cardAddress / parcelOf) ----
const JUNK = new Set(["case account", "case", "account", "case number", "account number", "owner", "owner name", "owner of record",
  "last owner of record", "description", "address", "property address", "legal description", "parcel", "parcel number", "parcel id",
  "na", "n a", "none", "null", "unknown", "tbd", "not available", "no address", "no address available", "see legal",
  "no street", "no street county", "no site address", "no situs", "address not available", "vacant", "vacant land", "vacant lot",
  "0 unknown", "ca residential", "no address assigned by city"]);
const JUNK_PREFIX = /^(?:parcel|account|acct|case|apn|pin|folio)(?:\s*(?:id|#|no\.?|number))?\s*[#:]?\s*[a-z]{0,2}\d|^(?:sec|section)\s+\d+\b|^no address assigned\b/i;
const LEGAL = /\bBEG(?:IN|INNING)?\b|\bCOMM?(?:ENCING|ENCE)?\s+AT\b|\bTHENCE\b|\bPOB\b|\bPLAT\s+BOOK\b|\bPB\s*\d+\s*PG\b|\bPG\s*\d+\b|\bTWP\b|\bRNG\b|\bRGE\b|\b\d+(?:\.\d+)?\s*FT\s+(?:OF|TO|[NSEW]{1,2}\b)|\b[NSEW]{1,2}\s*1\/[234]\b|\bBLK\s+\d+/i;
const CAUSE_IN_PARCEL = ["tx_lgbs", "tx_realauction", "tx_pbfcm", "tx_mvba", "tx_govease"];   // these keep the parcel number in case_no
export function placeName(p) {
  const squash = (s) => String(s ?? "").replace(/[^0-9a-z]/gi, "").toLowerCase();
  const a = line(p.address);
  const norm = a.replace(/[^0-9a-z]+/gi, " ").trim().toLowerCase();
  const usable = a && /[a-z]/i.test(a) && !JUNK_PREFIX.test(a) && !LEGAL.test(a)
    && squash(a) !== squash(p.parcel) && squash(a) !== squash(p.case_no) && !JUNK.has(norm) && !JUNK.has(norm.replace(/^0 /, ""));
  if (usable) return a;
  if (p.source === "certificate" && line(p.certificate_no)) return `Certificate ${line(p.certificate_no)} (no street address published)`;
  const parcel = line(CAUSE_IN_PARCEL.includes(p.source_id) ? p.case_no : p.parcel);
  return parcel && !/^(unknown|n\/?a|none|null)$/i.test(parcel) ? `Parcel ${parcel} (no street address published)`
    : "No street address or parcel number published";
}

// ---- the published amount, under the name its source gives it (app.js amountInfo / auctionBidLabel) ----
const KIND_LABELS = { MINIMUM_PURCHASE_AMOUNT: "Minimum purchase amount", OPENING_BID: "Opening bid", ORIGINAL_OPENING_BID: "Original opening bid",
  FIXED_PURCHASE_PRICE: "Purchase price", ESTIMATED_PURCHASE_PRICE: "Estimated purchase price" };
const PARTIAL = ["OPENING_BID", "ORIGINAL_OPENING_BID", "MINIMUM_PURCHASE_AMOUNT"];
const MINIMUM_BID_SOURCES = ["tx_lgbs", "mi_tax_sale_info_auction"];
const KIND_NOT_STATED = "Published amount (kind not stated)";
// source_id [+ "|county"] -> [basis, label]: the figure_label rows of
// public/available-terms.json (the test pins the two equal).
export const SOURCE_LABELS = Object.freeze({
  "fl_laft_html|Putnam": ["ESTIMATE", "Estimated purchase price"],
  fl_laft_realtdm: ["BASE_PRICE_PLUS_ADDITIONS", "Base purchase price"],
  tx_lgbs: ["MINIMUM_BID", "Minimum bid (vendor listing)"],
  "tx_lgbs|Galveston": ["MINIMUM_BID", "Minimum bid (vendor listing)"],
  tx_bexar_resale: ["NOT_PUBLISHED", "Struck-off amount (without interim tax / fees)"],
  tx_orange_trust_property: ["MINIMUM_BID", "Minimum bid (the original tax-sale minimum)"],
  tx_randall_trustee_property: ["BID_SUBMISSION", "Minimum bid at the original sale"],
  ok_oklahoma_county_owned: ["BID_SUBMISSION", "Suggested initial bid (county's column)"],
  ok_garvin_county_owned: ["BID_SUBMISSION", "Amount (county's column)"],
  ok_leflore_county_owned: ["BID_SUBMISSION", "Total (taxes plus liens, county's column)"],
  ok_caddo_county_owned: ["BID_SUBMISSION", "Beginning bid (county's column)"],
  ok_mayes_county_owned: ["BID_SUBMISSION", "Amount due at sale (county's column)"],
  pa_fayette_repository: ["BID_SUBMISSION", "Minimum bid"],
  mn_ramsey_tax_forfeit: ["MINIMUM_BID", "Minimum bid"],
  sc_horry_forfeited_land: ["BID_SUBMISSION", "Minimum bid"],
  tn_shelby_landbank: ["OFFER_NEGOTIATED", "Asking price (Land Bank portal)"],
  tx_pbfcm: ["OFFER_NEGOTIATED", "Listed amount (vendor resale list)"],
  tx_mvba: ["OFFER_NEGOTIATED", "Original minimum bid (vendor trust list)"],
  mi_lake_county_landbank: ["OFFICIAL_PRICE", "Price (Land Bank catalog)"],
  mo_jefferson_county_trustee: ["BID_SUBMISSION", "Taxes owed (Trustee list)"],
  wi_waukesha_county_owned: ["MINIMUM_BID", "Appraised value (lowest offer)"],
  mo_greene_post_third: ["BID_SUBMISSION", "Delinquent taxes (Collector list)"],
  wi_stcroix_tax_deed: ["MINIMUM_BID", "Minimum bid required (county page)"],
  wi_wood_tax_deed_otc: ["MINIMUM_BID", "Minimum bid (county page)"],
  mo_kc_landbank: ["OFFER_NEGOTIATED", "Asking price (Land Bank portal)"],
  pa_pittsburgh_city_property: ["OFFER_NEGOTIATED", "Asking price (City property portal)"],
  mi_wayne_county_landbank: ["OFFER_NEGOTIATED", "Asking price (Land Bank portal)"],
  mi_calhoun_landbank: ["OFFER_NEGOTIATED", "Asking price (Land Bank portal)"],
  mi_tax_sale_info_surplus: ["MINIMUM_BID", "Minimum bid (surplus catalog)"],
  mn_hubbard_tfl_otc: ["MINIMUM_BID", "Minimum bid (tax-forfeited land)"],
  az_maricopa_tax_deeded_land: ["OFFER_NEGOTIATED", "Total due at conveyance to State (county list)"],
  az_lapaz_tax_deeded_land: ["BID_SUBMISSION", "Total taxes, interest, dues, penalties & costs (county list)"],
  pa_schuylkill_repository: ["BID_SUBMISSION", "Opening bid"],
  pa_beaver_repository: ["BID_SUBMISSION", "Total cost (county repository list)"],
  mn_polk_tax_forfeited: ["OFFICIAL_PRICE", "Purchase price (county list)"],
  mn_stlouis_settlement_sale: ["OFFICIAL_PRICE", "Total price (county list)"],
  mn_itasca_tax_forfeited_otc: ["QUOTED_ON_REQUEST", "Appraised value (county list)"],
  mn_crowwing_otc: ["OFFICIAL_PRICE", "Sales price (county list)"],
});
export function amountOf(p) {
  const kind = p.purchase_amount_kind;
  const none = { label: "Amount", text: "Not published" };
  if (kind === "NOT_PUBLISHED") return none;
  const column = (/(?:column|attribute) '([^']+)'/.exec(String(p.amount_note || "")) || [])[1] || "";
  if (p.source === "laft") {
    if (kind === "QUOTED_ON_APPLICATION") return { label: "Amount", text: "Quoted on application" };
    const v = num(p.purchase_amount) ?? num(p.bid);
    if (v === null) return none;
    const [basis, own] = SOURCE_LABELS[`${p.source_id}|${p.county}`] || SOURCE_LABELS[p.source_id] || [];
    const partial = PARTIAL.includes(kind);
    const useOwn = own && (partial || ["ESTIMATE", "BASE_PRICE_PLUS_ADDITIONS", "BID_SUBMISSION", "OFFER_NEGOTIATED"].includes(basis)
      || (basis === "MINIMUM_BID" && kind !== "FIXED_PURCHASE_PRICE"));
    return { label: useOwn ? own : partial && /min/i.test(column) ? "Minimum bid" : KIND_LABELS[kind] || KIND_NOT_STATED, text: money(v) };
  }
  const v = num(p.bid) ?? num(p.min_bid) ?? num(p.purchase_amount);
  if (v === null) return none;
  if (p.source === "certificate") return { label: "Certificate amount", text: money(v) };
  if (kind === "PUBLISHED_AMOUNT_KIND_UNSPECIFIED") return { label: KIND_NOT_STATED, text: money(v) };
  return { label: MINIMUM_BID_SOURCES.includes(p.source_id) || /min/i.test(column) ? "Minimum bid" : "Opening bid", text: money(v) };
}

// ---- links: https only ----
export function https(u) {
  try {
    const x = new URL(String(u ?? "").trim());
    return x.protocol === "https:" && x.hostname.includes(".") && !x.username && !x.password ? x.href : null;
  } catch { return null; }
}
// The property's own official page when the source has one, else the list it
// is on (the order of scripts/publish_public_listings.py official_link).
export function officialLink(p) {
  const buy = https(p.purchase_url), auction = https(p.url_auction), list = https(p.list_url), doc = https(p.document_url);
  for (const u of [buy, auction]) if (u && u.includes("/property/")) return u;
  return p.source === "auction" ? auction || list || doc || buy : list || auction || doc || buy;
}
const SLUG = { auction: "auctions", laft: "lands", certificate: "certificates" };
export function appLink(p) {
  const page = p.state === "FL" || !/^[A-Z]{2}$/.test(p.state || "") ? "" : p.state.toLowerCase();
  return `${SEARCH_EMAIL.site}/${page}#/${SLUG[p.source] || "lands"}/${encodeURIComponent(String(p.property_id))}`;
}

// ---- one person's alerts -> one entry per listing, with every search it matched ----
export function groupAlerts(items) {
  const by = new Map();
  for (const a of items || []) {
    if (!a || !a.property_id || a.type === "change") continue;
    const g = by.get(a.property_id) || { ...a, searches: [] };
    const s = line(a.search).slice(0, 80);
    if (s && !g.searches.includes(s)) g.searches.push(s);
    g.event = a.event || g.event;      // alerts come oldest first: the latest statement stands
    by.set(a.property_id, g);
  }
  return [...by.values()];
}

// ---- watchlist changes -> one entry per property, the latest statement per field ----
// Only what was recorded, in plain words. Internal codes (source ids, purchase
// path types, publication decisions) are never printed.
const CHANGE_MONEY = { opening_bid: "Published amount", assessed: "Assessed value", taxable_value: "Taxable value", result_amount: "Published result amount" };
const CHANGE_DATE = { sale_date: "Sale date", result_date: "Published result date" };
const CHANGE_TEXT = { acreage: "Acreage", land_use: "Land use", flood_zone: "Flood zone" };
// Days from today (US Eastern) to an ISO date; null when there is no date.
export function daysUntil(iso, now = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  if (!m) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(now));
  return Math.round((Date.UTC(+m[1], m[2] - 1, +m[3]) - Date.parse(today + "T00:00:00Z")) / 86400000);
}
export function changeText(a, now = Date.now()) {
  const f = a.field, from = a.old, to = a.new;
  if (a.kind === "watched_sale_reminder") {
    const d = daysUntil(a.sale_date, now), when = dateText(a.sale_date);
    return d === 1 ? `Sale tomorrow, ${when}. Confirm it with the county before you go.`
      : d === 3 ? `Sale in 3 days, ${when}. Confirm it with the county before you go.`
      : `Sale date: ${when}.`;
  }
  // "Sold for" only from the county's own published result (auction_events, outcome "Auction Sold").
  if (a.event === "result_published" && f === "result_amount" && num(a.sold_amount) !== null) return `Sold for ${money(num(a.sold_amount))} (the county's published result).`;
  if (a.event === "removed") return "No longer on its source's list. This is not a sale or a result.";
  if (a.event === "reactivated") return "On its source's list again.";
  const show = CHANGE_MONEY[f] ? (v) => { const n = num(v); return n === null ? "" : money(n); } : CHANGE_DATE[f] ? dateText : CHANGE_TEXT[f] ? (v) => line(v).slice(0, 80) : null;
  const label = CHANGE_MONEY[f] || CHANGE_DATE[f] || CHANGE_TEXT[f];
  if (a.event === "result_published") return show && show(to) ? `${label}: ${show(to)}` : "The source published a result.";
  if (show) return `${label}: ${show(from) || "not published"} → ${show(to) || "not published"}`;
  if (a.event === "acquisition_path_changed" || a.event === "acquisition_evidence_changed") return "The information on how to buy it was updated.";
  if (a.event === "source_changed") return "Its source information was updated.";
  return "Its availability status was updated.";
}
export function groupChanges(items, now = Date.now()) {
  const by = new Map();
  for (const a of items || []) {
    if (!a || !a.property_id || a.type !== "change") continue;
    const g = by.get(a.property_id) || { ...a, said: new Map() };
    const key = a.kind === "watched_sale_reminder" ? "reminder" : a.event === "removed" || a.event === "reactivated" ? "listed" : a.field || a.event;
    const first = g.said.get(key);
    g.said.delete(key);
    // Two changes of one field in one e-mail: from the first value to the last.
    g.said.set(key, first && a.event === first.event && first.old !== a.new ? { ...a, old: first.old } : a);
    by.set(a.property_id, g);
  }
  return [...by.values()].map((g) => ({ ...g, reminder: g.said.has("reminder"), changes: [...new Set([...g.said.values()].map((x) => changeText(x, now)))] }));
}
export function changeFacts(p) {
  return [[p.state === "LA" ? "Parish" : "County", [line(p.county), line(p.state)].filter(Boolean).join(", ")]];
}

// [label, value] lines for one listing; only what the source published.
export function listingFacts(p) {
  const amt = amountOf(p), asOf = dateText(p.list_as_of);
  const out = [
    [p.state === "LA" ? "Parish" : "County", [line(p.county), line(p.state)].filter(Boolean).join(", ")],
    ["List", p.source === "auction" ? "Auctions" : p.source === "certificate" ? "Liens & Certificates"
      : p.inventory_type === "ADJUDICATED_PROPERTY" ? `Adjudicated property list${asOf ? `, dated ${asOf}` : ""}` : "Available"],
    [amt.label, amt.text],
  ];
  if (p.source === "auction") out.push(["Sale date", dateText(p.sale_date) || "Not published"]);
  const acres = num(p.acreage);
  if (acres !== null) out.push(["Acreage", acres.toLocaleString("en-US", { maximumFractionDigits: 2 })]);
  if (dateText(p.registration_deadline)) out.push(["Registration deadline", dateText(p.registration_deadline)]);
  if (p.searches && p.searches.length) out.push([p.searches.length === 1 ? "Saved search" : "Saved searches", p.searches.join(" · ")]);
  return out;
}

export function unsubscribeUrl(token) { return `${SEARCH_EMAIL.fn}?unsubscribe=${encodeURIComponent(token)}`; }
export function manageUrl() { return `${SEARCH_EMAIL.site}/#/profile?tab=alerts`; }

const plural = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
// "Polk County", "Orleans Parish", "St. Louis City" - the county's own name and unit.
export function countyName(p) {
  const c = line(p && p.county);
  if (!c) return "your counties";
  return /\b(City|County|Parish)$/i.test(c) ? c : `${c} ${p.state === "LA" ? "Parish" : "County"}`;
}
// One block per county, in the order the alerts came: [{ key, name, place, news, changes }].
export function byCounty(news, changes) {
  const out = new Map();
  const get = (p) => {
    const key = `${line(p.state)}|${line(p.county)}`;
    if (!out.has(key)) out.set(key, { key, name: countyName(p), place: [countyName(p), line(p.state)].filter(Boolean).join(", "), news: [], changes: [] });
    return out.get(key);
  };
  const LEDGER_ORDER = { auction: 0, laft: 1, certificate: 2 };
  for (const p of news) get(p).news.push(p);
  for (const p of changes) get(p).changes.push(p);
  for (const g of out.values()) g.news.sort((x, y) => (LEDGER_ORDER[x.source] ?? 3) - (LEDGER_ORDER[y.source] ?? 3));
  return [...out.values()];
}
// "New sale date: Jan 15, 2027 (12 new properties)" - only a date no auction of that county had a day before.
export function newSaleDates(news) {
  const by = new Map();
  for (const p of news) if (p.source === "auction" && p.new_sale_date === true && dateText(p.sale_date)) by.set(p.sale_date, (by.get(p.sale_date) || 0) + 1);
  return [...by.entries()].sort(([a], [b]) => String(a).localeCompare(String(b)))
    .map(([d, n]) => `New sale date scheduled: ${dateText(d)} (${plural(n, "new property", "new properties")} on its list so far)`);
}

// "3 new properties in Polk County", "5 new properties in Polk County and 2 more counties",
// "..., and 1 update on your watchlist", "Sale tomorrow: 1 property on your watchlist".
export function subjectOf(matches, changes, opts = {}) {
  const groups = opts.groups || [], reminders = opts.reminders || 0;
  const withNews = groups.filter((g) => g.news.length).sort((a, b) => b.news.length - a.news.length);
  const c = changes ? plural(changes, "update on your watchlist", "updates on your watchlist") : "";
  if (matches) {
    const top = withNews[0], others = withNews.length - 1;
    const where = top ? ` in ${top.name}${others > 0 ? ` and ${plural(others, "more county", "more counties")}` : ""}` : " for your saved searches";
    const m = `${plural(matches, "new property", "new properties")}${where}`;
    return c ? `${m}, and ${c}` : m;
  }
  if (changes && reminders === changes) {
    return `${opts.tomorrow ? "Sale tomorrow" : "Sale reminder"}: ${plural(changes, "property on your watchlist", "properties on your watchlist")}`;
  }
  return changes ? plural(changes, "property on your watchlist changed", "properties on your watchlist changed") : "";
}

const HOW_OFTEN = { instant: "You get one right after an update finds something, at most one an hour.", weekly: "You get at most one a week.",
  daily: "You get at most one a day." };
export function renderEmail({ items, total, changes, token, frequency, now = Date.now() }) {
  const newAll = groupAlerts(items), chAll = groupChanges(items, now);
  const nNew = newAll.length ? Math.max(Number(total) || 0, newAll.length) : 0;
  const nCh = chAll.length ? Math.max(Number(changes) || 0, chAll.length) : 0;
  const newShown = newAll.slice(0, MAX_SHOWN), chShown = chAll.slice(0, MAX_SHOWN);
  const groups = byCounty(newShown, chShown);
  const reminders = chAll.filter((p) => p.reminder).length;
  const tomorrow = chAll.some((p) => p.reminder && daysUntil(p.sale_date, now) === 1);
  const subject = subjectOf(nNew, nCh, { groups: byCounty(newAll, chAll), reminders, tomorrow });
  const moreText = (n, what) => (n > 0 ? `${plural(n, `more ${what} is`, `more ${what}s are`)} in the app: open Alerts in the account menu.` : "");
  const more = [moreText(nNew - newShown.length, "new listing"), moreText(nCh - chShown.length, "watchlist update")].filter(Boolean);
  const again = (p) => (p.event === "reactivated" ? " (listed again)" : "");
  const unsub = unsubscribeUrl(token), manage = manageUrl();
  const check = "These are the sources' own figures and can change. Confirm the status, the amount and any sale date with the official source before you act. Past results are not a promise of future ones. TAXACQ does not check title.";
  const why = `You turned on alert e-mails on TAXACQ. ${HOW_OFTEN[frequency] || HOW_OFTEN.daily} To change what you get or how often, open Alerts in the account menu.`;
  const blocks = groups.map((g) => ({
    ...g,
    dates: newSaleDates(g.news),
    parts: [
      { head: plural(g.news.length, "new listing", "new listings"), shown: g.news, name: (p) => placeName(p) + again(p), facts: listingFacts, said: () => [] },
      { head: "Your watchlist", shown: g.changes, name: placeName, facts: () => [], said: (p) => p.changes },
    ].filter((x) => x.shown.length),
  }));
  const text = [
    ...blocks.flatMap((g) => [g.place.toUpperCase(), ...g.dates, "",
      ...g.parts.flatMap((x) => [x.head, ...x.shown.flatMap((p) => [x.name(p), ...x.said(p).map((c) => `  ${c}`), ...x.facts(p).map(([k, v]) => `  ${k}: ${v}`),
        `  Official source: ${officialLink(p) || "no link on file"}`, `  In TAXACQ: ${appLink(p)}`, ""])])]),
    ...(more.length ? [...more, ""] : []),
    check, "", why, `Manage alerts: ${manage}`, `Unsubscribe from all alert e-mails: ${unsub}`, `TAXACQ · ${SEARCH_EMAIL.address}`].join("\n");
  const card = (x, p) => {
    const off = officialLink(p), said = x.said(p), facts = x.facts(p);
    return `<div style="border:1px solid #D9DED8;border-radius:8px;padding:14px 16px;margin:0 0 12px">
<p style="margin:0 0 6px;font-size:16px"><b>${esc(x.name(p))}</b></p>
${said.length ? `<p style="margin:0 0 8px;font-size:15px;line-height:1.6">${said.map(esc).join("<br>")}</p>\n` : ""}${facts.length ? `<p style="margin:0 0 8px;font-size:14px;line-height:1.6">${facts.map(([k, v]) => `${esc(k)}: ${esc(v)}`).join("<br>")}</p>\n` : ""}<p style="margin:0;font-size:14px"><a href="${esc(appLink(p))}">Open in TAXACQ</a> &nbsp;·&nbsp; ${off ? `<a href="${esc(off)}">Official source</a>` : "Official source: no link on file"}</p></div>`;
  };
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:20px 14px;font-family:Arial,Helvetica,sans-serif;color:#1F3A2E;background:#ffffff"><div style="max-width:600px;margin:0 auto">
${blocks.map((g) => `<h2 style="font-size:19px;margin:20px 0 6px;padding-bottom:4px;border-bottom:2px solid #1F3A2E">${esc(g.place)}</h2>
${g.dates.map((d) => `<p style="font-size:15px;margin:0 0 8px;padding:8px 10px;background:#F3F1EA;border-radius:6px"><b>${esc(d)}</b></p>`).join("\n")}
${g.parts.map((x) => `<h3 style="font-size:15px;margin:12px 0 8px;text-transform:uppercase;letter-spacing:.04em;color:#56695E">${esc(x.head)}</h3>
${x.shown.map((p) => card(x, p)).join("\n")}`).join("\n")}`).join("\n")}
${more.map((m) => `<p style="font-size:14px">${esc(m)}</p>`).join("\n")}
<p style="font-size:13px;color:#56695E">${esc(check)}</p>
<p style="color:#56695E;font-size:12px;margin-top:24px">${esc(why)} <a href="${esc(manage)}">Manage alerts</a> · <a href="${esc(unsub)}">Unsubscribe from all alert e-mails</a>.<br>TAXACQ · ${esc(SEARCH_EMAIL.address)}</p>
</div></body></html>`;
  return { subject, html, text, headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
}

// One processing call. Returns counts only, never an address.
// db: { mode() -> off | test | on, preview() -> { sending, counts }, claim(limit) -> rows,
//       finish(batch, attempt, outcome, messageId, error, maybeDelivered) -> bool }
export async function runSavedSearchEmails({ configured = true, dryRun = false, db, send, limit = 25, pause = async () => {} }) {
  if (dryRun) { const p = (await db.preview()) || {}; return { ...p, mode: "dry_run", sending: sendingMode(p.sending) }; }
  const sending = sendingMode(await db.mode());
  const counts = { mode: "send", sending, claimed: 0, sent: 0, failed: 0, skipped: 0, stale: 0 };
  if (sending === "off") return counts;
  if (!configured) return { ...counts, error: "NOT_CONFIGURED" };   // claim nothing that cannot be sent
  const rows = (await db.claim(limit)) || [];
  counts.claimed = rows.length;
  let tried = 0;
  for (const r of rows) {
    let outcome = "skipped", id = null, error = null, maybe = false;
    if (!validEmail(r.email)) error = "NO_VALID_EMAIL";
    else if (!UUID_RX.test(String(r.token))) error = "NO_TOKEN";
    else if (!groupAlerts(r.items).length && !groupChanges(r.items).length) error = "NOTHING_TO_SHOW";
    else {
      if (tried++) await pause();                        // the provider limits requests per second
      const m = renderEmail(r);
      const res = await send({ from: SEARCH_EMAIL.from, replyTo: SEARCH_EMAIL.replyTo, to: r.email.trim(), subject: m.subject,
        html: m.html, text: m.text, headers: m.headers, idempotencyKey: `saved-search-${r.batch_id}` });
      if (res && res.ok) { outcome = "sent"; id = res.id || null; }
      // A retry whose key the provider already holds: the first attempt was accepted.
      else if (res && res.code === "HTTP_409" && r.attempt > 1) outcome = "sent";
      else { outcome = "failed"; error = (res && res.code) || "UNKNOWN"; maybe = error === "NETWORK" || error === "UNKNOWN"; }
    }
    if (!(await db.finish(r.batch_id, r.attempt, outcome, id, error, maybe))) counts.stale++;
    counts[outcome]++;
  }
  return counts;
}

export { sendViaResend, UUID_RX };
