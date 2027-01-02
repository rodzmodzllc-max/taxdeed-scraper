// "Your walk-away bid" (owner, 2027-01-02): the highest bid that still makes
// sense for this property, worked out before the auction, line by line.
//
// No facts are made here. app.js passes what the record holds through `ctx`:
// the county's value under the label the rest of the page gives it, the
// record's opening bid (or price) under its source's own word, and a buyer's
// premium only when the county's published Buyer's Guide answer states one as
// a percentage. Everything else is the buyer's own number: the defaults below
// are starting points the card says are editable, never a figure about this
// property. The inputs are kept per property in this browser (localStorage).
//
// Loaded on demand by app.js. The functions above "The card" touch no DOM and
// are tested in node (tests/audit/walk-away.mjs).

// ---------------------------------------------------------------- numbers
// Defaults, all editable on the card. Title work and closing are typical
// planning figures, labelled as such with "check the county guide".
export const DEFAULTS = Object.freeze({
  repairs: 0, liens: 0, title: 3000, closing: 500,
  taxesMonthly: 0, insuranceMonthly: 0, months: 6,
  profitMode: "pct", profitPct: 20, profitUsd: 0
});
// A premium above this is not a buyer's premium (it is a misread).
const MAX_PREMIUM_PCT = 25;
// "Tight": the opening bid is within this share of the walk-away.
export const TIGHT_SHARE = 0.1;

// A typed amount: "$12,500" -> 12500; blank, junk or negative -> 0.
export function toAmount(v) {
  if (typeof v === "number") return isFinite(v) && v > 0 ? v : 0;
  const n = Number(String(v == null ? "" : v).replace(/[$,\s]/g, ""));
  return isFinite(n) && n > 0 ? n : 0;
}
// A value that may be missing: null when there is none (not 0).
export function toValue(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = toAmount(v);
  return n > 0 ? n : null;
}
const whole = n => Math.round(n);

// A buyer's premium the county's own words state as a percentage:
// "a 10% buyer's premium", "10% of Winning Bid Amount (Buyer's Premium)",
// "buyer's premium of 5%". Anything else (no percentage, no premium, an
// interest "premium" on a lien sale) gives null: nothing is assumed.
const PREM_BEFORE = /(\d{1,2}(?:\.\d+)?)\s*(?:%|percent)[^.;%]{0,45}?\bbuyer[’'`]?s?\s+premium/i;
const PREM_AFTER = /\bbuyer[’'`]?s?\s+premium\b[^.;%\d]{0,30}?(\d{1,2}(?:\.\d+)?)\s*(?:%|percent)/i;
export function buyerPremiumPct(text) {
  const s = String(text || "");
  const m = PREM_BEFORE.exec(s) || PREM_AFTER.exec(s);
  if (!m) return null;
  const pct = Number(m[1]);
  return pct > 0 && pct <= MAX_PREMIUM_PCT ? pct : null;
}

// The inputs with the record's value and the defaults filled in. `saved` is
// what the buyer typed before (or null).
export function initialInputs(recordValue, saved) {
  const s = saved && typeof saved === "object" ? saved : {};
  const out = Object.assign({}, DEFAULTS, { value: toValue(recordValue) });
  for (const k of Object.keys(out)) if (Object.prototype.hasOwnProperty.call(s, k)) out[k] = s[k];
  out.profitMode = out.profitMode === "usd" ? "usd" : "pct";
  return out;
}

// The walk-away bid, line by line. Every cost is floored at 0 (a negative
// repair is not a discount), the result is floored at 0 (there is no negative
// bid). `premiumPct` is a percentage OF THE BID, so the room left is divided
// by (1 + premium): bid + premium stays inside what is left.
export function walkAway(inp, premiumPct) {
  const i = inp || {};
  const value = toValue(i.value);
  const repairs = toAmount(i.repairs), liens = toAmount(i.liens), title = toAmount(i.title), closing = toAmount(i.closing);
  const taxes = toAmount(i.taxesMonthly), insurance = toAmount(i.insuranceMonthly), months = toAmount(i.months);
  const holding = (taxes + insurance) * months;
  const usd = i.profitMode === "usd";
  const pct = usd ? null : toAmount(i.profitPct);
  const profit = usd ? toAmount(i.profitUsd) : (value || 0) * pct / 100;
  const prem = premiumPct > 0 && premiumPct <= MAX_PREMIUM_PCT ? Number(premiumPct) : 0;
  const lines = [
    { key: "repairs", amount: whole(repairs) },
    { key: "liens", amount: whole(liens) },
    { key: "title", amount: whole(title) },
    { key: "closing", amount: whole(closing) },
    { key: "holding", amount: whole(holding), taxes: whole(taxes), insurance: whole(insurance), months },
    { key: "profit", amount: whole(profit), pct, usd }
  ];
  const costs = lines.reduce((t, l) => t + l.amount, 0);
  if (value === null) return { ok: false, value: null, lines, costs, left: 0, premiumPct: prem, premium: 0, walkAway: 0 };
  const left = Math.max(0, whole(value) - costs);
  // Whole dollars, rounded down: the stop figure never goes over the room.
  const bid = prem ? Math.floor(left / (1 + prem / 100)) : left;
  return { ok: true, value: whole(value), lines, costs, left, premiumPct: prem, premium: left - bid, walkAway: bid };
}

// The plain verdict against the record's opening bid (or price).
//   missing - no value after repairs entered: no walk-away yet
//   none    - no opening bid on the record to compare with
//   over    - the opening bid is already above the walk-away
//   tight   - under it, by less than TIGHT_SHARE of the walk-away
//   room    - under it, with room to bid
export function verdict(result, opening) {
  if (!result || !result.ok) return { key: "missing", room: null };
  const o = toValue(opening);
  if (o === null) return { key: "none", room: null };
  const room = result.walkAway - whole(o);
  if (room < 0) return { key: "over", room };
  if (room < result.walkAway * TIGHT_SHARE) return { key: "tight", room };
  return { key: "room", room };
}

// ---------------------------------------------------------------- storage
export const storageKey = id => "tdw-walkaway-" + String(id);
const FIELDS = ["value", "repairs", "liens", "title", "closing", "taxesMonthly", "insuranceMonthly", "months", "profitMode", "profitPct", "profitUsd"];
export function loadSaved(store, id) {
  try {
    const raw = store && store.getItem(storageKey(id));
    const o = raw ? JSON.parse(raw) : null;
    if (!o || typeof o !== "object") return null;
    const out = {};
    FIELDS.forEach(k => { if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = o[k]; });
    return out;
  } catch { return null; }
}
export function save(store, id, inp) {
  const out = {};
  FIELDS.forEach(k => { if (inp && inp[k] !== undefined) out[k] = inp[k]; });
  if (!store) return false;
  try { store.setItem(storageKey(id), JSON.stringify(out)); return true; } catch { return false; }
}
export function reset(store, id) { try { store && store.removeItem(storageKey(id)); } catch { /* private mode */ } }

// ---------------------------------------------------------------- The card
const money = n => "$" + Math.round(Number(n) || 0).toLocaleString("en-US");
const LINE_LABEL = {
  repairs: "Repairs", liens: "Liens or back taxes that survive", title: "Title work / quiet title",
  closing: "Closing and recording fees", holding: "Holding costs", profit: "Target profit"
};
function lineNote(l) {
  if (!l.amount && l.key !== "profit") return "";
  if (l.key === "holding") return `(${money(l.taxes)} taxes + ${money(l.insurance)} insurance) × ${l.months} month${l.months === 1 ? "" : "s"}`;
  if (l.key === "profit") return l.usd ? "a dollar amount you set" : `${l.pct}% of the value`;
  return "";
}

// The card's markup. `ctx`: { id, esc, value, valueLabel, opening,
// openingLabel, premium: { pct, url, title } | null }. `inp`: initialInputs().
export function cardHtml(ctx, inp) {
  const e = ctx.esc;
  const id = e(String(ctx.id)).replace(/[^A-Za-z0-9_-]/g, "");
  const f = k => `wa-${k}-${id}`;
  const num = (k, label, help, opts = {}) => {
    const v = inp[k];
    const shown = v === null || v === undefined || v === "" ? "" : String(v);
    return `<div class="wa-field"><label for="${f(k)}">${e(label)}</label>
      <div class="wa-input${opts.suffix ? " wa-suffix" : ""}">${opts.suffix ? "" : '<span class="wa-unit" aria-hidden="true">$</span>'}<input id="${f(k)}" type="number" inputmode="decimal" min="0" step="${opts.step || 100}" data-wa-field="${k}" value="${e(shown)}"${help ? ` aria-describedby="${f(k)}-h"` : ""}${opts.placeholder ? ` placeholder="${e(opts.placeholder)}"` : ""}>${opts.suffix ? `<span class="wa-unit" aria-hidden="true">${e(opts.suffix)}</span>` : ""}</div>
      ${help ? `<p class="wa-help" id="${f(k)}-h">${help}</p>` : ""}</div>`;
  };
  const valueHelp = `<span data-wa-value-note>${e(valueNoteText(ctx, inp))}</span>`;
  const usd = inp.profitMode === "usd";
  return `<p class="wa-lead">The highest bid that still leaves room for your costs and profit. Change any number to your own.</p>
    <div class="wa-out" data-wa-out aria-live="polite"></div>
    <fieldset class="wa-fields"><legend class="wa-legend">Your numbers</legend>
      ${num("value", "Value after repairs", valueHelp, { step: 1000, placeholder: "Your estimate" })}
      ${num("repairs", "Repairs", "")}
      ${num("liens", "Liens or back taxes that survive", e("Check the county guide: some liens survive a tax deed."))}
      ${num("title", "Title work / quiet title", e("Costs vary by state; check the county guide."))}
      ${num("closing", "Closing and recording fees", "")}
      <div class="wa-group" role="group" aria-labelledby="wa-hold-${id}"><p class="wa-group-t" id="wa-hold-${id}">Holding costs</p>
        <div class="wa-row3">
          ${num("taxesMonthly", "Taxes per month", "", { step: 10 })}
          ${num("insuranceMonthly", "Insurance per month", "", { step: 10 })}
          ${num("months", "Months held", "", { step: 1, suffix: "mo" })}
        </div></div>
      <div class="wa-group" role="group" aria-labelledby="wa-profit-${id}"><p class="wa-group-t" id="wa-profit-${id}">Target profit</p>
        <div class="wa-switch" role="radiogroup" aria-label="Target profit as">
          <label><input type="radio" name="wa-pm-${id}" value="pct" data-wa-mode${usd ? "" : " checked"}> Percent of value</label>
          <label><input type="radio" name="wa-pm-${id}" value="usd" data-wa-mode${usd ? " checked" : ""}> Dollars</label>
        </div>
        <div data-wa-profit-pct${usd ? " hidden" : ""}>${num("profitPct", "Profit, % of the value", "", { step: 1, suffix: "%" })}</div>
        <div data-wa-profit-usd${usd ? "" : " hidden"}>${num("profitUsd", "Profit in dollars", "", { step: 500 })}</div>
      </div>
      ${ctx.premium ? `<p class="wa-premium">Buyer's premium: ${e(String(ctx.premium.pct))}% of the winning bid, as the county's guide publishes it.${ctx.premium.url ? ` <a href="${e(ctx.premium.url)}" target="_blank" rel="noopener">${e(ctx.premium.title || "Official page")} <span aria-hidden="true">↗</span></a>` : ""}</p>` : ""}
    </fieldset>
    <div class="wa-actions"><button type="button" class="bs-btn wa-reset" data-wa-reset>Reset</button><span class="wa-saved" data-wa-saved>Kept in this browser for this property.</span></div>
    <p class="wa-foot">A planning tool, not investment advice. Check the county's rules and title before bidding.</p>`;
}

// The result block: the stop figure, the opening bid, the verdict, the math.
export function outHtml(ctx, inp) {
  const e = ctx.esc;
  const r = walkAway(inp, ctx.premium ? ctx.premium.pct : 0);
  const v = verdict(r, ctx.opening);
  const label = ctx.openingLabel || "Opening bid";
  const opening = toValue(ctx.opening);
  const text = {
    missing: "Enter the value after repairs to see your walk-away bid.",
    none: `The record has no ${label.toLowerCase()} on file. Compare your walk-away with the county's figure before the sale.`,
    over: `${label} already above your walk-away`,
    tight: `Tight: ${money(v.room)} between the ${label.toLowerCase()} and your walk-away`,
    room: `Room to bid: ${money(v.room)} between the ${label.toLowerCase()} and your walk-away`
  }[v.key];
  // Costs and profit that use up the whole value leave no bid at all: said in
  // words, never as a "$0" bid.
  const noBid = r.ok && r.walkAway <= 0;
  const say = noBid ? "Your costs and profit use up the whole value: no bid makes sense at these numbers." : text;
  const stopN = amt => (amt > 0 ? money(amt) : "No bid");
  const stop = r.ok ? `<p class="wa-stop"><span class="wa-stop-l">Stop bidding at</span> <b class="wa-stop-n" data-wa-stop>${stopN(r.walkAway)}</b></p>` : "";
  const open = `<p class="wa-open"><span>${e(label)} on the record</span> <b>${opening !== null ? money(opening) : "None on file"}</b></p>`;
  const rows = [];
  if (r.ok) {
    rows.push(`<tr><th scope="row">Value after repairs</th><td>${money(r.value)}</td></tr>`);
    r.lines.forEach(l => {
      const note = lineNote(l);
      rows.push(`<tr><th scope="row"><span class="wa-sign">−</span> ${e(LINE_LABEL[l.key])}${note ? `<span class="wa-note">${e(note)}</span>` : ""}</th><td>${l.amount ? money(l.amount) : "none"}</td></tr>`);
    });
    rows.push(`<tr class="wa-sum"><th scope="row"><span class="wa-sign">=</span> Left for the bid</th><td>${r.left > 0 ? money(r.left) : "none"}</td></tr>`);
    if (r.premiumPct) rows.push(`<tr><th scope="row"><span class="wa-sign">−</span> Buyer's premium<span class="wa-note">${e(String(r.premiumPct))}% of the bid, inside what is left</span></th><td>${money(r.premium)}</td></tr>`);
    rows.push(`<tr class="wa-total"><th scope="row">Stop bidding at</th><td>${stopN(r.walkAway)}</td></tr>`);
  }
  return `${stop}${open}<p class="wa-verdict" data-wa-verdict="${v.key}"${noBid ? " data-wa-nobid" : ""}>${e(say)}</p>
    ${rows.length ? `<details class="wa-math" open><summary>Show the math</summary><table class="wa-table"><caption class="wa-sr">How the walk-away bid is worked out</caption><tbody>${rows.join("")}</tbody></table></details>` : ""}`;
}

// Draws the card into `slot` and wires it once. Safe to call again on a
// redrawn page: each call reads the saved inputs afresh.
export function mount(slot, ctx, store) {
  if (!slot || !ctx) return;
  const st = store === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : store;
  const w = slot.__wa = { ctx, st, inp: initialInputs(ctx.value, loadSaved(st, ctx.id)) };
  slot.innerHTML = cardHtml(ctx, w.inp);
  slot.dataset.waReady = "1";
  redraw(slot);
  if (slot.__waWired) return;
  slot.__waWired = true;
  slot.addEventListener("input", ev => {
    const t = ev.target, k = t && t.dataset && t.dataset.waField, s = slot.__wa;
    if (!k || !s) return;
    s.inp[k] = k === "value" ? (t.value === "" ? null : toAmount(t.value)) : toAmount(t.value);
    save(s.st, s.ctx.id, s.inp);
    if (k === "value") { const n = slot.querySelector("[data-wa-value-note]"); if (n) n.textContent = valueNoteText(s.ctx, s.inp); }
    redraw(slot);
  });
  slot.addEventListener("change", ev => {
    const t = ev.target, s = slot.__wa;
    if (!s || !t || !t.hasAttribute || !t.hasAttribute("data-wa-mode")) return;
    s.inp.profitMode = t.value === "usd" ? "usd" : "pct";
    slot.querySelector("[data-wa-profit-pct]").hidden = s.inp.profitMode === "usd";
    slot.querySelector("[data-wa-profit-usd]").hidden = s.inp.profitMode !== "usd";
    save(s.st, s.ctx.id, s.inp);
    redraw(slot);
  });
  slot.addEventListener("click", ev => {
    const s = slot.__wa;
    if (!s || !ev.target.closest || !ev.target.closest("[data-wa-reset]")) return;
    reset(s.st, s.ctx.id);
    mount(slot, s.ctx, s.st);   // redrawn from the record and the defaults
    const btn = slot.querySelector("[data-wa-reset]");
    if (btn) btn.focus();
  });
}
function redraw(slot) {
  const s = slot.__wa, out = slot.querySelector("[data-wa-out]");
  if (!s || !out) return;
  const d = out.querySelector(".wa-math"), keep = d ? d.open : true;
  out.innerHTML = outHtml(s.ctx, s.inp);
  const n = out.querySelector(".wa-math");
  if (n) n.open = keep;
}
export function valueNoteText(ctx, inp) {
  if (!(ctx.value > 0)) return "The record has no county value. Enter your own estimate of what it sells for after repairs.";
  const v = toValue(inp.value);
  if (v !== null && Math.round(v) === Math.round(ctx.value)) return `Prefilled from the record's ${ctx.valueLabel}. That is the county's figure, not an appraisal: change it to your own.`;
  return `Your number. The record's ${ctx.valueLabel} is ${money(ctx.value)}.`;
}
