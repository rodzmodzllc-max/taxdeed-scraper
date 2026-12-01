// supabase/functions/_shared/guide_notify_core.js
//
// "Notify me when <county> lists properties" from the public county guides
// (migration 048). Pure JS with injected I/O, so node --test runs it
// (tests/billing/guide_notify.test.mjs) and guide-notify/index.ts only wires
// the real database and Resend.
//
// Flow:
//   1. A guide page's plain HTML form POSTs here (no script on the page).
//      parseSignup() validates; a filled honeypot or a bad field is refused.
//      A new request gets ONE confirmation e-mail (double opt-in). Repeating
//      the form never sends a second one.
//   2. The link in that e-mail confirms the request.
//   3. process (called after each harvest) alerts confirmed requests once,
//      the first time that state / county / list has customer-visible
//      listings (public.guide_notify_due()).
//   Every e-mail carries an unsubscribe link.
// Nothing logs an address.

import { esc, sendViaResend } from "./approval_notify_core.js";

export const GUIDE_NOTIFY = Object.freeze({
  from: "TAXACQ <info@taxacq.com>",
  replyTo: "info@taxacq.com",
  site: "https://taxacq.com",
  address: "6175 NW 167th Ave, Hialeah, FL 33015",
  fn: "https://cqnnnvpbocafuvpzfbzu.supabase.co/functions/v1/guide-notify",
});

export const LEDGERS = Object.freeze({
  ANY: "any list",
  AUCTIONS: "tax sales",
  AVAILABLE: "properties available to buy",
  LIENS_CERTIFICATES: "tax liens and certificates",
});

const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const STATE_RX = /^[A-Z]{2}$/;
const COUNTY_RX = /^[A-Za-z0-9 .'\-]{1,80}$/;
const RETURN_RX = /^\/guides\/[a-z0-9\-\/]*$/;

// Form fields -> { ok, request, back } or { ok:false, code, back }.
export function parseSignup(form) {
  const get = (k) => String(form.get(k) ?? "").trim();
  const back = RETURN_RX.test(get("return")) ? get("return") : "/guides/";
  if (get("website")) return { ok: false, code: "honeypot", back };
  const email = get("email").toLowerCase();
  const state = get("state").toUpperCase();
  const county = get("county");
  const ledger = get("ledger") || "ANY";
  if (!email || email.length > 254 || !EMAIL_RX.test(email)) return { ok: false, code: "email", back };
  if (!STATE_RX.test(state)) return { ok: false, code: "state", back };
  if (county && !COUNTY_RX.test(county)) return { ok: false, code: "county", back };
  if (!Object.prototype.hasOwnProperty.call(LEDGERS, ledger)) return { ok: false, code: "ledger", back };
  return { ok: true, request: { email, state, county, ledger }, back };
}

export function placeText(r, stateName) {
  const st = stateName || r.state;
  return r.county ? `${r.county}, ${st}` : st;
}

function footer(token) {
  const unsub = `${GUIDE_NOTIFY.fn}?unsubscribe=${token}`;
  return {
    html: `<p style="color:#56695E;font-size:12px;margin-top:24px">You asked for this alert on a TAXACQ county guide. <a href="${unsub}">Unsubscribe</a>.<br>TAXACQ · ${esc(GUIDE_NOTIFY.address)}</p>`,
    text: `\n\nYou asked for this alert on a TAXACQ county guide. Unsubscribe: ${unsub}\nTAXACQ · ${GUIDE_NOTIFY.address}`,
  };
}

export function confirmEmail(r) {
  const where = placeText(r);
  const link = `${GUIDE_NOTIFY.fn}?confirm=${r.token}`;
  const what = LEDGERS[r.ledger];
  const f = footer(r.token);
  return {
    subject: `Confirm your TAXACQ alert for ${where}`,
    html: `<p>Please confirm you want one e-mail when TAXACQ lists ${esc(what)} in ${esc(where)}.</p>
<p><a href="${link}" style="display:inline-block;background:#1F3A2E;color:#F8F8F5;padding:10px 18px;border-radius:999px;text-decoration:none">Confirm my alert</a></p>
<p>If you did not ask for this, ignore this e-mail and nothing more will be sent.</p>${f.html}`,
    text: `Please confirm you want one e-mail when TAXACQ lists ${what} in ${where}.\n\nConfirm: ${link}\n\nIf you did not ask for this, ignore this e-mail and nothing more will be sent.${f.text}`,
  };
}

export function alertEmail(r) {
  const where = placeText(r);
  const what = LEDGERS[r.ledger];
  const n = Number(r.listings) || 0;
  const page = `${GUIDE_NOTIFY.site}/${r.state === "FL" ? "" : r.state.toLowerCase()}`;
  const f = footer(r.token);
  const count = `${n.toLocaleString("en-US")} listing${n === 1 ? "" : "s"}`;
  return {
    subject: `TAXACQ now lists ${what} in ${where}`,
    html: `<p>TAXACQ now has ${count} in ${esc(where)} (${esc(what)}), each with its official source and the office's own process for buying it.</p>
<p><a href="${page}" style="display:inline-block;background:#1F3A2E;color:#F8F8F5;padding:10px 18px;border-radius:999px;text-decoration:none">See the listings</a></p>
<p>This is the only alert you will get for this list.</p>${f.html}`,
    text: `TAXACQ now has ${count} in ${where} (${what}), each with its official source and the office's own process for buying it.\n\nSee the listings: ${page}\n\nThis is the only alert you will get for this list.${f.text}`,
  };
}

// Store a request and send its confirmation once. db: { insertRequest(r) -> row|null (null = already on file),
// markConfirmSent(id), markError(id, code), recentCount(email) -> n }.
export async function handleSignup({ form, db, send }) {
  const p = parseSignup(form);
  if (!p.ok) return { result: p.code === "honeypot" ? "ok" : "bad", back: p.back };
  if ((await db.recentCount(p.request.email)) >= 5) return { result: "ok", back: p.back };
  const row = await db.insertRequest(p.request);
  if (!row) return { result: "ok", back: p.back };
  const m = confirmEmail(row);
  const res = await send({ from: GUIDE_NOTIFY.from, replyTo: GUIDE_NOTIFY.replyTo, to: row.email, subject: m.subject,
    html: m.html, text: m.text, idempotencyKey: `guide-confirm-${row.id}` });
  if (res.ok) await db.markConfirmSent(row.id); else await db.markError(row.id, res.code);
  return { result: "ok", back: p.back };
}

// Alert confirmed requests whose list now has listings. db: { due(limit), markNotified(id), markError(id, code) }.
export async function processDue({ db, send, limit = 50 }) {
  const counts = { due: 0, sent: 0, failed: 0 };
  const rows = await db.due(limit);
  counts.due = rows.length;
  for (const r of rows) {
    const m = alertEmail(r);
    const res = await send({ from: GUIDE_NOTIFY.from, replyTo: GUIDE_NOTIFY.replyTo, to: r.email, subject: m.subject,
      html: m.html, text: m.text, idempotencyKey: `guide-alert-${r.id}` });
    if (res.ok) { await db.markNotified(r.id); counts.sent++; } else { await db.markError(r.id, res.code); counts.failed++; }
  }
  return counts;
}

export const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export { sendViaResend };
