// supabase/functions/_shared/company_listing_core.js
//
// "List your company" (migration 055). Pure JS with injected I/O, so node --test
// runs it (tests/billing/company_listing.test.mjs) and company-listing/index.ts
// only wires the real database. Same pattern as guide_notify_core.js: a plain
// HTML form, a honeypot, a limit per e-mail address, and a repeat that looks
// accepted. It sends no e-mail and logs no address.
//
// parseListing() builds the row field by field: a status, a "sponsored" mark or
// anything else a visitor adds to the form is never read.

export const LISTING = Object.freeze({ site: "https://taxacq.com", page: "/list-your-company", perEmailHour: 5, perHour: 60, maxCounties: 80 });

export const SERVICES = Object.freeze(["title", "survey", "attorney", "insurance", "property_check", "cleanup_repairs", "other"]);
// The states the app covers (a test pins this to states.PRODUCTION_STATES).
export const STATES = Object.freeze(["FL", "TX", "LA", "MI", "WY", "SC", "CO", "WI", "MO", "OK", "PA", "MN", "TN", "AZ", "AL"]);

const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_RX = /^[0-9+(). -]{7,30}( ?(x|ext\.?) ?[0-9]{1,6})?$/;
const COUNTY_RX = /^[A-Za-z][A-Za-z0-9 .'\-]{0,59}$/;

const oneLine = (v) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

function websiteOf(v) {
  if (!v) return "";
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.\-]*:/i.test(v) ? v : `https://${v}`); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || !/\.[a-z]{2,}$/i.test(u.hostname)) return null;
  return u.href.length <= 300 && !/["'<>\s]/.test(u.href) ? u.href : null;
}

// "Bay County, Gulf county; Bay" -> ["Bay", "Gulf"]; null when a name is not one.
export function countiesOf(v) {
  const out = [], seen = new Set();
  for (const part of String(v ?? "").split(/[,;\r\n]+/)) {
    const c = oneLine(part).replace(/\s+(county|parish)$/i, "");
    if (!c) continue;
    if (!COUNTY_RX.test(c)) return null;
    if (!seen.has(c.toLowerCase())) { seen.add(c.toLowerCase()); out.push(c); }
  }
  return out.length <= LISTING.maxCounties ? out : null;
}

// Form fields -> { ok, row } or { ok:false, code }. The honeypot is
// "company_fax" here because "website" is a real field of this form.
export function parseListing(form) {
  const get = (k) => oneLine(form.get(k));
  const bad = (code) => ({ ok: false, code });
  if (get("company_fax")) return bad("honeypot");
  const row = {
    company_name: get("company_name"), service: get("service"), state: get("state").toUpperCase(),
    whole_state: get("whole_state") === "yes", counties: countiesOf(form.get("counties")),
    phone: get("phone"), website: websiteOf(get("website")), contact_email: get("email").toLowerCase(),
    licence_number: get("licence_number"), licence_office: get("licence_office"), description: get("description"),
  };
  if (row.company_name.length < 2 || row.company_name.length > 120) return bad("company_name");
  if (!SERVICES.includes(row.service)) return bad("service");
  if (!STATES.includes(row.state)) return bad("state");
  if (!row.counties) return bad("counties");
  if (row.whole_state) row.counties = [];
  else if (!row.counties.length) return bad("counties");
  if (row.phone && !PHONE_RX.test(row.phone)) return bad("phone");
  if (row.website === null) return bad("website");
  if (!row.phone && !row.website) return bad("contact");
  if (!row.contact_email || row.contact_email.length > 254 || !EMAIL_RX.test(row.contact_email)) return bad("email");
  if (row.licence_number.length > 60 || row.licence_office.length > 120) return bad("licence");
  if (row.description.length > 400) return bad("description");
  if (get("represents") !== "yes" || get("terms") !== "yes") return bad("terms");
  return { ok: true, row };
}

// db: { recentCount(email|null) -> n in the last hour, insertListing(row) -> true, or false when already waiting }.
export async function handleListing({ form, db, now = () => new Date() }) {
  const p = parseListing(form);
  if (!p.ok) return { result: p.code === "honeypot" ? "ok" : "bad", code: p.code };
  if ((await db.recentCount(p.row.contact_email)) >= LISTING.perEmailHour) return { result: "ok", code: "email_limit" };
  // The whole form's limit answers "try later": a real company must not think it was received.
  if ((await db.recentCount(null)) >= LISTING.perHour) return { result: "busy", code: "hour_limit" };
  const stored = await db.insertListing({ ...p.row, accepted_terms_at: now().toISOString() });
  return { result: "ok", code: stored ? "stored" : "repeat" };
}

export function returnPath(result) {
  return LISTING.page + (result === "ok" ? "#sent" : result === "busy" ? "#busy" : "#problem");
}
