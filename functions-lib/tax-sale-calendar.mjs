// Tax sale calendar rows (2026-12-27). The page around the calendar is static (scripts/build_public_guides.py writes
// tax-sale-calendar/*.html, with no dated data); this module fills in the upcoming sale rows between the
// <!-- calendar:start --> / <!-- calendar:end --> markers from the published calendar-v1.json
// (scripts/publish_public_listings.py). One line per county and sale day: the date, the county, the kind of sale,
// how many properties are listed, the sale's official page and TAXACQ's county guide. Never a property.
// Pure: functions/tax-sale-calendar/[[path]].js calls it; tests/calendar/calendar.test.mjs tests it.

export const CAL_URL = "https://cqnnnvpbocafuvpzfbzu.supabase.co/storage/v1/object/public/public-listings/calendar-v1.json";
const START = "<!-- calendar:start -->", END = "<!-- calendar:end -->";
const STALE_DAYS = 7;          // the same rule as the signed-out sale calendar (listings.js drawCalendar)
const SITE = "https://taxacq.com";

const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const https = u => (typeof u === "string" && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null);
const isoDay = d => d.toISOString().slice(0, 10);
const longDay = iso => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthName = iso => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const plural = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const place = (county, unit) => (/ City$/.test(county) ? county : `${county} ${unit}`);

export function readConfig(html) {
  const m = /<script type="application\/json" id="cal-config">([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  try { return JSON.parse(m[1].replace(/<\\\//g, "</")); } catch { return null; }
}

// The upcoming sales a page shows: its states, today through the window, a well-formed date and county only.
export function upcoming(doc, cfg, now) {
  if (!doc || !Array.isArray(doc.sales) || !cfg) return [];
  const today = isoDay(now);
  const last = isoDay(new Date(now.getTime() + (cfg.window_days || 120) * 86400000));
  return doc.sales
    .filter(s => s && cfg.states[s.state] && typeof s.county === "string" && s.county
      && /^\d{4}-\d{2}-\d{2}$/.test(s.date || "") && s.date >= today && s.date <= last)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.state + a.county).localeCompare(b.state + b.county)));
}

function eventLd(s, st) {
  const where = place(s.county, st.unit);
  const ev = {
    "@type": "Event",
    name: `${where} ${st.noun.toLowerCase()}`,
    startDate: s.date,
    eventStatus: "https://schema.org/EventScheduled",
    location: { "@type": "Place", name: `${where}, ${st.name}`, address: { "@type": "PostalAddress", addressRegion: s.state, addressCountry: "US" } },
    description: `${st.noun} in ${where}, ${st.name}` + (Number.isInteger(s.properties) && s.properties > 0 ? `: ${plural(s.properties, "property", "properties")} on the list.` : "."),
  };
  if (https(s.url)) ev.url = s.url;
  return ev;
}

export function renderSales(doc, cfg, now) {
  const scopeName = cfg.scope === "ALL" ? "these states" : (cfg.states[cfg.scope] || {}).name || "this state";
  if (!doc || !doc.generated_at || !Array.isArray(doc.sales)) return null;
  const age = (now - new Date(doc.generated_at)) / 86400000;
  if (!(age < STALE_DAYS)) {
    return `<div class="cal-sales" id="calSales"><p class="g-none">The sale dates have not been updated since ${esc(String(doc.generated_at).slice(0, 10))}, so they are not shown. Check each county's own page through its guide.</p></div>`;
  }
  const list = upcoming(doc, cfg, now);
  const checked = longDay(String(doc.generated_at).slice(0, 10));
  if (!list.length) {
    return `<div class="cal-sales" id="calSales"><p class="g-none">No upcoming sale dates for ${esc(scopeName)} on the lists TAXACQ reads right now (checked ${esc(checked)}). Many counties sell once a year: the guide below says how each sets its sale day.</p></div>`;
  }
  const counties = new Set(list.map(s => s.state + "|" + s.county)).size;
  const showState = cfg.scope === "ALL";
  const unitWord = showState ? "County" : ((cfg.states[cfg.scope] || {}).unit || "County");
  const out = [`<div class="cal-sales" id="calSales">`,
    `<p class="cal-count">${esc(plural(list.length, "sale day", "sale days"))} in ${esc(plural(counties, unitWord.toLowerCase(), unitWord === "Parish" ? "parishes" : "counties"))}, checked ${esc(checked)}. A county can postpone or cancel a sale: its official page governs.</p>`,
    `<p class="cal-go"><a class="g-primary" href="${esc((cfg.scope === "ALL" ? "/" : (cfg.states[cfg.scope] || {}).app || "/") + (cfg.signup || ""))}">See the properties - free account</a></p>`];
  let month = "";
  for (const s of list) {
    const st = cfg.states[s.state];
    const m = monthName(s.date);
    if (m !== month) {
      if (month) out.push("</tbody></table>");
      month = m;
      out.push(`<h2 class="cal-month">${esc(m)}</h2>`,
        `<table class="cal-table"><thead><tr><th scope="col">Date</th><th scope="col">${showState ? "County / state" : esc(st.unit)}</th><th scope="col">Sale</th><th scope="col">Properties listed</th><th scope="col">Official page</th><th scope="col">Guide</th></tr></thead><tbody>`);
    }
    const where = place(s.county, st.unit);
    const props = Number.isInteger(s.properties) && s.properties > 0 ? plural(s.properties, "property", "properties") : "Not stated";
    const official = https(s.url) ? `<a href="${esc(s.url)}" rel="noopener" referrerpolicy="origin">Official sale page</a>` : "See the county's own page";
    const guide = st.guides && st.guides[s.county] ? `<a href="${esc(st.guides[s.county])}">${esc(where)} guide</a>` : `<a href="${esc(st.state_guide)}">${esc(st.name)} guide</a>`;
    const county = showState ? `<a href="${esc(st.page)}">${esc(where)}, ${esc(s.state)}</a>` : esc(where);
    out.push(`<tr><td><time datetime="${esc(s.date)}">${esc(longDay(s.date))}</time></td><td>${county}</td><td>${esc(st.noun)}</td><td>${esc(props)}</td><td>${official}</td><td>${guide}</td></tr>`);
  }
  out.push("</tbody></table>");
  const ld = { "@context": "https://schema.org", "@graph": list.slice(0, 200).map(s => eventLd(s, cfg.states[s.state])) };
  out.push(`<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`);
  out.push("</div>");
  return out.join("\n");
}

// The page with its rows filled in; the page unchanged when it carries no markers or the data cannot be used.
export function renderCalendarPage(html, doc, now) {
  const a = html.indexOf(START), b = html.indexOf(END);
  if (a < 0 || b < a) return html;
  const cfg = readConfig(html);
  if (!cfg) return html;
  const rows = renderSales(doc, cfg, now);
  if (rows == null) return html;
  return html.slice(0, a + START.length) + "\n" + rows + "\n" + html.slice(b);
}

export { SITE };
