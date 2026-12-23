// Anonymous ref-visit counting (migration 069). Pure logic, node-tested
// (tests/billing/ref_visit.test.mjs); the edge function only adds the database.
//
// A visit is { ref, page }: the ref code as boot.js read it from the link, and
// the page path. Nothing else is accepted or stored.

export const REF_RX = /^[a-z0-9_-]{1,40}$/;
export const PAGE_RX = /^\/[A-Za-z0-9/_.-]{0,159}$/;
export const ALLOWED_ORIGINS = new Set(["https://taxacq.com", "https://www.taxacq.com", "https://rodz-taxdeeds.pages.dev"]);

/** The visit to store, or null when the body is not a valid visit. */
export function parseVisit(text) {
  let body;
  try { body = JSON.parse(String(text || "").slice(0, 600)); } catch { return null; }
  if (!body || typeof body !== "object") return null;
  const ref = String(body.ref || "").toLowerCase();
  let page = String(body.page || "/");
  page = page.split(/[?#]/)[0] || "/";
  if (!REF_RX.test(ref) || !PAGE_RX.test(page)) return null;
  return { ref, page };
}

export function corsHeaders(origin) {
  const h = { "Vary": "Origin" };
  if (ALLOWED_ORIGINS.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "content-type";
  }
  return h;
}

/** Handle one request: returns { status, store } where store is the row to insert (or null). */
export function handle(method, origin, text) {
  if (method === "OPTIONS") return { status: 204, store: null };
  if (method !== "POST") return { status: 405, store: null };
  if (origin && !ALLOWED_ORIGINS.has(origin)) return { status: 403, store: null };
  const v = parseVisit(text);
  return v ? { status: 204, store: v } : { status: 400, store: null };
}
