// supabase/functions/_shared/saved_search_email_core.js
//
// One e-mail a day, at most, with the new matches of a person's saved searches.
// Pure JS with injected I/O, so node --test runs it
// (tests/billing/saved_search_email.test.mjs) and saved-search-email/index.ts
// only wires the real database and Resend.
//
// The matches are the in-app alerts scripts/detect_property_changes.py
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
  pa_fayette_repository: ["BID_SUBMISSION", "Minimum bid"],
  mn_ramsey_tax_forfeit: ["MINIMUM_BID", "Minimum bid"],
  sc_horry_forfeited_land: ["BID_SUBMISSION", "Minimum bid"],
  tn_shelby_landbank: ["OFFER_NEGOTIATED", "Asking price (Land Bank portal)"],
  tx_pbfcm: ["OFFER_NEGOTIATED", "Listed amount (vendor resale list)"],
  tx_mvba: ["OFFER_NEGOTIATED", "Original minimum bid (vendor trust list)"],
  mo_kc_landbank: ["OFFER_NEGOTIATED", "Asking price (Land Bank portal)"],
  pa_pittsburgh_city_property: ["OFFER_NEGOTIATED", "Asking price (City property portal)"],
  mi_wayne_county_landbank: ["OFFER_NEGOTIATED", "Asking price (Land Bank portal)"],
  mi_calhoun_landbank: ["OFFER_NEGOTIATED", "Asking price (Land Bank portal)"],
  mi_tax_sale_info_surplus: ["MINIMUM_BID", "Minimum bid (surplus catalog)"],
  mn_hubbard_tfl_otc: ["MINIMUM_BID", "Minimum bid (tax-forfeited land)"],
  az_maricopa_tax_deeded_land: ["OFFER_NEGOTIATED", "Total due at conveyance to State (county list)"],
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
    if (!a || !a.property_id) continue;
    const g = by.get(a.property_id) || { ...a, searches: [] };
    const s = line(a.search).slice(0, 80);
    if (s && !g.searches.includes(s)) g.searches.push(s);
    g.event = a.event || g.event;      // alerts come oldest first: the latest statement stands
    by.set(a.property_id, g);
  }
  return [...by.values()];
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
  if (dateText(p.registration_deadline)) out.push(["Registration deadline", dateText(p.registration_deadline)]);
  if (p.searches && p.searches.length) out.push([p.searches.length === 1 ? "Saved search" : "Saved searches", p.searches.join(" · ")]);
  return out;
}

export function unsubscribeUrl(token) { return `${SEARCH_EMAIL.fn}?unsubscribe=${encodeURIComponent(token)}`; }

export function renderEmail({ items, total, token }) {
  const all = groupAlerts(items);
  const shown = all.slice(0, MAX_SHOWN);
  const n = Math.max(Number(total) || 0, all.length), more = n - shown.length;
  const subject = `${n.toLocaleString("en-US")} new match${n === 1 ? "" : "es"} for your saved searches`;
  const unsub = unsubscribeUrl(token);
  const intro = "New on the list, or listed again, and matching a search you saved on TAXACQ.";
  const moreText = more > 0 ? `${more.toLocaleString("en-US")} more ${more === 1 ? "is" : "are"} in the app: open Alerts in the account menu.` : "";
  const check = "These are the sources' own figures and can change. Confirm the status, the amount and any sale date with the official source before you act. TAXACQ does not check title.";
  const why = "You turned on e-mail for your saved searches on TAXACQ. You get at most one a day.";
  const again = (p) => (p.event === "reactivated" ? " (listed again)" : "");
  const text = [intro, "",
    ...shown.flatMap((p) => [placeName(p) + again(p), ...listingFacts(p).map(([k, v]) => `  ${k}: ${v}`),
      `  Official source: ${officialLink(p) || "no link on file"}`, `  In TAXACQ: ${appLink(p)}`, ""]),
    ...(moreText ? [moreText, ""] : []),
    check, "", why, `Unsubscribe: ${unsub}`, `TAXACQ · ${SEARCH_EMAIL.address}`].join("\n");
  const card = (p) => {
    const off = officialLink(p);
    return `<div style="border:1px solid #D9DED8;border-radius:8px;padding:14px 16px;margin:0 0 12px">
<p style="margin:0 0 6px;font-size:16px"><b>${esc(placeName(p))}</b>${again(p)}</p>
<p style="margin:0 0 8px;font-size:14px;line-height:1.6">${listingFacts(p).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join("<br>")}</p>
<p style="margin:0;font-size:14px">${off ? `<a href="${esc(off)}">Official source</a>` : "Official source: no link on file"} &nbsp;·&nbsp; <a href="${esc(appLink(p))}">Open in TAXACQ</a></p></div>`;
  };
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:20px 14px;font-family:Arial,Helvetica,sans-serif;color:#1F3A2E;background:#ffffff"><div style="max-width:600px;margin:0 auto">
<p style="font-size:15px">${esc(intro)}</p>
${shown.map(card).join("\n")}
${moreText ? `<p style="font-size:14px">${esc(moreText)}</p>\n` : ""}<p style="font-size:13px;color:#56695E">${esc(check)}</p>
<p style="color:#56695E;font-size:12px;margin-top:24px">${esc(why)} <a href="${esc(unsub)}">Unsubscribe</a>.<br>TAXACQ · ${esc(SEARCH_EMAIL.address)}</p>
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
    else if (!groupAlerts(r.items).length) error = "NOTHING_TO_SHOW";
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
