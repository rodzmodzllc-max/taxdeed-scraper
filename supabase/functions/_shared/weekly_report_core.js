// supabase/functions/_shared/weekly_report_core.js
//
// "New this week": the free weekly e-mail (migration 067). Pure JS with
// injected I/O, so node --test runs it (tests/billing/weekly_report.test.mjs)
// and weekly-report/index.ts only wires the real database and Resend.
//
//   1. A plain HTML form on a public page POSTs an address and, if chosen,
//      states. The database decides whether a confirmation may go out.
//   2. The link in that e-mail confirms it (double opt-in).
//   3. process (Monday morning, .github/workflows/weekly-report.yml) e-mails
//      each confirmed person once a week.
//
// The content is two public files of counts, new-v1.json and calendar-v1.json
// (scripts/publish_public_listings.py): never a property. Without a new-v1.json
// from the last 3 days nobody is e-mailed, and a person whose states have
// nothing new is skipped that week. "New" means new on TAXACQ, which is not
// always new at the county. Nothing is estimated and nothing logs an address.

import { esc, validEmail, sendViaResend } from "./approval_notify_core.js";
import { GUIDE_NOTIFY, UUID_RX } from "./guide_notify_core.js";

export const WEEKLY = Object.freeze({
  from: GUIDE_NOTIFY.from,
  replyTo: GUIDE_NOTIFY.replyTo,
  site: GUIDE_NOTIFY.site,
  address: GUIDE_NOTIFY.address,   // the postal address the guide alerts already print
  fn: "https://cqnnnvpbocafuvpzfbzu.supabase.co/functions/v1/weekly-report",
});
export const MAX_AGE_DAYS = 3;
export const SALE_DAYS_AHEAD = 30;
const MAX_SALES = 6;

// The states with a public listings page (a test pins them to public/buyers-guide.json).
export const STATES = Object.freeze({
  AL: "Alabama", AZ: "Arizona", CO: "Colorado", FL: "Florida", LA: "Louisiana", MI: "Michigan", MN: "Minnesota", MO: "Missouri",
  OK: "Oklahoma", PA: "Pennsylvania", SC: "South Carolina", TN: "Tennessee", TX: "Texas", WI: "Wisconsin", WY: "Wyoming",
});

// One a week, in turn. Each links to a page of ours that says the same thing at length.
export const TIPS = Object.freeze([
  ["An opening bid is not a price. It is where bidding starts, and a property can sell for much more.", "/learn/auctions-buy", "How an auction works"],
  ["In some states the old owner can still take the property back after the sale.", "/guides/redemption", "The rule in each state"],
  ["Sale dates change, and properties drop out when the owner pays. Check the official page the day before.", "/listings/sale-calendar", "Upcoming sale dates"],
  ["Some counties sell property directly from a list, with no auction.", "/learn/available-buy", "How buying from a list works"],
  ["Other debts and title problems can stay with a property after a tax sale. TAXACQ does not check title.", "/learn/auctions-risks", "What to check before you bid"],
  ["A tax lien certificate is not the property. You pay a tax debt; you do not get the land that day.", "/guides/lien-states", "Which states sell them"],
  ["Each county has its own steps for registering, paying and getting the deed.", "/guides/", "The county guides"],
  ["New to tax sales? Learn the kinds of sale before you choose a county.", "/guides/start", "Start here"],
]);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const parts = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? "")); return m && MONTHS[m[2] - 1] ? m : null; };
export function dateText(iso) { const m = parts(iso); return m ? `${MONTHS[m[2] - 1]} ${Number(m[3])}, ${m[1]}` : ""; }
const dayText = (iso) => { const m = parts(iso); return `${DAYS[new Date(`${m[0]}T12:00:00Z`).getUTCDay()]}, ${MONTHS[m[2] - 1]} ${Number(m[3])}`; };
// Today in US Eastern, as YYYY-MM-DD.
export const easternDay = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const count = (v) => (Number.isInteger(v) && v > 0 ? v : 0);
const num = (n) => n.toLocaleString("en-US");
const name = (v) => String(v ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, 80);
const list = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

// ---- the form ----
export function parseSignup(form) {
  const get = (k) => String(form.get(k) ?? "").trim();
  if (get("website")) return { ok: false, code: "honeypot" };
  const email = get("email").toLowerCase();
  if (email.length > 254 || !validEmail(email)) return { ok: false, code: "email" };
  const raw = form.getAll("states").map((s) => String(s).trim().toUpperCase()).filter(Boolean);
  if (raw.some((s) => !Object.prototype.hasOwnProperty.call(STATES, s))) return { ok: false, code: "state" };
  const states = [...new Set(raw)].sort();
  return { ok: true, email, states: states.length === Object.keys(STATES).length ? [] : states };
}

// db: { mode(), subscribe(email, states) -> row | null, confirmFailed(id, code) }. -> "ok" | "closed" | "bad"
// The page never says whether an address is on file or belongs to an administrator.
export async function handleSignup({ form, db, send }) {
  const p = parseSignup(form);
  if (!p.ok) return p.code === "honeypot" ? "ok" : "bad";
  const open = (await db.mode()) === "on";
  const row = await db.subscribe(p.email, p.states);
  if (row) {
    const m = confirmEmail(row);
    const res = await send({ from: WEEKLY.from, replyTo: WEEKLY.replyTo, to: row.email, subject: m.subject, html: m.html, text: m.text,
      headers: m.headers, idempotencyKey: `weekly-confirm-${row.confirm_token}` });
    if (!res.ok) { await db.confirmFailed(row.id, res.code); if (open) return "bad"; }
  }
  return open ? "ok" : "closed";
}

// ---- both e-mails ----
export const unsubscribeUrl = (token) => `${WEEKLY.fn}?unsubscribe=${encodeURIComponent(token)}`;
const headersOf = (token) => ({ "List-Unsubscribe": `<${unsubscribeUrl(token)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
export const statesText = (states) => (states && states.length ? list(states.map((s) => STATES[s] || s)) : "every state we cover");
const button = (href, text) => `<p style="margin:20px 0"><a href="${esc(href)}" style="display:inline-block;background:#1F3A2E;color:#F8F8F5;padding:12px 20px;border-radius:999px;text-decoration:none">${esc(text)}</a></p>`;
const page = (subject, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:20px 14px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1F3A2E;background:#ffffff"><div style="max-width:600px;margin:0 auto">
${body}
</div></body></html>`;
const foot = (why, token) => ({
  html: `<p style="color:#56695E;font-size:12px;margin-top:24px">${esc(why)} <a href="${esc(unsubscribeUrl(token))}">Unsubscribe</a>.<br>TAXACQ · ${esc(WEEKLY.address)}</p>`,
  text: `${why}\nUnsubscribe: ${unsubscribeUrl(token)}\nTAXACQ · ${WEEKLY.address}`,
});

export function confirmEmail(r) {
  const link = `${WEEKLY.fn}?confirm=${encodeURIComponent(r.confirm_token)}`;
  const subject = "Confirm your weekly TAXACQ e-mail";
  const ask = `Please confirm that you want "New this week" from TAXACQ for ${statesText(r.states)}.`;
  const what = "It is free and comes on Monday mornings: how many properties are new on TAXACQ in each county, and the next sale dates. In a week with nothing new, we send nothing.";
  const not = "If you did not ask for this, ignore this e-mail and nothing changes.";
  const f = foot("Someone entered this address on taxacq.com.", r.token);
  return { subject, headers: headersOf(r.token),
    html: page(subject, `<p>${esc(ask)}</p>\n<p>${esc(what)}</p>\n${button(link, "Confirm")}\n<p>${esc(not)}</p>\n${f.html}`),
    text: [ask, "", what, "", `Confirm: ${link}`, "", not, "", f.text].join("\n") };
}

// ---- the content ----
export function isFresh(doc, now) {
  const t = Date.parse(doc && doc.generated_at);
  return Number.isFinite(t) && now - t <= MAX_AGE_DAYS * 864e5 && t - now <= 36e5;
}
// The county guides that exist, from our own sitemap: any other county links to its state's listings page.
export function guidePages(sitemapXml) {
  return new Set([...String(sitemapXml || "").matchAll(/<loc>https:\/\/taxacq\.com(\/guides\/[a-z]{2}\/[a-z0-9-]+)<\/loc>/g)].map((m) => m[1]));
}
const slug = (s) => s.toLowerCase().replace(/[.'’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
export function countyLink(st, county, guides) {
  const p = `/guides/${st.toLowerCase()}/${slug(county)}`;
  return WEEKLY.site + (guides && guides.has(p) ? p : `/listings/${st.toLowerCase()}`);
}
export const placeName = (county, st) => (/ City$/.test(county) ? county : `${county} ${st === "LA" ? "Parish" : "County"}`);

// What one person's e-mail says, or null when nothing is new in their states.
export function weeklyContent({ states, news, calendar, guides, now }) {
  const chosen = states && states.length ? states : null;
  const wanted = (chosen || Object.keys(STATES)).filter((s) => STATES[s]);
  const docs = (news && news.states) || {};
  const groups = wanted.map((st) => {
    const d = docs[st] || {};
    const counties = (Array.isArray(d.counties) ? d.counties : [])
      .map((c) => ({ county: name(c && c.county), added: !!(c && c.added === true), auctions: count(c && c.auctions), available: count(c && c.available) }))
      .filter((c) => c.county && c.auctions + c.available)
      .sort((a, b) => b.auctions + b.available - a.auctions - a.available || a.county.localeCompare(b.county));
    // members_only: in counties we do not name in public. It is part of total.
    return { st, state: STATES[st], total: count(d.total), hidden: Math.min(count(d.members_only), count(d.total)), counties };
  }).filter((g) => g.total).sort((a, b) => b.total - a.total || a.state.localeCompare(b.state));
  if (!groups.length) return null;
  const cap = groups.length > 3 ? 5 : 10;
  const today = easternDay(now), until = addDays(today, SALE_DAYS_AHEAD);
  const sales = !isFresh(calendar, now) ? null : (Array.isArray(calendar.sales) ? calendar.sales : [])
    .filter((s) => s && wanted.includes(s.state) && parts(s.date) && s.date >= today && s.date <= until && name(s.county) && count(s.properties))
    .sort((a, b) => a.date.localeCompare(b.date) || b.properties - a.properties || name(a.county).localeCompare(name(b.county)))
    .slice(0, MAX_SALES)
    .map((s) => ({ when: dayText(s.date), n: s.properties, place: `${placeName(name(s.county), s.state)}, ${STATES[s.state]}`, href: countyLink(s.state, name(s.county), guides) }));
  const week = Math.floor((Date.parse(`${today}T00:00:00Z`) / 864e5 - 4) / 7);    // weeks since Monday 5 Jan 1970
  return {
    total: groups.reduce((n, g) => n + g.total, 0), since: parts(news.since) ? news.since : null,
    groups: groups.map((g) => ({ st: g.st, state: g.state, total: g.total, more: g.counties.length > cap,
      hidden: !g.hidden ? "" : g.hidden === g.total ? "Shown inside a free account." : `And ${num(g.hidden)} more, shown inside a free account.`,
      counties: g.counties.slice(0, cap).map((c) => ({ place: placeName(c.county, g.st), href: countyLink(g.st, c.county, guides),
        text: [c.auctions && `${num(c.auctions)} in auctions`, c.available && `${num(c.available)} ${g.st === "LA" ? "on the adjudicated property list" : "available to buy"}`].filter(Boolean).join(", ")
          + (c.added ? ` (${g.st === "LA" ? "parish" : "county"} added to TAXACQ this week)` : "") })) })),
    none: chosen ? wanted.filter((s) => !groups.some((g) => g.st === s)).map((s) => STATES[s]) : [],
    sales, tip: TIPS[((week % TIPS.length) + TIPS.length) % TIPS.length],
    button: `${WEEKLY.site}/${wanted.length === 1 && wanted[0] !== "FL" ? wanted[0].toLowerCase() : ""}?ref=weekly-email`,
  };
}

export function weeklyEmail({ content: c, states, token }) {
  const properties = (n) => `${num(n)} ${n === 1 ? "property" : "properties"}`;
  const since = c.since ? ` since ${dateText(c.since)}` : " this week";
  const subject = `New this week: ${properties(c.total)} in ${c.groups.length === 1 ? c.groups[0].state : `${c.groups.length} states`}`;
  const intro = `${properties(c.total)} ${c.total === 1 ? "is" : "are"} new on TAXACQ${since}, from the tax-sale lists that counties and other public offices publish.`;
  const noneLine = c.none.length ? `Nothing new${since} in ${list(c.none)}.` : "";
  const noSales = c.sales === null ? "Our sale calendar was not updated in time for this e-mail."
    : c.sales.length ? "" : `Our public calendar has no sale in the next ${SALE_DAYS_AHEAD} days for ${states && states.length ? "your states" : "any state"}. It does not hold every sale.`;
  const saleNote = "It is not every sale, and dates change. Check the official page the day before.";
  const cal = `${WEEKLY.site}/listings/sale-calendar`, all = `${WEEKLY.site}/listings/new-this-week`;
  const check = "These are counts from published lists, not recommendations. A property can leave its list at any time. Confirm everything with the office before you act.";
  const f = foot(`You confirmed this e-mail on taxacq.com, for ${statesText(states)}. To change the states, sign up again at taxacq.com/listings/.`, token);
  const [tip, tipPath, tipLabel] = c.tip;
  const text = ["NEW THIS WEEK", intro, "",
    ...c.groups.flatMap((g) => [`${g.state}: ${num(g.total)}`, ...g.counties.map((x) => `  ${x.place}: ${x.text}\n    ${x.href}`),
      ...(g.more ? [`  More counties in ${g.state}: ${all}`] : []), ...(g.hidden ? [`  ${g.hidden}`] : []), ""]),
    ...(noneLine ? [noneLine, ""] : []),
    `Open TAXACQ: ${c.button}`, `See the counts on the site: ${all}`, "",
    "NEXT SALE DATES", ...(noSales ? [noSales] : [...c.sales.map((s) => `  ${s.when}: ${s.place}, ${properties(s.n)} listed\n    ${s.href}`), saleNote]), `All sale dates: ${cal}`, "",
    "GOOD TO KNOW", tip, `${tipLabel}: ${WEEKLY.site}${tipPath}`, "", check, "", f.text].join("\n");
  const h2 = (t) => `<h2 style="font-size:18px;margin:24px 0 6px">${esc(t)}</h2>`;
  const ul = (items) => (items.length ? `<ul style="margin:0 0 10px;padding-left:20px">${items.map((x) => `<li style="margin:0 0 6px">${x}</li>`).join("\n")}</ul>` : "");
  const a = (href, t) => `<a href="${esc(href)}" style="color:#1F3A2E">${esc(t)}</a>`;
  const p = (inner) => `<p style="margin:0 0 8px">${inner}</p>`;
  const html = page(subject, [`<h1 style="font-size:22px;margin:0 0 8px">New this week</h1>`, p(esc(intro)),
    ...c.groups.flatMap((g) => [h2(`${g.state}: ${num(g.total)}`), ul(g.counties.map((x) => `${a(x.href, x.place)}: ${esc(x.text)}`)),
      g.more ? p(a(all, `More counties in ${g.state}`)) : "", g.hidden ? p(esc(g.hidden)) : ""]),
    noneLine ? p(esc(noneLine)) : "", button(c.button, "Open TAXACQ"), p(a(all, "See the counts on the site")),
    h2("Next sale dates"), noSales ? p(esc(noSales)) : ul(c.sales.map((s) => `${esc(s.when)}: ${a(s.href, s.place)}, ${esc(properties(s.n))} listed`)) + p(esc(saleNote)),
    p(a(cal, "All sale dates")),
    h2("Good to know"), p(`${esc(tip)} ${a(WEEKLY.site + tipPath, tipLabel)}`),
    `<p style="font-size:13px;color:#56695E">${esc(check)}</p>`, f.html].filter(Boolean).join("\n"));
  return { subject, html, text, headers: headersOf(token) };
}

// One processing call. Returns counts only, never an address.
// db: { mode(), preview(), claim(limit) -> [{send_id, attempt, email, token, states}], finish(id, attempt, outcome, messageId, error) -> bool }
// load() -> { news, calendar, sitemap }; a part that could not be read is null.
export async function runWeeklyReports({ configured = true, dryRun = false, db, load, send, limit = 25, now = Date.now(), pause = async () => {} }) {
  if (dryRun) {
    const d = await load(), file = (x) => (isFresh(x, now) ? "ok" : "MISSING_OR_OLD");
    return { ...((await db.preview()) || {}), mode: "dry_run", counts_file: file(d.news), calendar_file: file(d.calendar) };
  }
  const sending = await db.mode();
  const counts = { mode: "send", sending, claimed: 0, sent: 0, failed: 0, skipped: 0, stale: 0 };
  if (sending !== "on" && sending !== "test") return counts;
  if (!configured) return { ...counts, error: "NOT_CONFIGURED" };   // claim nothing that cannot be sent
  const d = await load();
  // Nobody is claimed, so a later run the same Monday or Tuesday can still send.
  if (!isFresh(d.news, now)) return { ...counts, held: "COUNTS_MISSING_OR_OLD" };
  const guides = guidePages(d.sitemap);
  const rows = (await db.claim(limit)) || [];
  counts.claimed = rows.length;
  let tried = 0;
  for (const r of rows) {
    let outcome = "skipped", id = null, error = null;
    const content = weeklyContent({ states: r.states, news: d.news, calendar: d.calendar, guides, now });
    if (!validEmail(r.email)) error = "NO_VALID_EMAIL";
    else if (!UUID_RX.test(String(r.token))) error = "NO_TOKEN";
    else if (!content) error = "NOTHING_NEW";
    else {
      if (tried++) await pause();                        // the provider limits requests per second
      const m = weeklyEmail({ content, states: r.states, token: r.token });
      const res = await send({ from: WEEKLY.from, replyTo: WEEKLY.replyTo, to: r.email, subject: m.subject, html: m.html, text: m.text,
        headers: m.headers, idempotencyKey: `weekly-${r.send_id}` });
      if (res && res.ok) { outcome = "sent"; id = res.id || null; }
      // A retry whose key the provider already holds: the first attempt was accepted.
      else if (res && res.code === "HTTP_409" && r.attempt > 1) outcome = "sent";
      else { outcome = "failed"; error = (res && res.code) || "UNKNOWN"; }
    }
    if (!(await db.finish(r.send_id, r.attempt, outcome, id, error))) counts.stale++;
    counts[outcome]++;
  }
  return counts;
}

export { sendViaResend, UUID_RX };
