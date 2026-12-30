// "Check before you bid / buy" sheet and "Add to my calendar" (2026-12-07).
// Buyers keep asking how to check title, liens and a property they cannot
// visit. The answers were already on the property page, in eight places; the
// sheet puts them in one order, tickable and printable.
//
// No new facts are made here. app.js passes everything about the record
// through `ctx` (its own label, link, gap, flood and records functions, and
// the Guided checklist's tasks); the county's published rules come from the
// Buyer's Guide file through buyers-guide.js. A tick uses the Guided
// checklist's own keys and storage (research_items.diligence.journey), so a
// box ticked there is ticked here.
//
// Loaded on demand by app.js. The functions above "The sheet" touch no DOM
// (downloadCalendar apart) and are tested in node (tests/audit/bid-sheet.mjs).
import { loadGuide, ledgerModel, firstSentence } from "./buyers-guide.js";

// ---------------------------------------------------------------- dates
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAY_MS = 86400000;
const dayMs = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return NaN;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(t).toISOString().slice(0, 10) === m[0] ? t : NaN;   // refuses 2026-02-30
};
export const addDays = (iso, n) => new Date(dayMs(iso) + n * DAY_MS).toISOString().slice(0, 10);

// The registration closing dates a county's own answer PRINTS, for this sale.
// "Registration ends at 5:00 PM on Friday, November 20, 2026" is a date;
// "five business days before the sale" is a rule, and working it out would
// mean guessing the county's holidays - it is quoted, never computed. A date
// after the sale, or more than 90 days before it, belongs to another sale.
const CLOSE_RX = new RegExp(
  "\\b(?:ends?|ended|closes?|closed|deadline(?:\\s+is)?|no later than|by|until)\\b" +
  "(?:[\\s,]+(?:at|on|is|noon|midnight|\\d{1,2}(?::\\d{2})?|[ap]\\.?m\\.?|(?:mon|tues|wednes|thurs|fri|satur|sun)day))*" +
  "[\\s,]+(" + MONTHS.join("|") + ")\\s+(\\d{1,2}),?\\s+(\\d{4})\\b", "gi");
export function registrationDeadlines(text, saleDate) {
  const sale = dayMs(saleDate);
  if (isNaN(sale)) return [];
  const out = [];
  // One clause at a time, so a date about something else is never taken.
  String(text || "").split(/;\s+|(?<![ap]\.m)\.\s+(?=[A-Z])/).forEach(clause => {
    if (!/regist/i.test(clause)) return;
    for (const m of clause.matchAll(CLOSE_RX)) {
      const iso = `${m[3]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
      const t = dayMs(iso);
      if (isNaN(t) || t > sale || sale - t > 90 * DAY_MS) continue;
      if (!out.some(x => x.date === iso)) out.push({ date: iso, text: clause.trim().replace(/\.$/, "") + "." });
    }
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// The county's (or state's) answered registration question, with the dates it
// prints for this sale. An answer whose printed dates belong to another year's
// sale is not shown for this one. A deadline is taken from the county only.
export function registrationFor(model, county, saleDate) {
  const a = model && model.answer({ id: "register", topics: [] }, county);
  if (!a || a.status !== "VERIFIED" || !a.answer) return null;
  const deadlines = a.scope === "county" ? registrationDeadlines(a.answer, saleDate) : [];
  if (!deadlines.length && /\b20\d\d\b/.test(a.answer)) return null;
  return { text: a.answer, scope: a.scope, url: a.source_url || "", title: a.source_title || "", readOn: a.verified_on || "", deadlines };
}

// ---------------------------------------------------------------- .ics (RFC 5545)
export const icsText = s => String(s == null ? "" : s).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
  .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
// A content line is at most 75 OCTETS; a continuation starts with one space.
// Cut between characters, never inside a UTF-8 sequence.
export function icsFold(line) {
  const enc = new TextEncoder();
  let out = "", size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 75) { out += "\r\n "; size = 1; }
    out += ch; size += n;
  }
  return out;
}
const webUrl = u => { try { const x = new URL(String(u)); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch { return ""; } };

// What goes in the calendar. `sale`: { id, date, today, current, kind, title,
// place, ident, amount, link }. `reg`: registrationFor(). Every event is
// all-day: no source gives this app a sale time with its time zone.
export function calendarEvents(sale, reg) {
  if (!sale || !sale.current || isNaN(dayMs(sale.date)) || isNaN(dayMs(sale.today)) || sale.date < sale.today) return [];
  const uid = k => `${k}-${String(sale.id).replace(/[^A-Za-z0-9-]/g, "")}@taxacq.com`;
  const about = [`${sale.title}, ${sale.place}`, sale.ident, sale.amount].filter(Boolean);
  const link = webUrl(sale.link), regUrl = reg ? webUrl(reg.url) : "";
  const tail = [link ? `Official source: ${link}` : "", "This entry does not update itself. Confirm with the county: the date, the time and whether the property is still in the sale."].filter(Boolean);
  const regLines = reg ? [`Registration, as published${reg.readOn ? ` (read ${reg.readOn})` : ""}: ${reg.text}`, regUrl] : [];
  const events = [{ uid: uid("sale"), date: sale.date, summary: `${sale.kind}: ${sale.title}, ${sale.place}`, url: link,
    description: about.concat(regLines.filter(Boolean), tail).join("\n") }];
  (reg ? reg.deadlines : []).filter(d => d.date >= sale.today).forEach(d => events.push({
    // The date is part of the UID: a county may print two (online, in person).
    uid: uid(`registration-${d.date}`), date: d.date, url: regUrl || link,
    summary: `Registration closes: ${sale.kind.toLowerCase()}, ${sale.place}`,
    description: [`The county's published registration deadline${reg.readOn ? ` (read ${reg.readOn})` : ""}: ${d.text}`, regUrl, `Sale date on file: ${sale.date}`].concat(about, tail).filter(Boolean).join("\n")
  }));
  return events;
}
export function buildIcs(events, now) {
  const stamp = (now || new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const d = iso => iso.replace(/-/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TAXACQ//Sale dates//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  events.forEach(e => {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d(e.date)}`, `DTEND;VALUE=DATE:${d(addDays(e.date, 1))}`,
      `SUMMARY:${icsText(e.summary)}`, `DESCRIPTION:${icsText(e.description)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
  });
  return lines.concat("END:VCALENDAR").map(icsFold).join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- guide
// Buyer's Guide questions worth putting to the office, per ledger. The
// wording, and the answer where one was read from an official page, are the
// guide's own.
// The one lookup behind every "how do I register, what deposit, how do I pay"
// answer in the app (2026-12-15): the property page, the Guided checklist, the
// cards, the county page and this sheet all read it. A part is null when the
// guide holds no VERIFIED answer, or when the dates it prints belong to
// another year's sale.
export function saleRules(model, county, saleDate) {
  const rule = id => {
    const a = model && model.answer({ id, topics: [] }, county);
    if (!a || a.status !== "VERIFIED" || !a.answer) return null;
    const years = a.answer.match(/\b20\d\d\b/g);
    if (years && saleDate && !years.includes(String(saleDate).slice(0, 4))) return null;
    return { text: a.answer, short: firstSentence(a.answer), scope: a.scope, url: a.source_url || "", title: a.source_title || "", readOn: a.verified_on || "" };
  };
  const reg = registrationFor(model, county, saleDate);
  // extra, redemption and liens (2026-12-29) feed the switched "How this county's sale works" card and
  // the "can survive the sale" box (app.js saleTermsCardHtml / lienSurvivalHtml); the sheet ignores them.
  return { register: reg ? Object.assign(reg, { short: firstSentence(reg.text) }) : null, deposit: rule("deposit"), pay: rule("pay_after_win"),
    extra: rule("extra_costs"), redemption: rule("redemption_after_sale"), liens: rule("liens_survive") };
}

export const OFFICE_QUESTIONS = {
  AUCTIONS: ["deposit", "extra_costs", "pay_after_win", "what_you_get", "redemption_after_sale", "liens_survive", "title", "occupied"],
  AVAILABLE: ["extra_costs", "pay", "what_you_get", "liens_survive", "title", "inspect", "refunds"],
  LIENS_CERTIFICATES: ["costs", "redemption_period", "if_not_redeemed", "expiry", "risks"]
};
export async function guideModel(state, ledger) {
  try { const d = await loadGuide(); return d && d.guide ? ledgerModel(d, state, ledger) : null; } catch { return null; }
}

// ---------------------------------------------------------------- calendar download
export async function downloadCalendar(sale, guide) {
  const model = guide ? await guideModel(guide.state, "AUCTIONS") : null;
  const events = calendarEvents(sale, registrationFor(model, guide && guide.county, sale.date));
  if (!events.length) return events;
  const url = URL.createObjectURL(new Blob([buildIcs(events)], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `taxacq-sale-${sale.date}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return events;
}

// ---------------------------------------------------------------- The sheet
export function sheetHtml(ctx, model) {
  const e = ctx.esc;
  const link = (href, label) => `<a href="${e(href)}" target="_blank" rel="noopener">${e(label)} <span aria-hidden="true">↗</span></a>`;
  const facts = rows => { const r = rows.filter(x => x[1]); return r.length ? `<dl class="bs-facts">${r.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>` : ""; };
  const tick = (key, title, how, href, label, write) => `<li class="bs-item"><label><input type="checkbox" data-bs-key="${e(key)}"${ctx.ticked(key) ? " checked" : ""}><span><b>${e(title)}</b>${how ? `<span class="bs-how">${e(how)}</span>` : ""}</span></label>${href ? `<span class="bs-link">${link(href, label || "Open")}</span>` : ""}${write ? '<span class="bs-write" aria-hidden="true"></span>' : ""}</li>`;
  const tasks = pick => ctx.tasks.filter(pick).map(t => tick(t.key, t.title, t.how, t.href, t.hrefLabel)).join("");
  const list = items => items ? `<ul class="bs-items">${items}</ul>` : "";
  const section = (id, title, body) => `<section class="bs-sec" data-bs-section="${id}"><h3>${e(title)}</h3>${body}</section>`;
  const risk = keys => t => t.stage === "risks" && keys.includes(t.key.split(".")[1]);
  const auction = ctx.ledger === "AUCTIONS";

  const reg = auction ? registrationFor(model, ctx.county, ctx.saleDate) : null;
  const regRows = !auction ? [] : [
    ["Registration deadline", reg && reg.deadlines.length ? reg.deadlines.map(d => e(ctx.fmtDate(d.date))).join(" · ") : reg ? "" : "None on file for this sale - ask the county"],
    [reg && reg.scope === "county" ? "Registration, as the county publishes it" : "Registration, statewide rule", reg ? `${e(reg.text)}<span class="bs-sub">${reg.readOn ? `Read ${e(ctx.fmtDate(reg.readOn))}. ` : ""}${reg.url ? link(reg.url, reg.title || "Official page") : ""}</span>` : ""]
  ];

  const office = model ? model.answer({ id: "office", topics: [] }, ctx.county) : null;
  const officeHtml = ctx.contactHtml || (office && office.status === "VERIFIED" && office.answer && office.scope === "county"
    ? `<p class="bs-note">${e(office.answer)}${office.source_url ? ` ${link(office.source_url, office.source_title || "Official page")}` : ""}</p>` : "");
  const questions = (model ? OFFICE_QUESTIONS[ctx.ledger] || [] : []).map(id => model.questions.find(q => q.id === id)).filter(Boolean).map(q => {
    const a = model.answer(q, ctx.county);
    const known = a && a.status === "VERIFIED" && a.answer;
    return tick("sheet.q_" + q.id, q.question, known ? `${a.scope === "county" ? "Published by the county" : "Statewide rule"}: ${firstSentence(a.answer)}` : "", known ? a.source_url : "", known ? a.source_title || "Official page" : "", true);
  }).join("");

  return `<header class="bs-head"><p class="bs-kicker">${e(ctx.kind)} · ${e(ctx.place)}</p><h2 id="bsTitle">${e(ctx.heading)}</h2><p class="bs-prop">${e(ctx.title)}</p>
    ${ctx.warning ? `<p class="bs-warn">${e(ctx.warning)}</p>` : ""}
    <p class="bs-meta"><span data-bs-count></span><span data-bs-store></span></p></header>
    ${section("identity", "1. Make sure it is the right property", facts(ctx.identity.map(([k, v]) => [k, e(v)])) +
      list(tick("sheet.identity", "Match it on the official source", ctx.source ? ctx.source.note || "Compare the parcel number and the address with the record above." : "No link to the official source is on file. Ask the county office for the listing.", ctx.source && ctx.source.href, ctx.source && ctx.source.label)))}
    ${section("money", auction ? "2. Dates and amounts" : "2. The amount and the process", facts(ctx.money.map(([k, v, note]) => [k, e(v) + (note ? `<span class="bs-sub">${e(note)}</span>` : "")]).concat(regRows)) +
      list(tasks(t => ["find", "price", "register"].includes(t.stage))) + (ctx.processHtml ? `<div class="bs-process"><h4>${auction ? "The county's sale process" : "How it is acquired"}</h4>${ctx.processHtml}</div>` : ""))}
    ${section("records", "3. Search the records for liens", ctx.recordsHtml + list(tasks(risk(["liens", "title"]))))}
    ${section("map", "4. Flood zone, map and pictures", facts(ctx.map.map(([k, v]) => [k, e(v)])) + list(tasks(risk(["flood", "see", "parcel"]))) +
      (ctx.mapLinks.length ? `<ul class="bs-links">${ctx.mapLinks.map(([l, h]) => `<li>${link(h, l)}</li>`).join("")}</ul>` : ""))}
    ${section("gaps", "5. What is not known", `<ul class="bs-gaps">${ctx.gaps.concat("TAXACQ does not track liens, judgments, foreclosure cases or code violations").map(g => `<li>${e(g)}</li>`).join("")}</ul>`)}
    ${section("office", "6. Ask the county office", officeHtml + list(tick("sheet.still", ctx.stillQuestion, "", "", "", true) + questions))}
    <footer class="bs-foot"><p><b>TAXACQ does not check title.</b> This sheet gathers what the official sources publish and what is still open. It is not a title search, legal advice or a recommendation to buy.</p>
    <p class="bs-printed">${e(ctx.printed)}</p></footer>`;
}

let OPEN = null;
// makeCtx() is called twice: once for the frame, again when the county's
// records, the research ticks and the full provenance have arrived.
export async function openSheet(makeCtx) {
  if (OPEN) return;
  const opener = document.activeElement;
  const first = makeCtx();
  const wrap = document.createElement("div");
  wrap.className = "bs-overlay"; wrap.id = "bidSheet";
  wrap.innerHTML = `<div class="bs-dialog" role="dialog" aria-modal="true" aria-labelledby="bsTitle" tabindex="-1">
    <div class="bs-bar"><button type="button" class="bs-btn bs-print" disabled>Print or save as PDF</button><button type="button" class="bs-btn bs-close">Close</button></div>
    <div class="bs-body"><h2 id="bsTitle">${first.esc(first.heading)}</h2><p class="bs-note" role="status">Loading the county's records searches and published rules…</p></div></div>`;
  document.body.appendChild(wrap);
  document.documentElement.classList.add("bs-lock");
  const dialog = wrap.querySelector(".bs-dialog"), body = wrap.querySelector(".bs-body"), print = wrap.querySelector(".bs-print");
  const close = () => {
    if (OPEN !== close) return;
    OPEN = null;
    document.removeEventListener("keydown", onKey, true);
    document.documentElement.classList.remove("bs-lock");
    wrap.remove();
    first.onClose();
    // The page behind may have been redrawn meanwhile: find its button again.
    const back = opener && opener.isConnected ? opener : [...document.querySelectorAll('[data-action="bidsheet"]')].find(b => b.dataset.pid === String(first.id));
    if (back) back.focus();
  };
  const onKey = ev => {
    if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); close(); return; }
    if (ev.key !== "Tab") return;
    const f = [...wrap.querySelectorAll("a[href], button:not(:disabled), input")].filter(x => x.getClientRects().length);
    const i = f.indexOf(document.activeElement);
    const to = ev.shiftKey ? (i <= 0 ? f.length - 1 : -1) : (i < 0 || i === f.length - 1 ? 0 : -1);
    if (to >= 0) { ev.preventDefault(); f[to].focus(); }
  };
  OPEN = close;
  document.addEventListener("keydown", onKey, true);
  wrap.addEventListener("click", ev => { if (ev.target === wrap) close(); });
  wrap.querySelector(".bs-close").addEventListener("click", close);
  print.addEventListener("click", () => window.print());
  first.onOpen(close);
  dialog.focus();

  const [model] = await Promise.all([first.guideOn ? guideModel(first.state, first.ledger) : null, first.ready()]);
  if (OPEN !== close) return;
  const ctx = makeCtx();
  body.innerHTML = sheetHtml(ctx, model);
  print.disabled = false;
  const boxes = [...body.querySelectorAll("input[data-bs-key]")];
  const count = () => {
    body.querySelector("[data-bs-count]").textContent = `${boxes.filter(b => b.checked).length} of ${boxes.length} checked by you`;
    body.querySelector("[data-bs-store]").textContent = " · " + ctx.storage();
  };
  count();
  // Ticks are written one after another: the first one may have to save the
  // property to a research list, and two at once would each try to.
  let queue = Promise.resolve();
  body.addEventListener("change", ev => {
    const box = ev.target.closest("input[data-bs-key]");
    if (!box) return;
    count();
    queue = queue.then(() => (ctx.ticked(box.dataset.bsKey) !== box.checked ? ctx.toggle(box.dataset.bsKey) : null))
      .catch(() => {}).then(() => { box.checked = ctx.ticked(box.dataset.bsKey); count(); });
  });
  ctx.outline().then(t => {
    const dl = t && body.querySelector('[data-bs-section="map"] .bs-facts');
    if (dl) dl.insertAdjacentHTML("beforeend", `<div><dt>Parcel outline</dt><dd>${ctx.esc(t)}</dd></div>`);
  }).catch(() => {});
}
