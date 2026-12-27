// Cloudflare Pages Function for /tax-sale-calendar/* (2026-12-27). Serves the static page (built by
// scripts/build_public_guides.py) with the upcoming sale rows filled in from the published calendar-v1.json, so the
// dates are in the HTML search engines read, and stay current with each harvest without any data in this repository.
// Anything unexpected returns the static page unchanged.
import { CAL_URL, renderCalendarPage } from "../../functions-lib/tax-sale-calendar.mjs";

export async function onRequest(ctx) {
  const asset = await ctx.env.ASSETS.fetch(ctx.request);
  if (ctx.request.method !== "GET" || asset.status !== 200 || !(asset.headers.get("content-type") || "").includes("text/html")) return asset;
  const html = await asset.text();
  let doc = null;
  try {
    const r = await fetch(CAL_URL, { cf: { cacheTtl: 600, cacheEverything: true } });
    if (r.ok) doc = await r.json();
  } catch { /* the static page stands on its own */ }
  let out = html;
  try { out = renderCalendarPage(html, doc, new Date()); } catch { out = html; }
  const headers = new Headers(asset.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("cache-control", "public, max-age=600");
  return new Response(out, { status: 200, headers });
}
