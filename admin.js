// Admin area (/admin) - 2026-09-30.
//
// WHO MAY SEE THIS PAGE IS DECIDED BY THE SERVER, NOT BY THIS FILE.
// Authentication is the app's existing Supabase Auth (email + password,
// checked and hashed by Supabase - this file never sees or compares a
// password). The ADMIN ROLE is the existing server-side one: the
// `profiles.is_admin` column, read here through PostgREST under row-level
// security ("profiles: read own row" - a user can read only their own row,
// and only an existing admin can write any row, via public.is_admin()). The
// session token is Supabase's signed JWT; editing localStorage /
// sessionStorage / window state cannot make the database return
// is_admin = true for an account that is not an admin.
//
// Pending sign-ups: the SAME approval mechanism the application's own admin
// panel uses (app.js refreshAdminApprovals) - list profiles with
// approved = false, and approve one by setting approved = true +
// approved_at. Both the read of other users' rows and the write are allowed
// by the server only for an admin ("profiles: admin full access", on
// public.is_admin()); a non-admin's request returns nothing / changes
// nothing whatever this page does. There is no reject: an account that is
// not approved stays pending. Source publication reviews stay in the
// application's admin panel.
//
// Flow: no session -> the normal sign-in (index.html). Session but the
// server says not an admin -> the normal application (index.html). Admin ->
// the shell, identified only as "Admin" (no e-mail address shown).
import { loadCreateClient } from "./supabase-loader.js";
// esm.sh first, this site's own copy if that fails or hangs (supabase-loader.js).
const createClient = await loadCreateClient();

const cfg = window.TDW_CONFIG || {};
const APP_URL = "index.html";

function leave() {
  // replace(): /admin never stays in the history of someone it refused.
  location.replace(APP_URL);
}

const sb = cfg.supabaseUrl && cfg.supabasePublishableKey
  ? createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
      auth: { storage: window.sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    })
  : null;

// The server's answer for the signed-in user, or false on any doubt
// (no session, no profile row, a query error): fail closed.
async function serverSaysAdmin() {
  if (!sb) return { user: null, admin: false };
  const { data: sess } = await sb.auth.getSession();
  const user = sess && sess.session && sess.session.user;
  if (!user) return { user: null, admin: false };
  const { data, error } = await sb.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  return { user, admin: !error && !!(data && data.is_admin === true) };
}

async function gate() {
  const { user, admin } = await serverSaysAdmin();
  if (!user || !admin) { leave(); return; }
  document.getElementById("adminIdentity").textContent = "Admin";
  document.getElementById("adminShell").hidden = false;
  document.body.dataset.admin = "verified";
  initAttentionFixes();
  initTabs();
  // 2026-12-07 (owner: "laggy and still loads crappy"): the Overview no longer
  // waits for the source checks (it took 30 s), and a tab's data is read when
  // the tab is opened. Only what the Overview and the tab counts show is read
  // at start; the two light tabs (People, Usage) follow once that is done.
  await loadTab("overview");
  await loadTab("attention");
  sendApprovalNotifications();          // sweep: send any approval e-mail whose retry is due
  await loadTab("people");
  await loadTab("usage");
}

// ---- One load per tab ---------------------------------------------------------
// Each loader runs once, the first time its tab is needed. A loader that throws
// says so on its own status line and is allowed to run again on the next open.
const TAB_LOADERS = {
  overview: { status: "adminOverviewStatus", what: "build the overview", run: () => refreshOverview() },
  business: { status: "adminJobsStatus", what: "load the business view", run: () => refreshBusiness() },
  attention: { status: "adminAttentionStatus", what: "build the Needs attention list", run: () => Promise.all([refreshCompanies(), refreshAttention()]) },
  people: { status: "adminCustomersStatus", what: "load the accounts", run: async () => {
    initAccountActions();
    initLearnRequests();
  initLearnFiles();
    await Promise.all([refreshPending(), refreshOpenAccess(), ...ALERT_SWITCHES.map(refreshAlertSwitch), refreshUiFeatures(), refreshCompetitors()]);   // open access first: the account list names who the free period admits
    // Tester marks, class grants and course requests (migration 064) before the table draws.
    if (PEOPLE.profiles === null) await refreshPeopleState();
    else { await refreshLearnAdmin(); renderLearnRequests(); }
    await refreshCustomers();
  } },
  usage: { status: "adminAnalysisStatus", what: "load usage", run: () => Promise.all([refreshUsageAnalysis(), refreshUsage()]) },
  sources: { status: "adminSourcesStatus", what: "load the sources", run: () => { initRunJob(); return refreshSources(); } },
  health: { status: "adminFreshnessStatus", what: "load freshness", run: () => refreshFreshness() },
  inventory: { status: "adminInventoryStatus", what: "prepare the inventory", run: async () => { await loadSourceData(); initInventory(); } },
};
const TAB_LOADS = {};
function loadTab(tab) {
  const t = TAB_LOADERS[tab];
  if (!t) return Promise.resolve();
  if (!TAB_LOADS[tab]) {
    TAB_LOADS[tab] = (async () => t.run())().catch(e => {
      TAB_LOADS[tab] = null;
      const st = document.getElementById(t.status);
      if (st) st.textContent = `Could not ${t.what}: ` + (e && e.message ? e.message : e);
    });
  }
  return TAB_LOADS[tab];
}

// ---- Tabs (2026-11-25) ------------------------------------------------------
// One area on screen at a time (the page was ~10,000px tall on a phone). The
// old in-page anchors still work: #pending -> People, #freshness -> Health.
// 2026-12-01: Overview is the first tab and the default (owner: "I can't really
// see what's going on").
const TAB_OF_HASH = { overview: "overview", business: "business", jobs: "business", coverage: "business", outreach: "business", flags: "business", growth: "business", funnel: "business", usage: "usage", people: "people", pending: "people", attention: "attention",
  sources: "sources", health: "health", freshness: "health", inventory: "inventory" };
const DEFAULT_TAB = "overview";
function showTab(tab, push) {
  const tabs = document.getElementById("adminTabs");
  if (!tabs) return;
  if (!tabs.querySelector(`[data-tab="${tab}"]`)) tab = DEFAULT_TAB;
  tabs.querySelectorAll("[data-tab]").forEach(b => { const on = b.dataset.tab === tab; b.setAttribute("aria-selected", String(on)); b.classList.toggle("on", on); });
  document.querySelectorAll("#adminShell > section[data-tab]").forEach(s => { s.hidden = s.dataset.tab !== tab; });
  if (push && location.hash.slice(1) !== tab) history.replaceState(null, "", "#" + tab);
  loadTab(tab);
}
// Phone layout (2026-11-25, owner: the admin page "still needs work"): every
// table cell carries its column name, so CSS can show a row as a card of
// "label: value" lines on a phone instead of columns squeezed to one letter.
function labelTableCells(root) {
  (root || document).querySelectorAll("#adminShell table:not(.admin-cardable)").forEach(t => {
    const heads = [...t.querySelectorAll("thead th")].map(th => th.textContent.trim());
    if (!heads.length) return;
    t.classList.add("admin-cardable");
    t.querySelectorAll("tbody tr").forEach(tr => {
      [...tr.children].forEach((td, i) => { if (!td.dataset.label && heads[i]) td.dataset.label = heads[i]; });
    });
  });
}
function watchTables() {
  const shell = document.getElementById("adminShell");
  if (!shell || shell.dataset.tablesWatched) return;
  shell.dataset.tablesWatched = "1";
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; labelTableCells(shell); });
  }).observe(shell, { childList: true, subtree: true });
  labelTableCells(shell);
}
// The long technical explanation under each heading (table names, migration
// numbers) folds behind "About this section"; status lines stay visible.
function foldSectionNotes() {
  document.querySelectorAll("#adminShell > section").forEach(sec => {
    if (sec.querySelector(":scope > details.admin-about")) return;
    const notes = [...sec.querySelectorAll(":scope > p.admin-note")].filter(p => !p.hasAttribute("role") && !p.id);
    if (!notes.length) return;
    const d = document.createElement("details");
    d.className = "admin-about";
    d.innerHTML = "<summary>About this section</summary>";
    notes[0].before(d);
    notes.forEach(p => d.appendChild(p));
  });
}
function initTabs() {
  const tabs = document.getElementById("adminTabs");
  if (!tabs || tabs.dataset.ready) return;
  tabs.dataset.ready = "1";
  foldSectionNotes();
  watchTables();
  // #pending keeps its exact markup (the approval e-mail links to it and a
  // test pins it), so its tab is set here rather than in admin.html.
  const pending = document.getElementById("pending");
  if (pending && !pending.dataset.tab) pending.dataset.tab = "people";
  tabs.addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) { showTab(b.dataset.tab, true); window.scrollTo(0, 0); } });
  window.addEventListener("hashchange", () => showTab(TAB_OF_HASH[location.hash.slice(1)] || DEFAULT_TAB, false));
  showTab(TAB_OF_HASH[location.hash.slice(1)] || DEFAULT_TAB, false);
  // Any button marked data-goto-tab opens that tab (the Overview tiles use it).
  const shell = document.getElementById("adminShell");
  shell.addEventListener("click", e => {
    const g = e.target.closest("[data-goto-tab]");
    if (g) { showTab(g.dataset.gotoTab, true); window.scrollTo(0, 0); }
  });
  shell.addEventListener("keydown", e => {
    const g = e.target.closest("[data-goto-tab]");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); showTab(g.dataset.gotoTab, true); window.scrollTo(0, 0); }
  });
}

// ---- Users & usage (2026-11-25) ---------------------------------------------
// Owner: "a better view of the users, links clicked, how many times they
// return - full analysis". Read from public.product_events (admins read every
// row under RLS, "product_events: admin read") and public.profiles (admin full
// access). Counts only per account; no search text exists in the events.
// "Came back" = active on two or more different days in the period.
const LINK_EVENTS = {
  official_source_opened: "Official county / source page", acquisition_source_opened: "How-to-buy source page",
  acquisition_instructions_opened: "Purchase instructions", application_opened: "Application form",
  link_opened: "Other outside link"
};
const USAGE_DAY_MS = 86400000;
async function usageEvents(days) {
  const since = new Date(Date.now() - days * USAGE_DAY_MS).toISOString();
  const out = [];
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await sb.from("product_events").select("user_id,event,state,props,created_at")
      .gte("created_at", since).order("created_at", { ascending: true }).range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
function localDay(iso) { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function agoText(iso) {
  if (!iso) return "never";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  const d = Math.round(s / 86400);
  return d === 1 ? "yesterday" : d + " days ago";
}
let USAGE_CACHE = null;
async function refreshUsageAnalysis() {
  const status = document.getElementById("adminAnalysisStatus");
  if (!status) return;
  const daysSel = document.getElementById("adminUsageDays");
  const hideSel = document.getElementById("adminUsageAdmins");
  if (daysSel && !daysSel.dataset.ready) {
    daysSel.dataset.ready = "1";
    daysSel.addEventListener("change", () => { USAGE_CACHE = null; refreshUsageAnalysis(); });
    hideSel.addEventListener("change", () => renderUsageAnalysis());
  }
  const days = Number(daysSel ? daysSel.value : 30) || 30;
  status.textContent = "Loading usage";
  let events, profiles;
  try {
    // The Overview has already read the last 30 days and every profile.
    const have = days === 30 && PEOPLE.events !== null && !PEOPLE.eventsError && PEOPLE.profiles !== null;
    const [ev, pr] = have ? [PEOPLE.events, { data: PEOPLE.profiles }] : await Promise.all([usageEvents(days),
      sb.from("profiles").select("id,email,is_admin,approved,requested_at")]);
    if (pr.error) throw pr.error;
    events = ev; profiles = pr.data || [];
  } catch (e) {
    const missing = e && (e.code === "PGRST205" || /schema cache/i.test(e.message || ""));
    status.textContent = missing ? "Usage tracking is not enabled on this deployment (migration 024)." : "Could not load usage: " + (e && e.message ? e.message : e);
    return;
  }
  USAGE_CACHE = { days, events, profiles };
  renderUsageAnalysis();
}
function usageModel() {
  const { days, events, profiles } = USAGE_CACHE;
  const hideAdmins = (document.getElementById("adminUsageAdmins") || {}).value !== "show";
  const prof = new Map(profiles.map(p => [p.id, p]));
  const admins = new Set(profiles.filter(p => p.is_admin).map(p => p.id));
  const ev = events.filter(e => !(hideAdmins && admins.has(e.user_id)));
  const people = new Map();
  const person = id => {
    if (!people.has(id)) people.set(id, { id, sessions: 0, views: 0, searches: 0, links: 0, saves: 0, days: new Set(), first: null, last: null, ref: null, refAt: null });
    return people.get(id);
  };
  const daily = new Map();
  const links = new Map();
  ev.forEach(e => {
    const u = person(e.user_id);
    const day = localDay(e.created_at);
    u.days.add(day);
    if (!u.first || e.created_at < u.first) u.first = e.created_at;
    if (!u.last || e.created_at > u.last) u.last = e.created_at;
    if (e.event === "session_start") {
      u.sessions++;
      // The earliest visit that names a ?ref= source is where the account came from.
      const ref = e.props && typeof e.props === "object" && e.props.ref ? String(e.props.ref) : "";
      if (ref && (!u.refAt || e.created_at < u.refAt)) { u.ref = ref; u.refAt = e.created_at; }
    }
    else if (e.event === "property_viewed") u.views++;
    else if (e.event === "search_performed") u.searches++;
    else if (e.event === "property_saved" || e.event === "property_watched") u.saves++;
    if (LINK_EVENTS[e.event]) {
      u.links++;
      const host = e.props && typeof e.props === "object" && e.props.host ? String(e.props.host) : "";
      // An outside link reads as its website ("zillow.com"); the in-property
      // acquisition / source links keep their kind.
      const key = e.event === "link_opened" && host ? host : LINK_EVENTS[e.event] + (host ? " · " + host : "");
      links.set(key, (links.get(key) || 0) + 1);
    }
    const d = daily.get(day) || { users: new Set(), sessions: 0 };
    d.users.add(e.user_id);
    if (e.event === "session_start") d.sessions++;
    daily.set(day, d);
  });
  // Every account in the period, including those with no activity at all.
  profiles.forEach(p => { if (!(hideAdmins && p.is_admin)) person(p.id); });
  const rows = [...people.values()].map(u => {
    const p = prof.get(u.id) || {};
    const ret = !u.days.size ? "none" : u.days.size >= 2 ? "returned" : "once";
    return Object.assign(u, { email: p.email || "(account removed)", admin: !!p.is_admin, approved: !!p.approved, joined: p.requested_at || null, activeDays: u.days.size, ret });
  }).sort((a, b) => (b.last || "").localeCompare(a.last || "") || a.email.localeCompare(b.email));
  const active = rows.filter(r => r.activeDays);
  const week = Date.now() - 7 * USAGE_DAY_MS;
  const sources = new Map();
  rows.forEach(r => {
    const k = r.ref || "";
    const s = sources.get(k) || { ref: k, accounts: 0, active: 0, returned: 0, views: 0, links: 0 };
    s.accounts++; if (r.activeDays) s.active++; if (r.ret === "returned") s.returned++;
    s.views += r.views; s.links += r.links;
    sources.set(k, s);
  });
  return {
    days, rows, sources: [...sources.values()].sort((a, b) => (!a.ref) - (!b.ref) || b.accounts - a.accounts || a.ref.localeCompare(b.ref)), links: [...links.entries()].sort((a, b) => b[1] - a[1]),
    daily: Array.from({ length: days }, (_, i) => { const k = localDay(new Date(Date.now() - (days - 1 - i) * USAGE_DAY_MS).toISOString()); const d = daily.get(k); return { day: k, users: d ? d.users.size : 0, sessions: d ? d.sessions : 0 }; }),
    totals: {
      accounts: rows.length, active: active.length, active7: active.filter(r => Date.parse(r.last) >= week).length,
      returned: active.filter(r => r.ret === "returned").length,
      sessions: rows.reduce((s, r) => s + r.sessions, 0), views: rows.reduce((s, r) => s + r.views, 0),
      searches: rows.reduce((s, r) => s + r.searches, 0), links: rows.reduce((s, r) => s + r.links, 0)
    }
  };
}
function renderUsageAnalysis() {
  if (!USAGE_CACHE) return;
  const m = usageModel();
  const t = m.totals;
  const pct = (a, b) => b ? Math.round(100 * a / b) + "%" : "-";
  document.getElementById("adminAnalysisStatus").textContent =
    `${t.active} of ${t.accounts} account${t.accounts === 1 ? "" : "s"} used the app in the last ${m.days} days; ${t.returned} came back on another day (${pct(t.returned, t.active)} of active).`;
  const tile = (n, label, sub) => `<div class="ua-tile"><b>${esc(n)}</b><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`;
  document.getElementById("adminUsageTiles").innerHTML = [
    tile(t.active, "Active accounts", `${t.active7} in the last 7 days`),
    tile(t.returned, "Came back", `${pct(t.returned, t.active)} of active`),
    tile(t.sessions, "Visits", t.active ? `${(t.sessions / t.active).toFixed(1)} per active account` : ""),
    tile(t.views, "Properties opened", ""),
    tile(t.searches, "Searches / filters", ""),
    tile(t.links, "Outside links clicked", "")
  ].join("");
  const max = Math.max(1, ...m.daily.map(d => d.users));
  document.getElementById("adminUsageDaily").innerHTML = `<h3 class="ua-h">People active per day</h3>
    <div class="ua-bars" role="img" aria-label="Active accounts per day">${m.daily.map(d =>
      `<span class="ua-bar" style="--h:${Math.round(100 * d.users / max)}%" title="${esc(d.day)}: ${d.users} account${d.users === 1 ? "" : "s"}, ${d.sessions} visit${d.sessions === 1 ? "" : "s"}"></span>`).join("")}</div>
    <div class="ua-bars-axis"><span>${esc(dateOnly(m.daily[0].day))}</span><span>Today</span></div>`;
  document.getElementById("adminUsageLinks").innerHTML = `<h3 class="ua-h">Outside links clicked</h3>` + (m.links.length
    ? `<ul class="ua-list">${m.links.map(([k, n]) => `<li><span>${esc(k)}</span><b>${n}</b></li>`).join("")}</ul>`
    : `<p class="admin-note">No outside link clicks recorded in this period.</p>`)
    + `<p class="admin-note">Every outside link is counted by its website name (never the full address). Before Nov 25, 2026 only county source pages, purchase instructions and application forms were counted.</p>`;
  let refBox = document.getElementById("adminUsageSources");
  const linksBox = document.getElementById("adminUsageLinks");
  if (!refBox && linksBox) { refBox = document.createElement("div"); refBox.id = "adminUsageSources"; refBox.className = linksBox.className; linksBox.after(refBox); }
  if (refBox) {
    const tagged = m.sources.filter(s => s.ref);
    refBox.innerHTML = `<h3 class="ua-h">Where accounts came from</h3>` + (tagged.length
      ? `<ul class="ua-list">${m.sources.map(s => `<li data-ref="${esc(s.ref)}"><span>${esc(s.ref || "No source link")}</span><b title="accounts · active · came back · properties opened · outside links">${s.accounts} · ${s.active} active · ${s.returned} back · ${s.views} opened · ${s.links} links</b></li>`).join("")}</ul>`
      : `<p class="admin-note">No account has arrived through a tagged link yet.</p>`)
      + `<p class="admin-note">From the <code>?ref=</code> code in the link a visitor first arrived with (for example taxacq.com/?ref=fb-flland for one Facebook group), recorded from Nov 30, 2026. Each row: accounts, active in this period, came back on another day, properties opened, outside links clicked. Visitors who never sign up are not counted here.</p>`;
  }
  const people = document.getElementById("adminUsagePeople");
  const RET = { returned: "Came back", once: "One day only", none: "No activity" };
  const render = () => `<h3 class="ua-h">Every account</h3><ul class="ua-people">${m.rows.map(r => `<li class="ua-person" data-ret="${r.ret}">
      <div class="ua-person-head"><span class="ua-email">${esc(r.email)}</span>${r.admin ? `<span class="ua-chip">Admin</span>` : ""}<span class="ua-chip ua-ret-${r.ret}">${RET[r.ret]}</span></div>
      <div class="ua-person-meta">Last active ${esc(agoText(r.last))}${r.joined ? ` · signed up ${esc(dateOnly(r.joined))}` : ""}${r.ref ? ` · came from ${esc(r.ref)}` : ""}</div>
      <dl class="ua-stats"><div><dt>Days active</dt><dd>${r.activeDays}</dd></div><div><dt>Visits</dt><dd>${r.sessions}</dd></div><div><dt>Properties</dt><dd>${r.views}</dd></div><div><dt>Searches</dt><dd>${r.searches}</dd></div><div><dt>Links</dt><dd>${r.links}</dd></div><div><dt>Saved</dt><dd>${r.saves}</dd></div></dl>
    </li>`).join("")}</ul>`;
  // E-mail addresses only on request (same rule as Customers & access).
  if (people.dataset.revealed) people.innerHTML = render();
  else {
    people.innerHTML = `<h3 class="ua-h">Every account</h3><button class="admin-btn admin-btn-quiet" type="button" id="adminUsagePeopleShow">Show ${m.rows.length} account${m.rows.length === 1 ? "" : "s"}</button>`;
    document.getElementById("adminUsagePeopleShow").addEventListener("click", () => { people.dataset.revealed = "1"; people.innerHTML = render(); });
  }
}

// Product usage (migration 024's product_usage_summary(), admin-only on the
// server: is_admin() inside a SECURITY DEFINER function). Without 024 the
// card says so instead of showing zeros.
const USAGE_LABELS = {
  session_start: "Sessions", search_performed: "Searches / filter changes", property_viewed: "Property pages viewed",
  property_saved: "Favorites added", property_watched: "Watchlist adds", acquisition_source_opened: "Acquisition source links opened",
  acquisition_instructions_opened: "Acquisition instructions opened", application_opened: "Application documents opened",
  official_source_opened: "Official source links opened", export_performed: "Exports", alert_created: "Alerts set up",
  alert_opened: "Alerts opened", saved_search_created: "Saved searches created", saved_search_opened: "Saved searches opened"
};
async function refreshUsage() {
  const status = document.getElementById("adminUsageStatus");
  const list = document.getElementById("adminUsageList");
  if (!status || !list) return;
  const { data, error } = await sb.rpc("product_usage_summary", { p_days: 30 });
  if (error) {
    const missing = error.code === "PGRST202" || /could not find the function/i.test(error.message || "");
    status.textContent = missing ? "Usage analytics are not enabled on this deployment yet (migration 024 has not been applied)." : "Could not load usage: " + error.message;
    list.innerHTML = "";
    return;
  }
  const rows = data || [];
  status.textContent = rows.length ? "" : "No usage recorded in the last 30 days.";
  list.innerHTML = rows.length ? `<table class="admin-usage-table"><thead><tr><th>Action</th><th>Count</th><th>Accounts</th></tr></thead><tbody>${rows.map(r =>
    `<tr data-event="${esc(r.event)}"><td>${esc(USAGE_LABELS[r.event] || r.event)}</td><td>${esc(r.events)}</td><td>${esc(r.users)}</td></tr>`).join("")}</tbody></table>` : "";
}

// Sources (all-sources enrichment engine, 2026-10-01): the unified source
// inventory (public/source-inventory.json, generated from the repository by
// scripts/build_source_inventory.py - value-free) joined with the registry's
// live per-unit freshness (migration 021 columns, approved-read RLS). A source
// the registry does not track shows "not tracked", never a guessed date.
let SOURCES = null;
let FRESHNESS = new Map();
let REGISTRY_UNITS = null;   // every county_source_registry row with its freshness columns (null = the columns are not live)
const TYPE_LABELS = { GOVERNMENT: "Government", DOCUMENT: "PDF / document", GIS: "GIS / parcel", COURT_PUBLIC_RECORD: "Court / public record",
  PUBLIC_NOTICE: "Public notice", AUCTION_VENDOR: "Auction vendor", THIRD_PARTY: "Third party", FEDERAL_DATASET: "Federal dataset" };
// One read of the registry per refresh, shared by Needs attention, Sources,
// Health and Inventory (it used to be read twice).
let REGISTRY_READ = null;
function registryRead() {
  if (!REGISTRY_READ) {
    REGISTRY_READ = (async () => sb.from("county_source_registry")
      .select("state,county,source_id,ledgers,inventory_type,verification_status,canonical_url,document_url,purchase_url,last_attempt_at,last_attempt_status,last_success_at,last_success_row_count,consecutive_failures,last_error_category"))();
    REGISTRY_READ.then(r => { if (r.error) REGISTRY_READ = null; }, () => { REGISTRY_READ = null; });
  }
  return REGISTRY_READ;
}
async function loadRegistryUnits() {
  const { data, error } = await registryRead();
  REGISTRY_UNITS = error ? null : (data || []);
  FRESHNESS = new Map((REGISTRY_UNITS || []).map(r => [`${r.state}:${r.county}:${r.source_id || "unharvested_list"}`, r]));
}
async function loadSourceData() {
  const inventory = async () => {
    if (SOURCES) return;
    try {
      const resp = await fetch("source-inventory.json", { cache: "no-cache" });   // re-checked with the server, re-sent only when it changed
      SOURCES = resp.ok ? await resp.json() : null;
    } catch { SOURCES = null; }
  };
  await Promise.all([inventory(), loadRegistryUnits()]);
}
async function refreshSources() {
  const status = document.getElementById("adminSourcesStatus");
  if (!status) return;
  await loadSourceData();
  if (!SOURCES) { status.textContent = "The source inventory could not be loaded."; return; }
  const stSel = document.getElementById("adminSourcesState");
  const tySel = document.getElementById("adminSourcesType");
  if (stSel.options.length === 1) {
    [...new Set(SOURCES.sources.map(s => s.state))].sort().forEach(st => stSel.add(new Option(st, st)));
    Object.entries(TYPE_LABELS).forEach(([k, v]) => tySel.add(new Option(v, k)));
    ["adminSourcesState", "adminSourcesGov", "adminSourcesType"].forEach(id => document.getElementById(id).addEventListener("change", () => renderSources()));
  }
  renderSources();
}
function sourceDate(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d) ? d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "";
}
// The table is 600+ rows of ten cells: the first SOURCES_FIRST are drawn, the
// rest when "Show all" is pressed. The status line always counts every row.
const SOURCES_FIRST = 40;
function renderSources(all) {
  const status = document.getElementById("adminSourcesStatus");
  const list = document.getElementById("adminSourcesList");
  const st = document.getElementById("adminSourcesState").value;
  const gov = document.getElementById("adminSourcesGov").value;
  const ty = document.getElementById("adminSourcesType").value;
  const rows = SOURCES.sources.filter(s => (!st || s.state === st) && (!gov || s.governance === gov) && (!ty || s.source_type === ty));
  const counts = { APPROVED: 0, REVIEW_REQUIRED: 0, HARD_BLOCKED: 0 };
  rows.forEach(s => { counts[s.governance] += 1; });
  status.textContent = `${rows.length} source(s): ${counts.APPROVED} approved, ${counts.REVIEW_REQUIRED} review required, ${counts.HARD_BLOCKED} hard blocked.`;
  list.innerHTML = rows.length ? `<table class="admin-usage-table admin-sources-table"><thead><tr><th>State</th><th>County</th><th>Source</th><th>Type</th><th>Governance</th><th>Access</th><th>Last checked</th><th>Last successful read</th><th>Last failure</th><th>Next action</th></tr></thead><tbody>${(all ? rows : rows.slice(0, SOURCES_FIRST)).map(s => {
    const f = FRESHNESS.get(s.source_id);
    const lastOk = f ? (sourceDate(f.last_success_at) || "never") : "not tracked";
    const failure = f && Number(f.consecutive_failures) > 0 ? `${esc(f.last_attempt_status || "FAILED")} (${esc(f.last_error_category || "error")}) ×${esc(f.consecutive_failures)}` : (f ? "none" : "not tracked");
    const link = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a>` : esc(s.name);
    return `<tr data-source="${esc(s.source_id)}" data-governance="${esc(s.governance)}"><td>${esc(s.state)}</td><td>${esc(s.county)}</td>
      <td>${link}<br><span class="admin-note">${esc(s.publisher)} · ${esc((s.roles || []).join(", "))}</span></td>
      <td>${esc(TYPE_LABELS[s.source_type] || s.source_type)}</td>
      <td><span class="gov-${esc(s.governance.toLowerCase())}">${esc(s.governance)}</span>${s.governance_reason ? `<br><span class="admin-note">${esc(s.governance_reason)}</span>` : ""}</td>
      <td>${esc(s.access)}${s.access_note ? `<br><span class="admin-note">${esc(s.access_note)}</span>` : ""}</td>
      <td>${esc(s.last_checked || "")}</td><td>${esc(lastOk)}</td><td>${failure}</td><td>${esc(s.next_action || "")}</td></tr>`;
  }).join("")}</tbody></table>` : "";
  if (!all && rows.length > SOURCES_FIRST) {
    const more = document.createElement("button");
    more.type = "button";
    more.id = "adminSourcesShowAll";
    more.className = "admin-btn admin-btn-quiet admin-show-all";
    more.textContent = `Show all ${rows.length} sources`;
    more.addEventListener("click", () => renderSources(true));
    list.appendChild(more);
  }
}

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function requestedOn(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d) ? d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "date not recorded";
}

// Approval e-mail (migration 030 + supabase/functions/notify-approval): the
// approval queued one notification in the same transaction; this asks the
// server to send what is due (fire-and-forget, never blocks the approval).
// Opening this page also sweeps any notification whose retry is due.
function sendApprovalNotifications() {
  try { sb.functions.invoke("notify-approval", { body: {} }).catch(() => {}); } catch (e) { /* never blocks approval */ }
}

// Notification health for administrators (counts only, never an address).
// The outbox holds two kinds; each is counted on its own.
async function approvalNotificationStatus() {
  const { data, error } = await sb.from("account_notifications").select("status,kind");
  if (error || !data) return "";
  const line = (kind, one, many) => {
    const rows = data.filter(r => (r.kind || "account_approved") === kind);
    const n = (st) => rows.filter(r => r.status === st).length;
    const waiting = n("pending") + n("sending") + n("failed");
    return waiting ? ` ${waiting} ${waiting === 1 ? one + " is" : many + " are"} waiting to be sent or retried${n("failed") ? " (" + n("failed") + " failed so far)" : ""}.` : "";
  };
  return line("account_approved", "approval e-mail", "approval e-mails") + line("admin_new_signup", "new sign-up alert", "new sign-up alerts");
}

// The one approval write on this page (Pending sign-ups and the Needs attention
// Approve button both use it): the same server-checked update the app's own
// admin panel makes.
function approveAccount(id) {
  return sb.from("profiles")
      .update({ approved: true, approved_at: new Date().toISOString() })
      .eq("id", id);
}

async function refreshPending() {
  const status = document.getElementById("adminPendingStatus");
  const list = document.getElementById("adminPendingList");
  const { data, error } = await sb.from("profiles").select("id,email,requested_at").eq("approved", false).order("requested_at");
  if (error) { status.textContent = "Could not load pending accounts: " + error.message; list.innerHTML = ""; return; }
  const rows = data || [];
  status.textContent = (rows.length ? rows.length + (rows.length === 1 ? " account is" : " accounts are") + " waiting for approval." : "No accounts are waiting for approval.")
    + await approvalNotificationStatus();
  list.innerHTML = rows.map(p => `
    <span class="admin-approval-row" data-id="${esc(p.id)}">
      <span class="admin-approval-info"><span class="admin-approval-name">${esc(p.email || p.id)}</span></span>
      <span class="admin-approval-when">requested ${esc(requestedOn(p.requested_at))}</span>
      <button class="mini-btn admin-approve-btn" type="button" data-id="${esc(p.id)}">Approve</button>
    </span>`).join("");
  list.querySelectorAll(".admin-approve-btn").forEach(btn => btn.addEventListener("click", async () => {
    btn.disabled = true;
    btn.textContent = "Approving";
    const { error: updErr } = await approveAccount(btn.dataset.id);
    if (updErr) { btn.disabled = false; btn.textContent = "Approve"; status.textContent = "Could not approve: " + updErr.message; return; }
    sendApprovalNotifications();
    await refreshPending();
    await refreshPeopleState();
  }));
}

// Customers & access (paid beta, migration 027): admin_billing_overview()
// is admin-only on the server (it raises for anyone else) and returns the
// SAME entitlement decision the app enforces. Before 027 is applied, access
// is approval only - the card says so and lists accounts from profiles.
// 2026-12-14 (migration 064): an approved account is a Member; "Tester" only when an
// administrator marked it (profiles.is_tester). The server's own role name for an
// approved account stays "tester" (027's entitlement); displayRole() names it.
const ROLE_LABELS = { admin: "Admin", member: "Member", tester: "Tester", customer: "Customer", inactive: "No access" };
function displayRole(r) {
  if (r.is_admin || r.role === "admin") return "admin";
  if (r.role === "tester" || r.role === "member") return isTester(r.user_id || r.id) ? "tester" : "member";
  return r.role || "inactive";
}
function roleCounts(rows, keys) {
  const c = rows.reduce((m, r) => { const k = displayRole(r); m[k] = (m[k] || 0) + 1; return m; }, {});
  return keys.map(k => `${c[k] || 0} ${ROLE_LABELS[k].toLowerCase()}`).join(" · ");
}
const STATE_LABELS = {
  admin_override: "Administrator", tester_beta: "Approved by an administrator", manual_customer: "Granted by an administrator",
  active: "Paid - active", trial: "Paid - trial", cancelling: "Paid - cancellation scheduled",
  payment_failed_grace: "Payment failed - in grace period", payment_failed: "Payment failed - access paused",
  cancelled: "Cancelled", inactive: "Pending / no subscription"
};
// One date format across admin ("Oct 23, 2026", UTC), matching the other admin
// date helpers. Previously this alone printed ISO dates (2026-10-23).
function dateOnly(v) { const t = v ? Date.parse(v) : NaN; return Number.isNaN(t) ? "" : new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }); }
async function refreshCustomers() {
  const status = document.getElementById("adminCustomersStatus");
  const list = document.getElementById("adminCustomersList");
  if (!status || !list) return;
  const { data, error } = await sb.rpc("admin_billing_overview");
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message || "");
    if (!missing) { status.textContent = "Could not load accounts: " + error.message; list.innerHTML = ""; return; }
    let { data: profs, error: pErr } = await sb.from("profiles").select("id,email,approved,is_admin,is_tester,requested_at,trial_ends_at,access_revoked_at").order("requested_at");
    if (pErr && (pErr.code === "42703" || /is_tester/.test(String(pErr.message || "")))) {
      ({ data: profs, error: pErr } = await sb.from("profiles").select("id,email,approved,is_admin,requested_at,trial_ends_at,access_revoked_at").order("requested_at"));
    }
    if (pErr && (pErr.code === "42703" || /access_revoked_at|trial_ends_at/.test(String(pErr.message || "")))) {
      ({ data: profs, error: pErr } = await sb.from("profiles").select("id,email,approved,is_admin,requested_at").order("requested_at"));
    }
    if (pErr) { status.textContent = "Could not load accounts: " + pErr.message; list.innerHTML = ""; return; }
    const now = Date.now();
    const rows = (profs || []).map(p => {
      const trialEnd = p.trial_ends_at ? Date.parse(p.trial_ends_at) : NaN;
      const onTrial = !p.approved && !p.is_admin && trialEnd > now;
      const cancelled = !!p.access_revoked_at;
      return { user_id: p.id, email: p.email, is_admin: !!p.is_admin, approved: !!p.approved, trial_ends_at: p.trial_ends_at || null,
        cancelled, joined: p.requested_at, is_tester: !!p.is_tester,
        role: p.is_admin ? "admin" : p.approved && !cancelled ? "member" : "inactive",
        state: p.is_admin ? "admin_override" : cancelled ? "cancelled" : p.approved ? "tester_beta" : onTrial ? "trial" : "inactive",
        access: !!(p.is_admin || (!cancelled && (p.approved || onTrial || OPEN_ACCESS_ON))),
        reason: p.is_admin ? "Administrator" : cancelled ? "Cancelled by an administrator " + dateOnly(p.access_revoked_at)
          : p.approved ? "Approved by an administrator" : onTrial ? "Trial until " + dateOnly(p.trial_ends_at)
          : OPEN_ACCESS_ON ? "Free period (open access)" : "Waiting for approval" };
    });
    rows.forEach(r => noteTesterMark(r.user_id, r.is_tester));
    status.textContent = "Billing is not installed yet (migration 027 is not applied): access comes from approval only. " +
      roleCounts(rows, ["member", "tester", "admin", "inactive"]) + ".";
    CUSTOMER_ROWS = rows;
    revealable(list, () => customersTable(rows, false));
    return;
  }
  const rows = data || [];
  status.textContent = `${rows.length} account${rows.length === 1 ? "" : "s"}: ` +
    roleCounts(rows, ["member", "tester", "customer", "admin", "inactive"]) + ".";
  revealable(list, () => customersTable(rows, true));
}
// Account e-mail addresses are not on screen until asked for: this page shows
// no e-mail by default (screen sharing, shoulder surfing).
// Once shown, a refresh after an account action keeps the list open.
var CUSTOMERS_SHOWN = false;
var CUSTOMER_ROWS = [];
function revealable(list, render) {
  if (CUSTOMERS_SHOWN) { list.innerHTML = render(); return; }
  list.innerHTML = `<button class="admin-btn admin-btn-quiet" type="button" id="adminCustomersShow">Show accounts</button>`;
  document.getElementById("adminCustomersShow").addEventListener("click", () => { CUSTOMERS_SHOWN = true; list.innerHTML = render(); });
}
var LAST_CUSTOMERS = null;   // { rows, billing } - the table re-draws after a tester mark without a server read
function customersTable(rows, billing) {
  LAST_CUSTOMERS = { rows, billing };
  if (!rows.length) return "";
  const head = `<tr><th>Account</th><th>Access</th><th>Why</th>${billing ? "<th>Subscription</th><th>Period end</th><th>Problem</th>" : ""}<th>Actions</th></tr>`;
  const body = rows.map(r => {
    const problem = r.state === "payment_failed" || r.state === "payment_failed_grace" ? "Payment failed" + (r.payment_failed_at ? " " + dateOnly(r.payment_failed_at) : "")
      : r.cancel_at_period_end ? "Cancels at period end" : r.last_payment_status === "failed" ? "Last payment failed" : "";
    const id = r.user_id || r.id;
    const role = displayRole(r);
    const tester = !r.is_admin && r.role !== "admin" && isTester(id);   // the chip shows on any marked account; the label only on one with access
    return `<tr data-role="${esc(role)}" data-state="${esc(r.state)}" data-user="${esc(id || "")}"${tester ? ' class="acct-tester"' : ""}>
      <td>${esc(r.email || r.user_id || "")}${tester ? ` <span class="ua-chip acct-tester-chip">tester</span>` : ""}<br><span class="admin-sub acct-activity">${esc(activityLine(id))}</span></td>
      <td><b>${esc(ROLE_LABELS[role] || role)}</b>${r.access ? "" : " (no access)"}<br><span class="admin-sub">${esc(STATE_LABELS[r.state] || r.state || "")}</span></td>
      <td>${esc(r.reason || "")}</td>
      ${billing ? `<td>${esc(r.subscription_status || "None")}${r.stripe_subscription_id ? `<br><span class="admin-sub">${esc(r.stripe_subscription_id)}</span>` : ""}</td>
      <td>${esc(dateOnly(r.current_period_end))}</td><td>${esc(problem)}</td>` : ""}
      <td>${accountActionsHtml(r)}</td>
    </tr>`;
  }).join("");
  return `<table class="admin-usage-table admin-customers-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

// ---- Account actions (2026-11-30, owner; migration 046) ---------------------
// "would like the admin page to be more inclusive including deleting users or
// extending trial or canceling them". The server decides every action:
// admin_account_action / admin_delete_account raise for anyone but an
// administrator, and refuse the caller's own account and other administrators.
// The buttons below are only a way to ask; nothing here grants anything.
var ACCOUNT_ACTIONS_MISSING = "Account actions need migration 046 (scripts/migrations/046_admin_account_actions.sql) applied on the server.";
function accountActionsHtml(r) {
  const id = r.user_id || r.id;
  if (!id || r.is_admin || r.role === "admin") return `<span class="admin-sub">-</span>`;
  const b = (action, label, extra = "") => `<button class="mini-btn admin-acct-btn" type="button" data-acct-action="${action}" data-id="${esc(id)}" data-email="${esc(r.email || "")}"${extra}>${label}</button>`;
  return [
    b("extend_trial", "+7 days", ' data-days="7"'),
    b("extend_trial", "+30 days", ' data-days="30"'),
    r.approved ? "" : b("approve", "Approve"),
    r.cancelled || r.state === "cancelled" ? b("restore", "Restore") : b("cancel", "Cancel access"),
    b("delete", "Delete"),
    `<button class="mini-btn admin-tester-btn" type="button" data-id="${esc(id)}" aria-pressed="${isTester(id) ? "true" : "false"}">${isTester(id) ? "Unmark tester" : "Mark as tester"}</button>`,
    learnClassesHtml(id),
  ].join(" ");
}
function rpcMissing(error) {
  return !!error && (error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message || ""));
}
var ACCOUNT_ACTIONS_WIRED = false;
function initAccountActions() {
  const list = document.getElementById("adminCustomersList");
  if (!list || ACCOUNT_ACTIONS_WIRED) return;
  ACCOUNT_ACTIONS_WIRED = true;
  list.addEventListener("change", e => { const cb = e.target.closest(".acct-learn-cb"); if (cb) toggleLearnGrant(cb); });
  list.addEventListener("click", async (e) => {
    const tb = e.target.closest(".admin-tester-btn");
    if (tb) {
      const status = document.getElementById("adminAccountActionStatus");
      tb.disabled = true;
      const msg = await setTester(tb.dataset.id, !isTester(tb.dataset.id));
      tb.disabled = false;
      if (status) status.textContent = msg;
      if (LAST_CUSTOMERS) list.innerHTML = customersTable(LAST_CUSTOMERS.rows, LAST_CUSTOMERS.billing);
      renderOverview();
      renderAttentionPeople();
      return;
    }
    const btn = e.target.closest(".admin-acct-btn");
    if (!btn) return;
    const status = document.getElementById("adminAccountActionStatus");
    const { acctAction: action, id, email, days } = btn.dataset;
    const who = email || "this account";
    if (action === "delete") {
      // Two plain confirmations (owner, 2026-12-02): no e-mail typing. The account is
      // deleted for good, so both prompts say so.
      if (!window.confirm(`Delete ${who}? This removes the account and everything it saved (watchlist, research, notes). It cannot be undone.`)) return;
      if (!window.confirm(`Are you sure? ${who} will be permanently deleted.`)) return;
    } else if (action === "cancel") {
      if (!window.confirm(`Cancel access for ${who}? They keep their sign-in but see nothing until you restore them, even during the free period.`)) return;
    }
    btn.disabled = true;
    const { error } = action === "delete"
      ? await sb.rpc("admin_delete_account", { p_user: id })
      : await sb.rpc("admin_account_action", { p_user: id, p_action: action, p_days: Number(days) || 7 });
    if (error) {
      btn.disabled = false;
      status.textContent = rpcMissing(error) ? ACCOUNT_ACTIONS_MISSING : "Could not update the account: " + error.message;
      return;
    }
    status.textContent = { extend_trial: `Trial extended by ${days} days for ${who}.`, approve: `${who} approved.`,
      cancel: `Access cancelled for ${who}.`, restore: `Access restored for ${who}.`, delete: `${who} deleted.` }[action] || "Done.";
    if (action === "approve") sendApprovalNotifications();
    await refreshCustomers();
    await refreshPending();
    await refreshPeopleState();
  });
}

// The free period (migration 043's open_access switch): while it is on, every
// signed-in account reads the app, approval or not. Admin-only read and write
// (admin_open_access_state / admin_set_open_access, migration 046).
var OPEN_ACCESS_ON = false;
async function refreshOpenAccess() {
  const box = document.getElementById("adminOpenAccess");
  if (!box) return;
  const { data, error } = await sb.rpc("admin_open_access_state");
  if (error) { box.hidden = true; return; }
  OPEN_ACCESS_ON = data === true;
  box.hidden = false;
  document.getElementById("adminOpenAccessText").textContent = OPEN_ACCESS_ON
    ? "Free period is ON: every signed-in account can use TAXACQ without approval (cancelled accounts excepted)."
    : "Free period is OFF: an account needs approval or an unexpired trial.";
  const btn = document.getElementById("adminOpenAccessToggle");
  btn.textContent = OPEN_ACCESS_ON ? "Turn off free period" : "Turn on free period";
  btn.onclick = async () => {
    const turnOn = !OPEN_ACCESS_ON;
    if (!window.confirm(turnOn ? "Turn the free period ON? Every signed-in account will be able to use the app."
      : "Turn the free period OFF? Accounts without approval or an active trial will lose access right away.")) return;
    btn.disabled = true;
    const { error: e } = await sb.rpc("admin_set_open_access", { p_enabled: turnOn });
    btn.disabled = false;
    const st = document.getElementById("adminAccountActionStatus");
    if (e) { st.textContent = "Could not change the free period: " + e.message; return; }
    st.textContent = turnOn ? "Free period turned on." : "Free period turned off.";
    await refreshOpenAccess();
    await refreshCustomers();
  };
}

// The alert e-mails (migration 053) and the push notifications (054): off, test
// (administrators only) or on. The database enforces each; a control is hidden
// until its migration is applied.
const ALERT_SWITCHES = [
  { box: "adminSearchEmail", sel: "adminSearchEmailMode", name: "Alert e-mails", read: "admin_saved_search_email_mode", set: "admin_set_saved_search_email", sure: "a test e-mail reached you" },
  { box: "adminPushAlerts", sel: "adminPushAlertsMode", name: "Push notifications", read: "admin_push_alerts_mode", set: "admin_set_push_alerts", sure: "a test notification reached your own phone" }
];
async function refreshAlertSwitch(w) {
  const box = document.getElementById(w.box), sel = document.getElementById(w.sel);
  if (!box || !sel) return;
  const { data, error } = await sb.rpc(w.read);
  box.hidden = !!error || !["off", "test", "on"].includes(data);
  if (box.hidden) return;
  sel.value = data;
  sel.onchange = async () => {
    const want = sel.value, st = document.getElementById("adminAccountActionStatus");
    if (want === "on" && !window.confirm(`Turn this on for everybody who asks for it: ${w.name}? Do this only after ${w.sure}.`)) { sel.value = data; return; }
    sel.disabled = true;
    const { error: e } = await sb.rpc(w.set, { p_mode: want });
    sel.disabled = false;
    st.textContent = e ? `Could not change it (${w.name}): ${e.message}` : `${w.name}: ${sel.options[sel.selectedIndex].text}.`;
    await refreshAlertSwitch(w);
  };
}

// ---- Features: built, not placed yet (2026-12-29, migration 078) -------------
// One row per feature in /ui-features.json (the app reads the same file's keys:
// app.js UI_FEATURE_KEYS, a test pins the two equal). Off / test / on; test shows
// the feature to administrators only, in place on the live site.
// ---- Competitors: the price line (migration 079), administrators only ----
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some(v => v !== "")) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some(v => v !== "")) rows.push(row);
  const head = rows.shift() || [];
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] || "").trim()])));
}
async function refreshCompetitors() {
  const list = document.getElementById("adminCompetitorsList"), st = document.getElementById("adminCompetitorsStatus");
  const load = document.getElementById("adminCompetitorsLoad");
  if (!list || !st) return;
  if (load && !load.firstChild) load.innerHTML = `<label>Load a research file (CSV) <input type="file" id="adminCompetitorsFile" accept=".csv,text/csv"></label>`;
  const file = document.getElementById("adminCompetitorsFile");
  if (file && !file.dataset.bound) {
    file.dataset.bound = "1";
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      const rows = parseCsv(await f.text());
      st.textContent = `Loading ${rows.length} rows`;
      const { data, error } = await sb.rpc("admin_load_competitor_prices", { p_rows: rows });
      st.textContent = error ? "Could not load the file: " + error.message : `${data} rows saved.`;
      file.value = "";
      if (!error) refreshCompetitors();
    });
  }
  const { data, error } = await sb.rpc("admin_competitor_prices");
  if (error) { st.textContent = "The price line is not set up yet (migration 079 is not applied)."; if (file) file.disabled = true; list.innerHTML = ""; return; }
  const rows = data || [];
  st.textContent = rows.length ? `${rows.length} plans, read ${esc(String(rows[0].checked_on))}.` : "No rows yet. Load the research file above.";
  const cell = v => esc(v || "");
  list.innerHTML = rows.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Competitor</th><th>Plan</th><th>Per month</th><th>Per year</th><th>Free / trial</th><th>Behind the paywall</th><th>Alerts</th><th>Where the data comes from</th><th>Updated</th><th>Read</th></tr></thead><tbody>${rows.map(r => `<tr>
    <td>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${cell(r.competitor)}</a>` : cell(r.competitor)}</td><td>${cell(r.plan)}</td>
    <td>${cell(r.price_monthly_usd)}</td><td>${cell(r.price_annual_usd)}</td><td>${cell([r.free_tier, r.trial].filter(Boolean).join(" · "))}</td>
    <td>${cell(r.paywalled_features)}</td><td>${cell(r.alerts)}</td><td>${cell(r.data_source)} <small>(${cell(r.data_source_basis)})</small></td>
    <td>${cell(r.update_frequency)}</td><td>${cell(String(r.checked_on || ""))}</td></tr>`).join("")}</tbody></table></div>` : "";
}
async function refreshUiFeatures() {
  const list = document.getElementById("adminFeaturesList"), st = document.getElementById("adminFeaturesStatus");
  if (!list || !st) return;
  let defs = [];
  try { defs = (await (await fetch("/ui-features.json", { cache: "no-store" })).json()).features || []; } catch { defs = []; }
  const { data, error } = await sb.rpc("get_ui_features");
  if (error) { st.textContent = "The switches are not set up yet (migration 078 is not applied). Every feature below stays off."; }
  const modes = (!error && data && typeof data === "object") ? data : {};
  if (!error) st.textContent = `${defs.length} features. ${defs.filter(d => modes[d.key] === "on").length} on, ${defs.filter(d => modes[d.key] === "test").length} in test.`;
  const groups = [...new Set(defs.map(d => d.area))];
  list.innerHTML = groups.map(g => `<h3 class="ua-h">${esc(g)}</h3>` + defs.filter(d => d.area === g).map(d => `
    <div class="admin-feature-row">
      <div class="admin-feature-text"><b>${esc(d.name)}</b><span class="admin-note">${esc(d.what)} Where: ${esc(d.where)}.</span></div>
      <select data-feature="${esc(d.key)}" aria-label="${esc(d.name)}"${error ? " disabled" : ""}>
        ${["off", "test", "on"].map(m => `<option value="${m}"${(modes[d.key] || "off") === m ? " selected" : ""}>${m === "off" ? "Off" : m === "test" ? "Test (admins only)" : "On (everyone)"}</option>`).join("")}
      </select>
    </div>`).join("")).join("");
  list.querySelectorAll("select[data-feature]").forEach(sel => {
    sel.onchange = async () => {
      const key = sel.dataset.feature, want = sel.value, def = defs.find(d => d.key === key) || { name: key };
      if (want === "on" && !window.confirm(`Show "${def.name}" to every customer?`)) { sel.value = modes[key] || "off"; return; }
      sel.disabled = true;
      const { error: e } = await sb.rpc("admin_set_ui_feature", { p_key: key, p_mode: want });
      st.textContent = e ? `Could not change ${def.name}: ${e.message}` : `${def.name}: ${sel.options[sel.selectedIndex].text}. Reload the app to see it.`;
      sel.disabled = false;
      if (e) sel.value = modes[key] || "off"; else modes[key] = want;
    };
  });
}

// ---- Sources: refresh and run a harvest (2026-11-30, owner) ------------------
// "need a refresh button for sources or something along those lines". Refresh
// re-reads the inventory and every unit's last read. Run asks the
// admin-run-job function (admin JWT checked on the server) to start ONE
// allow-listed job of the harvest workflow; the list is the function's own
// (supabase/functions/_shared/admin_run_job_core.js JOBS - a test pins this
// copy equal to it).
var RUN_JOBS = {
  laft: "Available (Lands Available / LAFT lists)",
  deeds: "Auctions (Florida tax deed sales)",
  certificates: "Liens & certificates (Florida)",
  texas: "Texas (vendor and county lists)",
  expansion: "Other states (MI, WY, SC, CO, WI, MO, OK, PA, MN, TN, AZ)",
  outcomes: "Auction results",
  publication: "Publication gate (re-check what customers see)",
};
var RUN_ACTIONS_URL = "https://github.com/rodzmodzllc-max/taxdeed-scraper/actions/workflows/harvest-and-sync.yml";
async function runJobCall(body) {
  try {
    const { data, error } = await sb.functions.invoke("admin-run-job", { body });
    if (error) {
      let detail = "";
      try { detail = (await error.context.json()).error || ""; } catch { /* not JSON */ }
      return { error: detail || error.message || "error", status: error.context && error.context.status };
    }
    return { data };
  } catch (e) { return { error: e && e.message ? e.message : String(e) }; }
}
function runJobErrorText(r) {
  if (r.error === "not_configured") return "Starting a harvest from here needs the GITHUB_DISPATCH_TOKEN secret on the admin-run-job function. Until then, start it on GitHub: ";
  if (r.status === 404 || /not found|Failed to send/i.test(r.error || "")) return "The admin-run-job function is not deployed yet. Start the harvest on GitHub instead: ";
  return "Could not start the harvest (" + r.error + "). Start it on GitHub instead: ";
}
async function refreshRuns() {
  const list = document.getElementById("adminRunList");
  if (!list) return;
  const r = await runJobCall({ action: "runs" });
  if (r.error || !r.data) { list.innerHTML = ""; return; }
  const runs = r.data.runs || [];
  list.innerHTML = runs.length ? `<table class="admin-usage-table admin-runs-table"><thead><tr><th>Started</th><th>Run</th><th>Status</th></tr></thead><tbody>${runs.map(x =>
    `<tr><td>${esc(agoText(x.created_at))}</td><td><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title || "Harvest")}</a> <span class="admin-sub">${esc(x.event === "workflow_dispatch" ? "started by hand" : "scheduled")}</span></td>
    <td>${esc(x.status === "completed" ? (x.conclusion || "done") : x.status)}</td></tr>`).join("")}</tbody></table>` : "";
}
var RUN_WIRED = false;
function initRunJob() {
  const sel = document.getElementById("adminRunJob");
  if (!sel || RUN_WIRED) return;
  RUN_WIRED = true;
  Object.entries(RUN_JOBS).forEach(([k, v]) => sel.add(new Option(v, k)));
  const status = document.getElementById("adminRunStatus");
  document.getElementById("adminSourcesRefresh").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true; b.textContent = "Refreshing";
    try { REGISTRY_READ = null; SOURCES = null; await refreshSources(); await Promise.all([refreshFreshness(), refreshRuns()]); }
    finally { b.disabled = false; b.textContent = "Refresh"; }
    status.textContent = "Refreshed " + new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) + ".";
  });
  document.getElementById("adminRunStart").addEventListener("click", async (e) => {
    const job = sel.value;
    if (!window.confirm(`Start the "${RUN_JOBS[job]}" harvest now? It runs on GitHub Actions and updates the live data when it finishes (usually 5-45 minutes).`)) return;
    const b = e.currentTarget;
    b.disabled = true;
    const r = await runJobCall({ action: "dispatch", job });
    b.disabled = false;
    if (r.error) {
      status.innerHTML = esc(runJobErrorText(r)) + `<a href="${RUN_ACTIONS_URL}" target="_blank" rel="noopener noreferrer">harvest workflow</a> (Run workflow, job = ${esc(job)}).`;
      return;
    }
    status.textContent = `Started "${RUN_JOBS[job]}". It appears in the list below within a minute; press Refresh when it finishes.`;
    setTimeout(refreshRuns, 4000);
  });
  refreshRuns();
}

// ---- Operator diagnostics (moved here from the customer Dashboard, 2026-10-10) ----
// Dataset health is DERIVED at read time from public.source_health and must
// stay in step with scripts/source_health.py derive_health() and with the
// customer page's healthOf() in app.js (the customer page shows one plain
// status per source; this page shows the operator detail behind it).
const HEALTH_STALE_MULTIPLIER = 2;
const HEALTH_TEXT = { HEALTHY: "Healthy", INCOMPLETE: "Incomplete", FAILED: "Failed", STALE: "Stale", NOT_RUN: "Not run" };
function healthOf(rec, now) {
  const t = now || Date.now();
  if (!rec || !rec.last_attempt_at) return "NOT_RUN";
  if (rec.last_attempt_status === "FAILED") return "FAILED";
  if (rec.completeness === "INCOMPLETE") return "INCOMPLETE";
  if (rec.mode === "scheduled" && rec.cadence_hours) {
    if (!rec.last_success_at) return "FAILED";
    const age = (t - Date.parse(rec.last_success_at)) / 3600000;
    if (age > rec.cadence_hours * HEALTH_STALE_MULTIPLIER) return "STALE";
  }
  return "HEALTHY";
}
function relativeTime(iso) {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (isNaN(t)) return "unknown";
  const h = Math.round((Date.now() - t) / 3600000);
  if (h < 1) return "under an hour ago";
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
// One row per dataset with the operator detail (cadence, last success, last
// attempt and its status, row count, completeness, incomplete units, error).
function healthRowHtml(rec) {
  const health = healthOf(rec);
  const units = rec.units_total !== null && rec.units_total !== undefined
    ? `${rec.units_complete}/${rec.units_total} units complete` : "completeness not gated";
  const bits = [
    rec.mode === "manual" ? "manual runs, no schedule" : (rec.cadence_hours ? `every ${rec.cadence_hours}h` : "scheduled"),
    `last success ${relativeTime(rec.last_success_at)}`,
    `last attempt ${relativeTime(rec.last_attempt_at)} (${String(rec.last_attempt_status || "?").toLowerCase()})`,
    rec.row_count !== null && rec.row_count !== undefined ? `${rec.row_count} rows` : "row count unknown",
    units
  ];
  const inc = (rec.incomplete_units || []).slice(0, 4);
  const detail = inc.length ? ` · incomplete: ${inc.join(", ")}${(rec.incomplete_units || []).length > 4 ? ", …" : ""}` : (rec.error && health === "FAILED" ? ` · ${rec.error}` : "");
  return `<tr class="health-row" data-source="${esc(rec.source)}" data-health="${esc(health)}" data-state="${esc(rec.state || "")}"><td>${esc(rec.state || "")}</td><td>${esc(rec.label || rec.source)}</td><td><span class="health-badge ${esc(health.toLowerCase())}">${esc(HEALTH_TEXT[health] || health)}</span></td><td>${esc(bits.join(" · "))}${esc(detail)}</td></tr>`;
}
// One row per (county, source) unit: last read / last complete read / rows at
// that read / consecutive failures, plus the three operator states the
// customer page only summarises (source unavailable, no complete read in 36h,
// back-off hold - scripts/unit_freshness.py).
function unitRowHtml(u) {
  const last = u.last_attempt_status ? String(u.last_attempt_status).toLowerCase() : "?";
  const ok = u.last_attempt_status === "COMPLETE" || u.last_attempt_status === "EMPTY";
  const bits = [
    `last read ${relativeTime(u.last_attempt_at)} (${last})`,
    u.last_success_at ? `last complete read ${relativeTime(u.last_success_at)}` : "no complete read recorded",
    u.last_success_row_count !== null && u.last_success_row_count !== undefined ? `${u.last_success_row_count} rows at that read` : "row count unknown"
  ];
  if (Number(u.consecutive_failures) > 0) bits.push(`${u.consecutive_failures} consecutive failed attempt${Number(u.consecutive_failures) === 1 ? "" : "s"}`);
  const unavailable = u.last_attempt_status === "SOURCE_UNAVAILABLE" || /^(TRANSPORT_|PROXY_|ACCESS_)/.test(String(u.last_error_category || ""));
  if (unavailable) bits.push("source unavailable at the last attempt - inventory kept, nothing closed");
  const sinceSuccess = u.last_success_at ? (Date.now() - Date.parse(u.last_success_at)) / 3600000 : null;
  if (sinceSuccess === null || isNaN(sinceSuccess) || sinceSuccess > 36) bits.push("no complete read in the last 36 hours");
  if (Number(u.consecutive_failures) >= 3) bits.push("back-off: attempted at most once per 48 hours until a read succeeds");
  return `<tr class="unit-row" data-state="${esc(u.state)}" data-county="${esc(u.county)}" data-source="${esc(u.source_id || "")}" data-fresh="${ok ? "current" : "stale"}" data-unavailable="${unavailable ? "1" : "0"}"><td>${esc(u.state)}</td><td>${esc(u.county)}</td><td class="admin-sub">${esc(u.source_id || "")}${u.ledgers ? ` · ${esc(u.ledgers)}` : ""}</td><td><span class="health-badge ${ok ? "healthy" : "stale"}">${ok ? "Current" : "Stale"}</span></td><td>${esc(bits.join(" · "))}</td></tr>`;
}
let HEALTH_ROWS = null;
async function refreshFreshness() {
  const status = document.getElementById("adminFreshnessStatus");
  if (!status) return;
  const [{ data, error }] = await Promise.all([sb.from("source_health").select("*").order("source"), loadRegistryUnits()]);
  HEALTH_ROWS = error ? null : (data || []);
  const sel = document.getElementById("adminFreshnessState");
  if (sel && sel.options.length === 1) {
    const states = new Set();
    (HEALTH_ROWS || []).forEach(r => { if (r.state && r.state !== "ALL") states.add(r.state); });
    (REGISTRY_UNITS || []).forEach(r => { if (r.state) states.add(r.state); });
    [...states].sort().forEach(st => sel.add(new Option(st, st)));
    sel.addEventListener("change", renderFreshness);
  }
  renderFreshness();
}
function renderFreshness() {
  const status = document.getElementById("adminFreshnessStatus");
  const list = document.getElementById("adminFreshnessList");
  const units = document.getElementById("adminUnitList");
  if (!status || !list || !units) return;
  const st = (document.getElementById("adminFreshnessState") || {}).value || "";
  const health = HEALTH_ROWS === null ? null : HEALTH_ROWS.filter(r => !st || r.state === st || r.state === "ALL");
  const reg = REGISTRY_UNITS === null ? null : REGISTRY_UNITS.filter(u => u.last_attempt_at && (!st || u.state === st))
    .sort((a, b) => String(a.state).localeCompare(String(b.state)) || String(a.county).localeCompare(String(b.county)) || String(a.source_id || "").localeCompare(String(b.source_id || "")));
  const parts = [];
  // Two different records: the dataset-health table (one row per dataset run)
  // and the county read status (one row per source unit). "Not recorded" in one
  // says nothing about the other, so each is labelled by its own name.
  if (health === null) parts.push("Dataset health (source_health table): not recorded on this deployment (migration 016 not live). This is not a failed read.");
  else parts.push(`Dataset health (source_health): ${health.length} dataset${health.length === 1 ? "" : "s"} with a recorded run.`);
  if (reg === null) parts.push("County read status (unit_freshness): not recorded on this deployment (migration 021 not live).");
  else parts.push(`County read status (unit_freshness): ${reg.length} source unit${reg.length === 1 ? "" : "s"} with a recorded read. Each unit's CURRENT or STALE label is its own last read, not the dataset health above.`);
  status.textContent = parts.join(" ");
  list.innerHTML = health && health.length ? `<table class="admin-usage-table admin-sources-table admin-health-table"><thead><tr><th>State</th><th>Dataset</th><th>Health</th><th>Operator detail</th></tr></thead><tbody>${health.map(healthRowHtml).join("")}</tbody></table>` : "";
  // Up to 50 units at once; the rest sit in a disclosure labelled with their count
  // (the list was 360 rows on one screen).
  const unitTable = rows => `<table class="admin-usage-table admin-sources-table admin-units-table"><thead><tr><th>State</th><th>County</th><th>Source</th><th>Read</th><th>Operator detail</th></tr></thead><tbody>${rows.map(unitRowHtml).join("")}</tbody></table>`;
  const UNIT_FIRST = 50;
  units.innerHTML = reg && reg.length
    ? unitTable(reg.slice(0, UNIT_FIRST)) + (reg.length > UNIT_FIRST ? `<details class="admin-more-units"><summary>Show the other ${reg.length - UNIT_FIRST} county source units</summary>${unitTable(reg.slice(UNIT_FIRST))}</details>` : "")
    : "";
}

// Needs attention (2026-10-29). One list of every place a person has to act,
// so the owner is never the one who finds a dead source first (the Hendry
// FL Lands Available record: its list file 404'd, the county's read had
// failed 33 times and the record was already withheld - but each fact sat in
// a different view). One row per unit (state, county, source); every reason
// comes from a recorded field:
//   * county_source_registry: last read status, failure streak, last complete
//     read and last_error_category (scripts/unit_freshness.py). A unit is
//     listed when its last read is FAILED / INCOMPLETE / SOURCE_UNAVAILABLE,
//     its last complete read is older than ATTENTION_STALE_DAYS, or it is a
//     production source with no read on record;
//   * source_link_checks (migration 036): a link BROKEN on 2+ separate daily
//     checks, tied to its unit through the registry row or the active
//     properties rows that carry it, else acquisition-evidence.json;
//   * properties: Available rows withheld as unconfirmed (last_seen_at NULL or
//     older than 7 days - app.js unconfirmedAvailable), counted per unit.
// Nothing here guesses a cause: a failure with no recorded category reads
// "reason not recorded". Counts and place names only - no parcel, address or
// owner is read or shown.
const ATTENTION_STALE_DAYS = 2;
const ATTENTION_UNCONFIRMED_DAYS = 7;   // app.js UNCONFIRMED_DAYS
// A BROKEN link record counts only while the daily link check still finds the
// link (2026-11-30): check_source_links.py never deletes a row, so a link the
// sources stopped naming kept its last BROKEN mark for weeks (83 Michigan rows
// read COMPLETE but showed a dead template link from Oct 28).
const ATTENTION_LINK_RECENT_DAYS = 3;
// One source failing the same way in this many counties or more is one row
// ("in 32 counties"), not 32: it is one cause and one decision.
const ATTENTION_GROUP_MIN = 3;
const ATTENTION_LEDGER_NAMES = { AUCTIONS: "Auctions", AVAILABLE: "Available", LIENS_CERTIFICATES: "Liens & Certificates", auction: "Auctions", laft: "Available", certificate: "Liens & Certificates" };
// last_error_category -> [what happened, what is needed]. Keys cover
// scripts/laft_status.py ERROR_CATEGORIES plus the categories the Texas and
// expansion harvesters write (tests/python/test_needs_attention.py pins it).
const ATTENTION_READ_REASONS = {
  TRANSPORT_HTTP_403_BLOCKED: ["site blocks automated reads (HTTP 403 / Cloudflare challenge)", "a decision on how to read it: a recorded permission, a proxy route, or a manual capture"],
  TRANSPORT_HTTP_404: ["list file / page moved (HTTP 404)", "the current link to the county's list"],
  TRANSPORT_HTTP_4XX: ["site refused the request (HTTP 4xx)", "a look at the source page to see what it now requires"],
  TRANSPORT_HTTP_5XX: ["source site returned a server error (HTTP 5xx)", "nothing if it clears on the next run; a look at the site if it persists"],
  TRANSPORT_TIMEOUT: ["site did not answer in time", "nothing if it clears on the next run; a look at the site if it persists"],
  TRANSPORT_CONNECTION: ["site could not be reached (connection refused or address does not resolve)", "check the site still exists at this address"],
  TRANSPORT_REQUEST_FAILED: ["the request to the site failed", "check the latest job log for the failed request"],
  TRANSPORT_PAGE_FAILED: ["a page of the feed failed after its retries", "nothing if it clears on the next run; a look at the feed if it persists"],
  TRANSPORT: ["the site could not be read", "check the latest job log for the failed request"],
  PROXY_FAILURE: ["site blocks automated reads and the fallback proxy also failed", "a check of the proxy account"],
  PROXY_NOT_CONFIGURED: ["site blocks automated reads and no proxy key is set", "a proxy key, or another recorded way to read it"],
  ACCESS_DENIED: ["a login or disclaimer gate was not passed", "check whether the list now sits behind a login or a click-through"],
  PLACEHOLDER_TENANT: ["the platform shows a test placeholder, not the county's list", "the county's real list address"],
  PARSE_NO_TABLE: ["no list found on the page and no 'none available' statement", "a look at the page: the list may have moved or changed format"],
  PARSE_FORMAT_CHANGE: ["list format changed", "a parser update for the new format"],
  PARSE_COUNT_MISMATCH: ["rows read do not match the count the source shows", "a parser check"],
  PARSE_TRUNCATED: ["source says more rows exist than were read", "a parser check of the paging"],
  PARSE_UNREADABLE_DOCUMENT: ["the list file could not be read (unreadable document)", "a look at the file: it may be a scan or a different format"],
  PARSE_UNREAD_ROWS: ["some list entries carry no property account the reader could identify", "a parser check of those entries in the list file"],
  SOURCE_INDEX_UNREAD: ["the vendor's page listing its counties could not be read, so this county's read is not vouched for", "nothing if it clears on the next run; a look at the vendor's site if it persists"],
  UNCONFIRMED_EMPTY: ["list could not be confirmed (zero rows and no 'none available' statement)", "check whether the county really lists nothing today"],
  SOURCE_LINK_MISSING: ["the page no longer links to the list file", "the current link to the county's list"],
  PERMISSION_DENIED: ["no recorded permission to read this source, so nothing was requested", "a permission record in data/source_permissions.csv"],
  UNKNOWN: ["unexpected error", "check the latest job log"]
};
const ATTENTION_LINK_DETAIL = {
  HTTP_404: "HTTP 404", HTTP_410: "HTTP 410 - removed", SOFT_404: "page reads 'not found'", DNS: "site address no longer resolves"
};
// referenced_by (check_source_links.py) -> what the link is, most specific first.
const ATTENTION_LINK_ROLES = [
  ["registry.document_url", "list file link"], ["properties.document_url", "list file link"], ["properties.otc_provenance.document", "list file link"],
  ["properties.list_url", "list page link"], ["properties.otc_provenance.list", "list page link"], ["registry.canonical_url", "source page link"],
  ["registry.purchase_url", "purchase page link"], ["properties.purchase_url", "purchase page link"], ["properties.url_auction", "auction site link"],
  ["properties.otc_provenance.application", "application form link"], ["acquisition-evidence", "acquisition instructions link"],
  ["properties.otc_provenance.evidence", "acquisition instructions link"]
];
function attentionDate(iso) {
  const t = iso ? Date.parse(iso) : NaN;
  return isNaN(t) ? "" : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
function attentionLinkRole(refs) {
  const list = Array.isArray(refs) ? refs.map(String) : String(refs || "").replace(/^\{|\}$/g, "").split(",");
  const hit = ATTENTION_LINK_ROLES.find(([k]) => list.includes(k));
  return hit ? hit[1] : "source link";
}
function attentionLinkNeed(detail) {
  if (detail === "DNS") return "the site's current address (the domain no longer resolves)";
  return "the current link (the page or file moved)";
}
// The read problem of one registry unit, or null when it reads fine.
function attentionReadProblem(u, now) {
  const t = now || Date.now();
  const st = String(u.last_attempt_status || "");
  const success = u.last_success_at ? Date.parse(u.last_success_at) : NaN;
  const staleMs = ATTENTION_STALE_DAYS * 86400000;
  const lastGood = isNaN(success) ? "no complete read on record" : `last complete read ${attentionDate(u.last_success_at)}`;
  if (!u.last_attempt_at) {
    if (u.verification_status !== "PRODUCTION_VERIFIED") return null;   // a candidate is never harvested
    return { kind: "read", group: "noread", start: null, text: "No read recorded for this source in this county", need: "check that the job reading this source records its reads" };
  }
  const failing = st === "FAILED" || st === "INCOMPLETE" || st === "SOURCE_UNAVAILABLE";
  if (failing) {
    const cat = String(u.last_error_category || "");
    const known = ATTENTION_READ_REASONS[cat]
      || (cat.startsWith("TRANSPORT_") ? ATTENTION_READ_REASONS.TRANSPORT : null)
      || (cat.startsWith("PARSE_") ? ["the list could not be read as expected (" + cat + ")", "a parser check"] : null);
    let reason = known ? known[0] : (cat ? `reason code ${cat}` : "reason not recorded");
    let need = known ? known[1] : "check the latest job log";
    if (!cat && st === "SOURCE_UNAVAILABLE") { reason = "source could not be reached"; need = "a look at the site if it persists"; }
    const word = st === "INCOMPLETE" ? "List read incomplete" : "List read failing";
    const streak = Number(u.consecutive_failures) > 0 ? `${u.consecutive_failures} failed read${Number(u.consecutive_failures) === 1 ? "" : "s"} in a row` : "";
    return { kind: "read", group: `${st}|${cat}`, summary: `${word}: ${reason}`, start: isNaN(success) ? null : success, text: [`${word}: ${reason}`, streak, lastGood].filter(Boolean).join(" · "), need };
  }
  if (isNaN(success) || t - success > staleMs) {
    const days = isNaN(success) ? null : Math.floor((t - success) / 86400000);
    return { kind: "read", group: "stale", summary: "No recent complete read", start: isNaN(success) ? null : success,
      text: days === null ? "No complete read on record" : `No complete read in ${days} days (${lastGood})`,
      need: "check the scheduled job is still reading this source" };
  }
  return null;
}
async function attentionRegistry() {
  const { data, error } = await registryRead();
  if (error) throw new Error("the county read status (" + (error.message || error.code) + ")");
  return data || [];
}
async function attentionBrokenLinks() {
  const out = [];
  let after = null;
  for (let i = 0; i < 50; i++) {
    let q = sb.from("source_link_checks").select("url,host,status,http_code,detail,first_failed_at,checked_at,consecutive_failures,referenced_by")
      .eq("status", "BROKEN").gte("consecutive_failures", 2)
      .gte("checked_at", new Date(Date.now() - ATTENTION_LINK_RECENT_DAYS * 86400000).toISOString())
      .order("url").limit(1000);
    if (after !== null) q = q.gt("url", after);
    const { data, error } = await q;
    if (error) {
      if (/PGRST205|42P01/.test(String(error.code || ""))) return null;   // migration 036 not on this deployment
      throw new Error("the link checks (" + (error.message || error.code) + ")");
    }
    (data || []).forEach(r => { if (r && r.url && Number(r.consecutive_failures) >= 2) out.push(r); });
    if (!data || data.length < 1000) break;
    after = data[data.length - 1].url;
  }
  return out;
}
// The active rows that carry one of the dead links in a link column: which units
// a dead link belongs to. Units only - no row identity is kept. The link check
// records where each address was found (referenced_by, "properties.<column>"),
// so only that column is searched; a link found only in the registry or the
// evidence file needs no read of the properties table at all. A check with no
// recorded place is looked for in every link column.
const ATTENTION_LINK_COLUMNS = ["document_url", "list_url", "purchase_url", "url_auction"];
async function attentionLinkOwners(links) {
  const owners = new Map();   // url -> Map(unitKey -> unit)
  const add = (url, unit) => { if (!owners.has(url)) owners.set(url, new Map()); owners.get(url).set(unit.key, unit); };
  for (const col of ATTENTION_LINK_COLUMNS) {
    const urls = [...new Set(links.filter(l => {
      const refs = Array.isArray(l.referenced_by) ? l.referenced_by : [];
      return !refs.length || refs.includes("properties." + col);
    }).map(l => l.url))];
    for (let i = 0; i < urls.length; i += 20) {
      const chunk = urls.slice(i, i + 20);
      const { data, error } = await sb.from("properties").select(`state,county,source,source_id,harvester_source,${col}`)
        .in(col, chunk).in("status", ["active", "available"]).limit(1000);
      if (error) throw new Error("the properties carrying a broken link (" + (error.message || error.code) + ")");
      (data || []).forEach(p => add(p[col], attentionUnit(p.state || "FL", p.county, p.source_id || p.harvester_source, p.source)));
    }
  }
  return owners;
}
// The Available records nobody has confirmed for a week. One read over the whole
// table passed the server's 8 s limit and failed, so it is asked per group of
// states (each group up to ATTENTION_GROUP_ROWS listed rows, by the registry's
// own row counts). A state larger than that is asked only about the counties
// whose list has not been read completely within the week: a complete read
// confirms or closes every record of its county. With no registry to go by,
// the whole table is asked, and a failure is named as before.
const ATTENTION_GROUP_ROWS = 6000;
function attentionUnconfirmedScopes(registry, cutoff) {
  const byState = new Map();
  (registry || []).filter(r => r.state && (!r.ledgers || /AVAILABLE/.test(r.ledgers))).forEach(r => {
    if (!byState.has(r.state)) byState.set(r.state, { rows: 0, stale: new Set() });
    const s = byState.get(r.state);
    s.rows += Number(r.last_success_row_count) || 0;
    if (r.county && (!r.last_success_at || Date.parse(r.last_success_at) < Date.parse(cutoff))) s.stale.add(r.county);
  });
  if (!byState.size) return [{}];
  const scopes = [];
  let group = null;
  [...byState].sort((a, b) => b[1].rows - a[1].rows).forEach(([state, s]) => {
    if (s.rows > ATTENTION_GROUP_ROWS) { if (s.stale.size) scopes.push({ states: [state], counties: [...s.stale] }); return; }
    if (!group || group.rows + s.rows > ATTENTION_GROUP_ROWS) { group = { states: [], rows: 0 }; scopes.push(group); }
    group.states.push(state); group.rows += s.rows;
  });
  return scopes;
}
async function attentionUnconfirmed(registry) {
  const cutoff = new Date(Date.now() - ATTENTION_UNCONFIRMED_DAYS * 86400000).toISOString();
  const rows = [];
  for (const scope of attentionUnconfirmedScopes(registry, cutoff)) {
    for (let from = 0; from < 200000; from += 1000) {
      let q = sb.from("properties").select("id,state,county,source,source_id,harvester_source,last_seen_at")
        .eq("source", "laft").in("status", ["active", "available"]);
      if (scope.states) q = q.in("state", scope.states);
      if (scope.counties) q = q.in("county", scope.counties);
      // Ordered by last_seen_at first: ordering by id alone makes the server walk every row.
      const { data, error } = await q.or(`last_seen_at.is.null,last_seen_at.lt.${cutoff}`).order("last_seen_at").order("id").range(from, from + 999);
      if (error) throw new Error("the unconfirmed Available records (" + (error.message || error.code) + ")");
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
  }
  return rows;
}
async function attentionEvidence() {
  try {
    const resp = await fetch("acquisition-evidence.json", { cache: "no-cache" });
    return resp.ok ? await resp.json() : null;
  } catch { return null; }
}
function attentionUnit(state, county, sourceId, ledger) {
  const st = String(state || ""), co = String(county || ""), src = String(sourceId || "");
  return { key: `${st}|${co}|${src}`, state: st, county: co, source_id: src, ledger: ledger || null, problems: [] };
}
function attentionLedgerLabel(u) {
  const name = ATTENTION_LEDGER_NAMES[u.ledger] || "";
  if (name === "Available" && u.state === "FL") return "Lands Available";
  return name;
}
// The whole panel from the four reads. `now` is injectable for determinism.
function attentionModel({ registry, links, owners, unconfirmed, evidence }, now) {
  const units = new Map();
  const unitFor = (state, county, src, ledger) => {
    const u = attentionUnit(state, county, src, ledger);
    if (!units.has(u.key)) units.set(u.key, u);
    const cur = units.get(u.key);
    if (!cur.ledger && ledger) cur.ledger = ledger;
    return cur;
  };
  const regLedger = r => r.ledgers ? String(r.ledgers).split("|")[0] : (r.inventory_type ? "AVAILABLE" : null);
  (registry || []).forEach(r => {
    const p = attentionReadProblem(r, now);
    if (p) unitFor(r.state, r.county, r.source_id || "", regLedger(r)).problems.push(p);
  });
  (links || []).forEach(l => {
    const detail = ATTENTION_LINK_DETAIL[l.detail] || (l.http_code ? `HTTP ${l.http_code}` : String(l.detail || "broken"));
    const since = attentionDate(l.first_failed_at);
    const problem = { kind: "link", start: l.first_failed_at ? Date.parse(l.first_failed_at) : null,
      text: `${attentionLinkRole(l.referenced_by)} is dead (${detail}${since ? " since " + since : ""}): ${l.url}`, need: attentionLinkNeed(l.detail), url: l.url };
    const homes = new Map();
    (registry || []).forEach(r => {
      if ([r.canonical_url, r.document_url, r.purchase_url].includes(l.url)) homes.set(`${r.state}|${r.county}|${r.source_id || ""}`, [r.state, r.county, r.source_id || "", regLedger(r)]);
    });
    const carried = owners && owners.get(l.url);
    if (carried) carried.forEach(u => { if (!homes.has(u.key)) homes.set(u.key, [u.state, u.county, u.source_id, u.ledger]); });
    if (!homes.size && evidence) {
      const hit = rec => JSON.stringify(rec).includes(JSON.stringify(l.url));
      (evidence.records || []).concat(evidence.status || []).forEach(rec => {
        if (rec && hit(rec)) homes.set(`${rec.state}|${rec.county}|${rec.source_id || ""}`, [rec.state, rec.county, rec.source_id || "", "AVAILABLE"]);
      });
    }
    if (!homes.size) homes.set(`||${l.host || ""}`, ["", "", l.host || "", null]);
    homes.forEach(([st, co, src, ledger]) => unitFor(st, co, src, ledger).problems.push(problem));
  });
  const byUnit = new Map();
  (unconfirmed || []).forEach(p => {
    const k = `${p.state || "FL"}|${p.county || ""}|${p.source_id || p.harvester_source || ""}`;
    const e = byUnit.get(k) || { state: p.state || "FL", county: p.county || "", src: p.source_id || p.harvester_source || "", n: 0, never: 0, newest: null };
    e.n++;
    if (!p.last_seen_at) e.never++;
    else if (!e.newest || p.last_seen_at > e.newest) e.newest = p.last_seen_at;
    byUnit.set(k, e);
  });
  byUnit.forEach(e => {
    const u = unitFor(e.state, e.county, e.src, "laft");
    const when = e.newest ? `not confirmed by the source since ${attentionDate(e.newest)}` : "never confirmed by the source";
    const mixed = e.newest && e.never ? ` (${e.never} never confirmed)` : "";
    u.problems.push({ kind: "unconfirmed", start: e.newest ? Date.parse(e.newest) + ATTENTION_UNCONFIRMED_DAYS * 86400000 : null,
      text: `${e.n} Available record${e.n === 1 ? "" : "s"} withheld from customers: ${when}${mixed}`,
      need: u.problems.some(p => p.kind === "read") ? "a successful read of this county's list (see above)" : "a read of this county's list that includes them, or confirmation they left the list" });
  });
  const list = attentionGroupRepeats([...units.values()].filter(u => u.problems.length));
  list.forEach(u => {
    const starts = u.problems.map(p => p.start).filter(x => typeof x === "number" && !isNaN(x));
    u.newest = starts.length ? Math.max(...starts) : null;
    u.problems.sort((a, b) => ["read", "link", "unconfirmed"].indexOf(a.kind) - ["read", "link", "unconfirmed"].indexOf(b.kind));
  });
  const newestFirst = (a, b) => (b.newest === null ? -Infinity : b.newest) - (a.newest === null ? -Infinity : a.newest)
    || a.county.localeCompare(b.county) || a.source_id.localeCompare(b.source_id);
  const states = new Map();
  list.forEach(u => { const k = u.state || ""; if (!states.has(k)) states.set(k, []); states.get(k).push(u); });
  const groups = [...states.entries()].map(([state, rows]) => {
    rows.sort(newestFirst);
    return { state, units: rows, newest: rows.reduce((m, u) => (u.newest !== null && (m === null || u.newest > m) ? u.newest : m), null) };
  });
  groups.sort((a, b) => (!a.state) - (!b.state) || (b.newest === null ? -Infinity : b.newest) - (a.newest === null ? -Infinity : a.newest) || a.state.localeCompare(b.state));
  return { total: list.length, groups };
}
// Units whose only problem is the same read failure of the same source in the
// same state fold into one row naming the counties.
function attentionGroupRepeats(units) {
  const buckets = new Map();
  units.forEach(u => {
    const p = u.problems.length === 1 && u.problems[0].kind === "read" && u.problems[0].group ? u.problems[0] : null;
    if (!p || !u.county) return;
    const k = `${u.state}|${u.source_id}|${p.group}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(u);
  });
  const folded = new Set();
  const out = [];
  buckets.forEach(group => {
    if (group.length < ATTENTION_GROUP_MIN) return;
    group.forEach(u => folded.add(u));
    const first = group[0], p = first.problems[0];
    const names = group.map(u => u.county).sort();
    const starts = group.map(u => u.problems[0].start).filter(x => typeof x === "number" && !isNaN(x));
    out.push({ key: `${first.state}||${first.source_id}|${p.group}`, state: first.state, county: "", counties: names, source_id: first.source_id, ledger: first.ledger,
      problems: [{ kind: "read", start: starts.length ? Math.max(...starts) : null,
        text: `${p.summary || p.text} · in ${names.length} counties: ${names.join(", ")}`, need: p.need }] });
  });
  return units.filter(u => !folded.has(u)).concat(out);
}
function attentionRowHtml(u) {
  const where = u.county ? `${u.county}, ${u.state}` : u.counties ? `${u.counties.length} counties, ${u.state}` : (u.state ? u.state : "Not tied to a county");
  const head = [where, attentionLedgerLabel(u), u.source_id].filter(Boolean).join(" · ");
  const kinds = [...new Set(u.problems.map(p => p.kind))].join(",");
  // A read problem (or records a read would re-confirm) is fixed by reading the
  // source again: one button starts the harvest job that feeds this unit. A
  // dead link alone needs a person to find the new address, so it gets none.
  const job = u.problems.some(p => p.kind === "read" || p.kind === "unconfirmed") ? jobForUnit(u) : null;
  const fix = job ? `<p class="attn-fix"><button class="mini-btn attn-fix-btn" type="button" data-job="${esc(job)}">Run refresh</button> <span class="admin-sub">${esc(RUN_JOBS[job] || job)}</span> <span class="attn-fix-status" role="status" aria-live="polite"></span></p>` : "";
  return `<li class="attn-row" data-state="${esc(u.state)}" data-county="${esc(u.county)}" data-source="${esc(u.source_id)}" data-kinds="${esc(kinds)}"${job ? ` data-job="${esc(job)}"` : ""}>`
    + `<p class="attn-where">${esc(head)}</p><ul class="attn-problems">${u.problems.map(p =>
      `<li class="attn-problem" data-kind="${esc(p.kind)}">${esc(p.text)} <span class="attn-need">· what's needed: ${esc(p.need)}</span></li>`).join("")}</ul>${fix}</li>`;
}
// The harvest job (RUN_JOBS) that reads a unit's source: Florida has one job per
// ledger, Texas and Louisiana their own, every other state the expansion job.
function jobForUnit(u) {
  const st = String(u.state || "");
  if (!st) return null;
  const led = String(u.ledger || "");
  const ledger = /^(AUCTIONS|auction|auctions)$/.test(led) ? "auction" : /^(LIENS_CERTIFICATES|certificate|lien)$/.test(led) ? "certificate" : "laft";
  if (st === "FL") return ledger === "auction" ? "deeds" : ledger === "certificate" ? "certificates" : "laft";
  if (st === "TX") return "texas";
  if (st === "LA") return "laft";
  return "expansion";
}
var ATTENTION_FIX_WIRED = false;
function initAttentionFixes() {
  const box = document.getElementById("attention");
  if (!box || ATTENTION_FIX_WIRED) return;
  ATTENTION_FIX_WIRED = true;
  box.addEventListener("click", async (e) => {
    const run = e.target.closest(".attn-fix-btn");
    if (run) {
      const job = run.dataset.job;
      const out = run.parentElement.querySelector(".attn-fix-status");
      if (!window.confirm(`Start the "${RUN_JOBS[job] || job}" harvest now? It reads this source again on GitHub Actions (usually 5-45 minutes); this list updates on the next refresh after it finishes.`)) return;
      run.disabled = true;
      const r = await runJobCall({ action: "dispatch", job });
      run.disabled = false;
      if (r.error) { out.innerHTML = esc(runJobErrorText(r)) + `<a href="${RUN_ACTIONS_URL}" target="_blank" rel="noopener noreferrer">harvest workflow</a> (job = ${esc(job)}).`; return; }
      run.textContent = "Started";
      run.disabled = true;
      out.textContent = "Started - check back when the run finishes.";
      return;
    }
    const pb = e.target.closest(".attn-person-btn");
    if (pb) await personFix(pb);
  });
}
function renderAttention(model, gaps) {
  const head = document.getElementById("adminAttentionLabel");
  const status = document.getElementById("adminAttentionStatus");
  const list = document.getElementById("adminAttentionList");
  if (!head || !status || !list) return;
  head.textContent = `Needs attention (${model.total})`;
  const gapText = gaps.length ? `Could not check ${gaps.join("; ")} - this list may be missing items.` : "";
  status.textContent = model.total ? gapText : (gapText || "Nothing needs attention.");
  // A state with many units shows its first ATTENTION_FIRST rows; the rest fold
  // behind "Show N more" (still in the page, so counts and searches see them).
  const ATTENTION_FIRST = 8;
  list.innerHTML = model.groups.map(g => `<section class="attn-state" data-state="${esc(g.state)}"><p class="attn-state-head">${esc(g.state || "Links not tied to a county")} (${g.units.length})</p><ul class="attn-list">${g.units.slice(0, ATTENTION_FIRST).map(attentionRowHtml).join("")}</ul>${g.units.length > ATTENTION_FIRST
    ? `<details class="attn-more"><summary>Show ${g.units.length - ATTENTION_FIRST} more in ${esc(g.state || "this group")}</summary><ul class="attn-list">${g.units.slice(ATTENTION_FIRST).map(attentionRowHtml).join("")}</ul></details>` : ""}</section>`).join("");
  document.getElementById("attention").dataset.count = String(model.total);
  ATTENTION_MODEL = model;
  updateAttentionTabCount();
}
var ATTENTION_MODEL = null;
function updateAttentionTabCount() {
  const tabCount = document.getElementById("adminTabAttention");
  const n = (ATTENTION_MODEL ? ATTENTION_MODEL.total : 0) + PEOPLE_ATTENTION.length + COMPANIES.filter(c => c.status === "pending").length;
  if (tabCount) tabCount.textContent = n ? String(n) : "";
}
async function refreshAttention() {
  const status = document.getElementById("adminAttentionStatus");
  if (!status) return;
  const gaps = [];
  const safe = async (fn, fallback) => { try { return await fn(); } catch (e) { gaps.push(e && e.message ? e.message : String(e)); return fallback; } };
  const registryFirst = safe(attentionRegistry, []);
  const [registry, links, unconfirmed, evidence] = await Promise.all([
    registryFirst, safe(attentionBrokenLinks, []), registryFirst.then(r => safe(() => attentionUnconfirmed(r), [])), attentionEvidence()
  ]);
  if (links === null) gaps.push("the link checks (migration 036 is not on this deployment)");
  const linkList = links || [];
  const owners = linkList.length ? await safe(() => attentionLinkOwners(linkList), new Map()) : new Map();
  const model = attentionModel({ registry, links: linkList, owners, unconfirmed, evidence });
  renderAttention(model, gaps);
  renderOverview();      // its "Sources needing attention" tile was waiting for this
}

// Collected inventory by source: what is collected in a state against what a
// customer sees. The Detroit customer subset rule is the same deterministic
// rule the customer page applies (app.js detroitSubsetStatus /
// harvesters/otc/detroit_subset.py; tests pin the constants equal).
const DETROIT_SOURCE_IDS = ["mi_detroit_landbank_lots", "mi_detroit_landbank_programs"];
const DETROIT_STRUCTURE_SOURCE_ID = "mi_detroit_landbank_lots";
const DETROIT_STRUCTURE_STATUSES = ["Marketed Structure For Sale"];
const DETROIT_SUBSET_PERCENT = 50;
function fnv1a32(text) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(String(text))) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
function detroitSubsetStatus(p) {
  if (!p || !DETROIT_SOURCE_IDS.includes(p.source_id)) return null;
  if (p.source_id !== DETROIT_STRUCTURE_SOURCE_ID || !DETROIT_STRUCTURE_STATUSES.includes(String(p.inventory_status_raw || "").trim())) return "not_structure";
  const parcel = String(p.parcel || p.case_no || "").trim();
  return fnv1a32(`${p.source_id}|${parcel}`) % 100 < DETROIT_SUBSET_PERCENT ? "in_subset" : "not_selected";
}
const REVIEW_LABELS = { APPROVED: "Approved", APPROVED_GRANDFATHERED: "Approved (grandfathered)", UNREVIEWED: "Unreviewed", RESTRICTED: "Review required", BLOCKED: "Blocked" };
const LEDGER_NAMES = { auction: "Auctions", laft: "Available", certificate: "Liens & Certificates" };
function customerPublishable(status) { return !status || status === "APPROVED" || status === "APPROVED_GRANDFATHERED"; }
function isGoneRow(p) { return p.status && p.status !== "active" && p.status !== "available"; }
const INVENTORY_PAGE = 1000;
const INVENTORY_COLUMNS = "id,source,source_id,harvester_source,county,status,publication_status,last_seen_at,inventory_status_raw,parcel,case_no";
function initInventory() {
  const sel = document.getElementById("adminInventoryState");
  const btn = document.getElementById("adminInventoryLoad");
  const mode = document.getElementById("adminInventoryMode");
  if (!sel || !btn) return;
  const states = new Set((SOURCES && SOURCES.sources ? SOURCES.sources.map(s => s.state) : []).filter(Boolean));
  (REGISTRY_UNITS || []).forEach(r => { if (r.state) states.add(r.state); });
  if (!states.size) ["FL", "TX"].forEach(st => states.add(st));
  if (!sel.options.length) [...states].sort().forEach(st => sel.add(new Option(st, st)));
  if (mode) mode.textContent = String(cfg.publicationMode || "enforced") === "preview"
    ? "Preview mode (config.js publicationMode = preview): customers see rows from every source except BLOCKED sources, labelled by review status; rows the publication and acquisition-path gates withhold stay hidden from customers. Administrators see every collected row."
    : "Customer mode: customers see only approved sources, plus rows that pass the publication and acquisition-path gates. Unreviewed and blocked sources are withheld. Administrators see every collected row, labelled.";
  btn.addEventListener("click", () => loadInventory(sel.value));
}
async function loadInventory(st) {
  const status = document.getElementById("adminInventoryStatus");
  const list = document.getElementById("adminInventoryList");
  const btn = document.getElementById("adminInventoryLoad");
  if (!status || !list || !st) return;
  btn.disabled = true;
  list.innerHTML = "";
  const rows = [];
  try {
    for (let off = 0; ; off += INVENTORY_PAGE) {
      status.textContent = `Loading ${st}: ${rows.length.toLocaleString("en-US")} rows read so far`;
      const { data, error } = await sb.from("properties").select(INVENTORY_COLUMNS).eq("state", st).order("id").range(off, off + INVENTORY_PAGE - 1);
      if (error) { status.textContent = `Could not read ${st}: ${error.message}`; btn.disabled = false; return; }
      const page = data || [];
      rows.push(...page);
      if (page.length < INVENTORY_PAGE) break;
    }
  } catch (e) { status.textContent = `Could not read ${st}: ${e && e.message ? e.message : e}`; btn.disabled = false; return; }
  btn.disabled = false;
  const by = new Map();
  rows.forEach(p => {
    const key = p.source_id || p.harvester_source || "(no source id)";
    const e = by.get(key) || { source: key, ledger: p.source, status: p.publication_status || null, rows: 0, active: 0, customer: 0, counties: new Set(), lastSeen: null,
      detroit: DETROIT_SOURCE_IDS.includes(key), structure: 0, subset: 0 };
    e.rows++;
    if (!isGoneRow(p)) e.active++;
    const det = detroitSubsetStatus(p);
    if (customerPublishable(p.publication_status) && (det === null || det === "in_subset")) e.customer++;
    if (det && det !== "not_structure") e.structure++;
    if (det === "in_subset") e.subset++;
    e.counties.add(p.county || "Unknown");
    if (p.last_seen_at && (!e.lastSeen || p.last_seen_at > e.lastSeen)) e.lastSeen = p.last_seen_at;
    by.set(key, e);
  });
  const summary = [...by.values()].sort((x, y) => (customerPublishable(x.status) - customerPublishable(y.status)) || y.rows - x.rows);
  const pending = summary.filter(e => !customerPublishable(e.status));
  status.textContent = `${st}: ${rows.length.toLocaleString("en-US")} collected row${rows.length === 1 ? "" : "s"} across ${summary.length} source${summary.length === 1 ? "" : "s"}; ${pending.length} source${pending.length === 1 ? "" : "s"} awaiting customer-publication review.`;
  list.innerHTML = summary.length ? `<table class="admin-usage-table admin-sources-table admin-inventory-table"><thead><tr><th>Source</th><th>Ledger</th><th>Source review</th><th>Collected</th><th>Active</th><th>Counties</th><th>Customer-visible</th><th>Detroit subset</th><th>Last read</th></tr></thead><tbody>${summary.map(e =>
    `<tr data-source-id="${esc(e.source)}"><td>${esc(e.source)}</td><td>${esc(LEDGER_NAMES[e.ledger] || e.ledger)}</td><td>${esc(e.status ? (REVIEW_LABELS[e.status] || e.status) : "Not classified")}</td><td>${e.rows}</td><td>${e.active}</td><td>${e.counties.size}</td><td>${e.customer}</td><td>${e.detroit ? `${e.subset} of ${e.structure} with a verified structure` : ""}</td><td>${e.lastSeen ? esc(dateOnly(e.lastSeen)) : "not recorded"}</td></tr>`).join("")}</tbody></table>` : "";
}

// ---- Tester marks (2026-12-14, migration 064) ---------------------------------
// The mark is the server's profiles.is_tester (default false: new sign-ups are not
// testers). Only admin_set_tester() changes it, and it refuses anyone but an
// administrator. It is a label: it leaves accounts out of the Overview counts and
// shows "Tester" instead of "Member"; it grants or removes no access.
// (Before 2026-12-14 the mark lived in one browser's localStorage; that list is
// no longer read.)
var TESTER_MARKS = new Map();      // user id -> true / false, from the last read
var TESTER_COLUMN = null;          // null = not read yet; false = the column is not there (064 not applied)
function noteTesterMark(id, on) { if (id) TESTER_MARKS.set(String(id), !!on); }
function isTester(id) { return !!id && TESTER_MARKS.get(String(id)) === true; }
async function setTester(id, on) {
  const { error } = await sb.rpc("admin_set_tester", { p_user: id, p_on: !!on });
  if (error) return rpcMissing(error) ? LEARN_ACCESS_MISSING : "Could not change the tester mark: " + error.message;
  noteTesterMark(id, on);
  (PEOPLE.profiles || []).forEach(p => { if (p.id === id) p.is_tester = !!on; });
  return on ? "Marked as a tester." : "Tester mark removed.";
}
// ---- end tester marks

// ---- Learn classes (2026-12-14, owner; migration 064) -------------------------
// Every Learn class beyond the four free tutorials is locked. An administrator
// opens one for an account (learn_grants) or answers its request
// (learn_access_requests). The class list is learn.json's public catalog; the
// writes are admin_learn_grant / admin_learn_revoke / admin_learn_decide, which
// refuse anyone but an administrator. Admins read every grant and request (RLS).
var LEARN_ACCESS_MISSING = "Course access needs migration 064 (scripts/migrations/064_learn_course_access.sql) applied on the server.";
var LEARN_ADMIN = { classes: [], grants: new Map(), requests: [], missing: false, error: null };
async function refreshLearnAdmin() {
  try {
    if (!LEARN_ADMIN.classes.length) {
      const r = await fetch("/learn.json", { cache: "no-cache" });
      const d = r.ok ? await r.json() : null;
      LEARN_ADMIN.classes = (d && Array.isArray(d.paid) ? d.paid : []).map(c => ({ id: String(c.id), title: String(c.title || c.id) }));
    }
  } catch { /* the class list stays empty; the requests below still show */ }
  const [g, q] = await Promise.all([
    sb.from("learn_grants").select("user_id,course_id"),
    sb.from("learn_access_requests").select("id,user_id,course_id,note,status,created_at").eq("status", "pending").order("created_at"),
  ]);
  const err = g.error || q.error;
  LEARN_ADMIN.missing = !!err && (["PGRST205", "42P01"].includes(err.code) || /schema cache|does not exist/i.test(err.message || ""));
  LEARN_ADMIN.error = err && !LEARN_ADMIN.missing ? err.message : null;
  LEARN_ADMIN.grants = new Map();
  (g.data || []).forEach(x => {
    const k = String(x.user_id);
    if (!LEARN_ADMIN.grants.has(k)) LEARN_ADMIN.grants.set(k, new Set());
    LEARN_ADMIN.grants.get(k).add(String(x.course_id));
  });
  LEARN_ADMIN.requests = err ? [] : (q.data || []);
}
function learnClassTitle(id) {
  if (id === "ALL") return "All courses";
  const c = LEARN_ADMIN.classes.find(x => x.id === id);
  return c ? c.title : id;
}
// One closed <details> per account row: a checkbox per locked class, plus All courses.
function learnClassesHtml(id) {
  if (!id || LEARN_ADMIN.missing || !LEARN_ADMIN.classes.length) return "";
  const has = LEARN_ADMIN.grants.get(String(id)) || new Set();
  const all = has.has("ALL");
  const n = all ? LEARN_ADMIN.classes.length : LEARN_ADMIN.classes.filter(c => has.has(c.id)).length;
  const box = (cid, label, checked, disabled) => `<label class="acct-learn-opt"><input type="checkbox" class="acct-learn-cb" data-id="${esc(id)}" data-course="${esc(cid)}"${checked ? " checked" : ""}${disabled ? " disabled" : ""}> ${esc(label)}</label>`;
  return `<details class="acct-learn" data-user="${esc(id)}"><summary class="mini-btn">Classes (${n} of ${LEARN_ADMIN.classes.length} open)</summary>
    <div class="acct-learn-list">${box("ALL", "All courses", all, false)}${LEARN_ADMIN.classes.map(c => box(c.id, c.title, all || has.has(c.id), all)).join("")}</div></details>`;
}
async function toggleLearnGrant(cb) {
  const status = document.getElementById("adminAccountActionStatus");
  const { id, course } = cb.dataset;
  const on = cb.checked;
  cb.disabled = true;
  const { error } = on ? await sb.rpc("admin_learn_grant", { p_user: id, p_course: course, p_note: null })
    : await sb.rpc("admin_learn_revoke", { p_user: id, p_course: course });
  cb.disabled = false;
  if (error) {
    cb.checked = !on;
    if (status) status.textContent = rpcMissing(error) ? LEARN_ACCESS_MISSING : "Could not change the class: " + error.message;
    return;
  }
  if (status) status.textContent = `${learnClassTitle(course)} ${on ? "opened" : "locked again"} for this account.`;
  await refreshLearnAdmin();
  renderLearnRequests();
  if (LAST_CUSTOMERS) {
    const list = document.getElementById("adminCustomersList");
    const open = list && list.querySelector(`details.acct-learn[data-user="${CSS.escape(id)}"]`);
    const wasOpen = !!(open && open.open);
    if (list) list.innerHTML = customersTable(LAST_CUSTOMERS.rows, LAST_CUSTOMERS.billing);
    const again = list && list.querySelector(`details.acct-learn[data-user="${CSS.escape(id)}"]`);
    if (again && wasOpen) again.open = true;
  }
}
function renderLearnRequests() {
  const status = document.getElementById("adminLearnRequestsStatus");
  const list = document.getElementById("adminLearnRequestsList");
  if (!status || !list) return;
  if (LEARN_ADMIN.missing) { status.textContent = LEARN_ACCESS_MISSING; list.innerHTML = ""; return; }
  if (LEARN_ADMIN.error) { status.textContent = "Could not load course requests: " + LEARN_ADMIN.error; list.innerHTML = ""; return; }
  const reqs = LEARN_ADMIN.requests;
  status.textContent = reqs.length ? `${reqs.length} request${reqs.length === 1 ? "" : "s"} waiting.` : "No course requests waiting.";
  const who = uid => { const p = (PEOPLE.profiles || []).find(x => x.id === uid); return p ? accountName(p) : "An account"; };
  list.innerHTML = reqs.length ? `<ul class="attn-list learn-req-list">${reqs.map(r => `<li class="learn-req" data-request="${esc(r.id)}">
      <p class="attn-where">${esc(who(r.user_id))} · <b>${esc(learnClassTitle(r.course_id))}</b></p>
      <p class="attn-problem">Asked ${esc(dateOnly(r.created_at))}${r.note ? " · " + esc(r.note) : ""}</p>
      <p class="attn-fix"><button class="mini-btn learn-req-btn" type="button" data-decide="approve" data-id="${esc(r.id)}">Approve</button>
        <button class="mini-btn learn-req-btn" type="button" data-decide="decline" data-id="${esc(r.id)}">Decline</button>
        <span class="attn-fix-status" role="status" aria-live="polite"></span></p></li>`).join("")}</ul>` : "";
}
var LEARN_REQUESTS_WIRED = false;
function initLearnRequests() {
  const list = document.getElementById("adminLearnRequestsList");
  if (!list || LEARN_REQUESTS_WIRED) return;
  LEARN_REQUESTS_WIRED = true;
  list.addEventListener("click", async (e) => {
    const btn = e.target.closest(".learn-req-btn");
    if (!btn) return;
    const out = btn.parentElement.querySelector(".attn-fix-status");
    btn.parentElement.querySelectorAll("button").forEach(b => { b.disabled = true; });
    const approve = btn.dataset.decide === "approve";
    const { error } = await sb.rpc("admin_learn_decide", { p_request: Number(btn.dataset.id), p_approve: approve });
    if (error) {
      btn.parentElement.querySelectorAll("button").forEach(b => { b.disabled = false; });
      out.textContent = rpcMissing(error) ? LEARN_ACCESS_MISSING : "Could not decide: " + error.message;
      return;
    }
    out.textContent = approve ? "Approved." : "Declined.";
    await refreshLearnAdmin();
    renderLearnRequests();
    if (LAST_CUSTOMERS) {
      const cl = document.getElementById("adminCustomersList");
      if (cl && CUSTOMERS_SHOWN) cl.innerHTML = customersTable(LAST_CUSTOMERS.rows, LAST_CUSTOMERS.billing);
    }
  });
}
// Class content and videos (2026-12-16, migration 068). The administrator picks
// files on this computer; the signed-in session sends them to the private bucket
// and to admin_learn_import / admin_learn_video_set. No service key is used and
// nothing is opened: access stays learn_grants.
var LEARN_FILES_MISSING = "This needs migration 068 (scripts/migrations/068_learn_videos_quizzes_certificates.sql) applied on the server.";
var LEARN_FILES_WIRED = false, LEARN_UPLOADING = false;
// "web/money/money-budget.es.mp4" -> its class, lesson, language and kind; null for any other file.
function learnVideoFile(path) {
  const m = /(?:^|\/)([a-z0-9-]+)\/([a-z0-9-]+?)(?:(\.es)?\.mp4|\.(en|es)\.vtt)$/.exec(String(path || ""));
  if (!m) return null;
  const vtt = !!m[4];
  return { course: m[1], lesson: m[2], lang: m[4] || (m[3] ? "es" : "en"), kind: vtt ? "captions" : "video", name: path.slice(path.lastIndexOf("/") + 1) };
}
function learnFilesSay(text, problems) {
  const st = document.getElementById("adminLearnFilesStatus"), ul = document.getElementById("adminLearnFilesProblems");
  if (st) st.textContent = text;
  if (ul && problems) { ul.hidden = !problems.length; ul.innerHTML = problems.map(p => `<li>${esc(p)}</li>`).join(""); }
}
async function importLearnContent(file) {
  let data = null;
  try { data = JSON.parse(await file.text()); } catch { data = null; }
  if (!data || !Array.isArray(data.lessons) || !Array.isArray(data.quizzes)) { learnFilesSay("That is not the class content file.", []); return; }
  learnFilesSay(`Loading ${data.lessons.length} lessons and ${data.quizzes.length} quizzes`, []);
  const { data: n, error } = await sb.rpc("admin_learn_import", { p: data });
  if (error) { learnFilesSay(rpcMissing(error) ? LEARN_FILES_MISSING : "Could not load the content: " + error.message, []); return; }
  learnFilesSay(`Loaded ${n.lessons} lessons, ${n.quizzes} quizzes and ${n.questions} questions. The classes are still locked.`, []);
}
async function uploadLearnVideos(files) {
  if (LEARN_UPLOADING) return;
  const items = files.map(f => Object.assign({ file: f }, learnVideoFile(f.webkitRelativePath || f.name))).filter(x => x.course);
  if (!items.length) { learnFilesSay("No class videos were found in that folder. Pick the folder that holds one folder per class.", []); return; }
  LEARN_UPLOADING = true;
  const box = sb.storage.from("learn-videos"), problems = [], there = {};
  let sent = 0, skipped = 0, next = 0, done = 0;
  try {
    for (const c of [...new Set(items.map(x => x.course))]) {
      const { data, error } = await box.list(c, { limit: 1000 });
      if (error) { learnFilesSay(/not found/i.test(error.message || "") ? LEARN_FILES_MISSING : "Could not read the video folder on the server: " + error.message, []); return; }
      there[c] = new Map((data || []).map(o => [o.name, o.metadata && o.metadata.size]));
    }
    const worker = async () => {
      while (next < items.length) {
        const x = items[next++];
        if (there[x.course].get(x.name) === x.file.size) { skipped++; done++; continue; }
        let error = null;
        // supabase-js sends a file with its own type; a .vtt has none on many computers and the bucket would refuse it.
        const type = x.kind === "video" ? "video/mp4" : "text/vtt", body = new Blob([x.file], { type });
        for (let i = 0; i < 3; i++) {
          ({ error } = await box.upload(x.course + "/" + x.name, body, { upsert: true, contentType: type }));
          if (!error) break;
        }
        if (error) problems.push(`${x.course}/${x.name}: ${error.message}`); else { sent++; there[x.course].set(x.name, x.file.size); }
        done++;
        learnFilesSay(`Uploading: ${done} of ${items.length} files. Keep this page open.`);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    let joined = 0;
    for (const x of items.filter(i => i.kind === "video" && there[i.course].has(i.name))) {
      const captions = `${x.lesson}.${x.lang}.vtt`;
      const { error } = await sb.rpc("admin_learn_video_set", { p_lesson: x.lesson, p_lang: x.lang, p_video: x.course + "/" + x.name,
        p_captions: there[x.course].has(captions) ? x.course + "/" + captions : null });
      if (error && rpcMissing(error)) { learnFilesSay(LEARN_FILES_MISSING, []); return; }
      if (error) problems.push(`${x.course}/${x.name}: ${error.message}`); else joined++;
    }
    learnFilesSay(`${sent} files uploaded, ${skipped} already there, ${joined} videos connected to their lessons${problems.length ? `, ${problems.length} problems` : ""}. The classes are still locked.`, problems);
  } finally { LEARN_UPLOADING = false; }
}
function initLearnFiles() {
  const pick = document.getElementById("adminLearnFilesPick");
  if (!pick || LEARN_FILES_WIRED) return;
  LEARN_FILES_WIRED = true;
  pick.innerHTML = `<label class="mini-btn admin-file-btn">1. Load lessons and quizzes<input type="file" id="adminLearnImportFile" accept="application/json,.json"></label>
    <label class="mini-btn admin-file-btn">2. Upload the video folder<input type="file" id="adminLearnVideoFolder" webkitdirectory multiple></label>`;
  const a = document.getElementById("adminLearnImportFile"), b = document.getElementById("adminLearnVideoFolder");
  a.addEventListener("change", async () => { const f = a.files[0]; if (f) await importLearnContent(f); a.value = ""; });
  b.addEventListener("change", async () => { const f = [...b.files]; if (f.length) await uploadLearnVideos(f); b.value = ""; });
}
// ---- end Learn classes

// ---- Accounts and their activity (2026-12-01) --------------------------------
// One read of every profile and of the last 30 days of in-app events, shared by
// the Overview, the account activity lines and the people fixes in Needs
// attention. Admins read every row under RLS ("profiles: admin full access",
// "product_events: admin read"). Counts only; no search text exists.
var PEOPLE = { profiles: null, events: null, eventsError: null };
async function refreshPeopleState() {
  const readProfiles = async () => {
    let { data, error } = await sb.from("profiles").select("id,email,is_admin,is_tester,approved,requested_at,trial_ends_at,access_revoked_at,first_name,last_name");
    TESTER_COLUMN = !error;
    if (error && (error.code === "42703" || /column/i.test(String(error.message || "")))) {
      ({ data, error } = await sb.from("profiles").select("id,email,is_admin,approved,requested_at,trial_ends_at,access_revoked_at,first_name,last_name"));
    }
    if (error && (error.code === "42703" || /column/i.test(String(error.message || "")))) {
      ({ data, error } = await sb.from("profiles").select("id,email,is_admin,approved,requested_at"));
    }
    return error ? [] : (data || []);
  };
  const readEvents = async () => {
    if (PEOPLE.events !== null || PEOPLE.eventsError) return;
    try { PEOPLE.events = await usageEvents(30); }
    catch (e) { PEOPLE.events = []; PEOPLE.eventsError = e && (e.code === "PGRST205" || /schema cache/i.test(e.message || "")) ? "not enabled" : (e && e.message ? e.message : String(e)); }
  };
  const [profiles] = await Promise.all([readProfiles(), readEvents(), refreshLearnAdmin()]);
  PEOPLE.profiles = profiles;
  profiles.forEach(p => noteTesterMark(p.id, p.is_tester));
  renderLearnRequests();
  renderAttentionPeople();
  if (CUSTOMERS_SHOWN && LAST_CUSTOMERS) {
    const list = document.getElementById("adminCustomersList");
    if (list) list.innerHTML = customersTable(LAST_CUSTOMERS.rows, LAST_CUSTOMERS.billing);
  }
}
function activityOf(id) {
  const ev = (PEOPLE.events || []).filter(e => e.user_id === id);
  let last = null, sessions = 0, searches = 0;
  ev.forEach(e => {
    if (!last || e.created_at > last) last = e.created_at;
    if (e.event === "session_start") sessions++;
    else if (e.event === "search_performed") searches++;
  });
  return { last, sessions, searches };
}
function activityLine(id) {
  if (!id || PEOPLE.events === null) return "";
  if (PEOPLE.eventsError) return "Activity not recorded on this deployment";
  const a = activityOf(id);
  if (!a.last) return "No activity in the last 30 days";
  return `Last seen ${agoText(a.last)} · ${a.sessions} visit${a.sessions === 1 ? "" : "s"} and ${a.searches} search${a.searches === 1 ? "" : "es"} in 30 days`;
}
// A name for an account without its e-mail (this page shows no address unless asked).
function accountName(p) {
  const n = [p.first_name, p.last_name].filter(x => x && String(x).trim()).join(" ").trim();
  return n || "An account";
}

// People waiting on you: sign-ups not yet approved, and trials that ended.
var PEOPLE_ATTENTION = [];
function renderAttentionPeople() {
  const box = document.getElementById("adminAttentionPeople");
  if (!box) return;
  const now = Date.now();
  PEOPLE_ATTENTION = (PEOPLE.profiles || []).filter(p => !p.is_admin && !p.access_revoked_at).map(p => {
    const trialEnd = p.trial_ends_at ? Date.parse(p.trial_ends_at) : NaN;
    const pending = !p.approved;
    const ended = !p.approved && !isNaN(trialEnd) && trialEnd < now;
    return pending || ended ? { p, pending, ended, trialEnd } : null;
  }).filter(Boolean);
  updateAttentionTabCount();
  if (!PEOPLE_ATTENTION.length) { box.innerHTML = ""; return; }
  box.innerHTML = `<p class="attn-state-head">Accounts (${PEOPLE_ATTENTION.length})</p><ul class="attn-list">${PEOPLE_ATTENTION.map(({ p, pending, ended, trialEnd }) => {
    const what = [pending ? "Waiting for approval" : "", ended ? "trial ended " + dateOnly(new Date(trialEnd).toISOString()) : ""].filter(Boolean).join(" · ");
    return `<li class="attn-person" data-user="${esc(p.id)}"><p class="attn-where">${esc(accountName(p))}${isTester(p.id) ? ` <span class="ua-chip acct-tester-chip">tester</span>` : ""}</p>
      <p class="attn-problem">${esc(what)} <span class="attn-need">· signed up ${esc(requestedOn(p.requested_at))} · ${esc(activityLine(p.id) || "activity loading")}</span></p>
      <p class="attn-fix">${pending ? `<button class="mini-btn attn-person-btn" type="button" data-fix="approve" data-id="${esc(p.id)}">Approve</button> ` : ""}<button class="mini-btn attn-person-btn" type="button" data-fix="extend" data-id="${esc(p.id)}">Extend 30 days</button>
      <span class="attn-fix-status" role="status" aria-live="polite"></span></p></li>`;
  }).join("")}</ul>`;
}
async function personFix(btn) {
  const out = btn.parentElement.querySelector(".attn-fix-status");
  btn.disabled = true;
  if (btn.dataset.fix === "approve") {
    const { error } = await approveAccount(btn.dataset.id);
    if (error) { btn.disabled = false; out.textContent = "Could not approve: " + error.message; return; }
    sendApprovalNotifications();
    out.textContent = "Approved.";
  } else {
    const { error } = await sb.rpc("admin_account_action", { p_user: btn.dataset.id, p_action: "extend_trial", p_days: 30 });
    if (error) { btn.disabled = false; out.textContent = rpcMissing(error) ? ACCOUNT_ACTIONS_MISSING : "Could not extend the trial: " + error.message; return; }
    out.textContent = "Trial extended by 30 days.";
  }
  await refreshPending();
  await refreshCustomers();
  await refreshPeopleState();
  renderOverview();
}

// ---- Companies that asked to be listed (2026-12-08, migration 055) ------------
// Only an approved one is shown in the app. Remove deletes the row for good.
var COMPANIES = [];
var COMPANY_SERVICES = { title: "Title company", survey: "Land surveyor", attorney: "Attorney", insurance: "Insurance", property_check: "Property check or photos", cleanup_repairs: "Clean-up or repairs", other: "Other" };
async function refreshCompanies(note) {
  const box = document.getElementById("adminCompanies");
  if (!box) return;
  if (!box.dataset.wired) { box.dataset.wired = "1"; box.addEventListener("click", e => { const b = e.target.closest("[data-company-action]"); if (b) companyAction(b); }); }
  const { data, error } = await sb.rpc("admin_company_listings");
  if (error) {
    COMPANIES = [];
    box.innerHTML = rpcMissing(error) ? "" : `<p class="admin-note">Could not load the company requests: ${esc(error.message)}</p>`;
    updateAttentionTabCount();
    return;
  }
  COMPANIES = data || [];
  updateAttentionTabCount();
  const of = s => COMPANIES.filter(c => c.status === s);
  const btn = (c, a, label) => `<button class="mini-btn" type="button" data-company-action="${a}" data-id="${esc(c.id)}">${label}</button>`;
  const row = c => {
    const site = /^https:\/\//.test(c.website || "") ? `<a href="${esc(c.website)}" target="_blank" rel="noopener noreferrer nofollow">${esc(c.website)}</a>` : "";
    const area = c.whole_state ? `all of ${c.state}` : `${c.state}: ${(c.counties || []).join(", ")}`;
    return `<li class="attn-person" data-company="${esc(c.id)}"><p class="attn-where">${esc(c.company_name)}${c.sponsored ? ` <span class="ua-chip">Sponsored</span>` : ""}</p>
      <p class="attn-problem">${esc(COMPANY_SERVICES[c.service] || c.service)} <span class="attn-need">· ${esc(area)} · sent ${esc(dateOnly(c.created_at))}</span></p>
      ${c.description ? `<p class="attn-problem">${esc(c.description)}</p>` : ""}
      <p class="attn-problem"><span class="attn-need">${[esc(c.phone || ""), site, esc(c.contact_email)].filter(Boolean).join(" · ")}</span></p>
      <p class="attn-problem">${c.licence_number ? `Licence ${esc(c.licence_number)}${c.licence_office ? `, ${esc(c.licence_office)}` : ""}` : "<b>No licence number given</b>"}</p>
      <p class="attn-fix">${c.status === "approved" ? "" : btn(c, "approve", "Approve")} ${c.status === "declined" ? "" : btn(c, "decline", c.status === "approved" ? "Take down" : "Decline")} ${btn(c, "remove", "Remove")}
      <span class="attn-fix-status" role="status" aria-live="polite"></span></p></li>`;
  };
  const fold = (label, list) => list.length ? `<details class="attn-more"><summary>${label} (${list.length})</summary><ul class="attn-list">${list.map(row).join("")}</ul></details>` : "";
  const waiting = of("pending");
  box.innerHTML = COMPANIES.length || note ? `<p class="attn-state-head">Companies waiting for review (${waiting.length})</p>
    <p class="admin-note" id="adminCompaniesNote" role="status">${esc(note || "Check the licence on the state's own site before you approve.")}</p>
    ${waiting.length ? `<ul class="attn-list">${waiting.map(row).join("")}</ul>` : ""}${fold("Shown in the app", of("approved"))}${fold("Not shown", of("declined"))}` : "";
}
async function companyAction(btn) {
  const { companyAction: action, id } = btn.dataset, c = COMPANIES.find(x => x.id === id);
  if (!c) return;
  if (action === "remove" && !window.confirm(`Remove ${c.company_name}? This deletes the request and its contact details. It cannot be undone.`)) return;
  btn.disabled = true;
  const { error } = await sb.rpc("admin_company_listing_action", { p_id: id, p_action: action });
  if (error) { btn.disabled = false; btn.parentElement.querySelector(".attn-fix-status").textContent = "Could not save: " + error.message; return; }
  await refreshCompanies({ approve: `${c.company_name} is now shown in the app.`, decline: `${c.company_name} is not shown in the app.`, remove: `${c.company_name} was removed.` }[action]);
}

// ---- Overview (2026-12-01) ---------------------------------------------------
// Owner: "I can't really see what's going on." One screen: accounts (real vs
// testers / admins), sign-ups, who is using it, listings live, guide alert
// requests, and what needs fixing - with a link to the tab that fixes it.
// Accounts marked as testers on this device and administrators are left out.
var CLOUDFLARE_ANALYTICS_URL = "https://dash.cloudflare.com/034a933895684350f21db794718af09c/web-analytics/sites";
var SEARCH_CONSOLE_URL = "https://search.google.com/search-console?resource_id=https%3A%2F%2Ftaxacq.com%2F";
var OVERVIEW = { listings: {}, alerts: undefined };   // a missing key / undefined = still being counted; null = could not be read
async function refreshOverview() {
  const status = document.getElementById("adminOverviewStatus");
  if (!status) return;
  status.textContent = "Loading the overview";
  if (PEOPLE.profiles === null) await refreshPeopleState();
  renderOverview();      // accounts and activity now; the listing counts fill in as they arrive
  const countLedger = async (key, ledger) => {
    let n = null;
    try {
      const { data, error, count } = await sb.from("properties").select("id", { count: "exact", head: true })
        .eq("ledger_type", ledger).in("status", ["active", "available"]);
      if (!error) n = typeof count === "number" ? count : (data || []).length;
    } catch { n = null; }
    OVERVIEW.listings = { ...OVERVIEW.listings, [key]: n };
    renderOverview();
  };
  const alerts = async () => {
    try {
      const { data, error } = await sb.from("guide_notify_requests").select("created_at,confirmed_at,notified_at,unsubscribed_at");
      OVERVIEW.alerts = error ? null : (data || []);
    } catch { OVERVIEW.alerts = null; }
    renderOverview();
  };
  // Not awaited: a slow count never holds up the rest of the page.
  countLedger("auctions", "auctions"); countLedger("buy", "buy"); countLedger("lien", "lien"); alerts();
}
function renderOverview() {
  const status = document.getElementById("adminOverviewStatus");
  const tiles = document.getElementById("adminOverviewTiles");
  if (!status || !tiles || PEOPLE.profiles === null) return;
  const now = Date.now(), day = 86400000;
  const profiles = PEOPLE.profiles;
  const admins = profiles.filter(p => p.is_admin);
  const testers = profiles.filter(p => !p.is_admin && isTester(p.id));
  const real = profiles.filter(p => !p.is_admin && !isTester(p.id));
  const realIds = new Set(real.map(p => p.id));
  const since = (iso, days) => iso && now - Date.parse(iso) <= days * day;
  const signups7 = real.filter(p => since(p.requested_at, 7)).length;
  const signups30 = real.filter(p => since(p.requested_at, 30)).length;
  const ev7 = (PEOPLE.events || []).filter(e => realIds.has(e.user_id) && since(e.created_at, 7));
  const n = name => ev7.filter(e => e.event === name).length;
  const active7 = new Set(ev7.map(e => e.user_id)).size;
  const attn = ATTENTION_MODEL ? ATTENTION_MODEL.total : null;
  const people = PEOPLE_ATTENTION.length;
  const tile = (value, label, sub, tab) => `<div class="ua-tile ov-tile"${tab ? ` data-goto-tab="${tab}" role="button" tabindex="0"` : ""}><b>${esc(value)}</b><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`;
  const evNote = PEOPLE.eventsError ? "activity not recorded" : "";
  tiles.innerHTML = [
    tile(real.length, "Real accounts", `${testers.length} tester${testers.length === 1 ? "" : "s"} and ${admins.length} admin${admins.length === 1 ? "" : "s"} left out`, "people"),
    tile(signups7, "New sign-ups, 7 days", `${signups30} in 30 days`, "people"),
    tile(evNote ? "-" : active7, "People active, 7 days", evNote, "usage"),
    tile(evNote ? "-" : n("session_start"), "Visits, 7 days", evNote || `${n("map_used")} map uses`, "usage"),
    tile(evNote ? "-" : n("search_performed"), "Searches, 7 days", evNote || `${n("county_selected")} county picks`, "usage"),
    tile(evNote ? "-" : n("property_viewed"), "Properties opened, 7 days", evNote || `${n("property_saved")} saved · ${n("link_opened")} outside links`, "usage"),
    tile(attn === null ? "…" : attn, "Sources needing attention", attn === null ? "checking every source" : (attn ? "open the list to refresh them" : "all reading normally"), "attention"),
    tile(people, "Accounts waiting on you", people ? "approve or extend" : "none", "attention"),
  ].join("");
  // Listings live per ledger, and the guide "notify me" requests.
  const L = OVERVIEW.listings || {};
  const fmt = v => v === undefined ? "counting…" : v === null ? "not available" : Number(v).toLocaleString("en-US");
  const alerts = OVERVIEW.alerts;
  const alertsText = alerts === undefined ? "Loading" : alerts === null ? "The guide alert table is not available on this deployment."
    : `${alerts.length} request${alerts.length === 1 ? "" : "s"} · ${alerts.filter(a => a.confirmed_at).length} confirmed · ${alerts.filter(a => a.notified_at).length} alerted · ${alerts.filter(a => a.unsubscribed_at).length} unsubscribed`;
  document.getElementById("adminOverviewListings").innerHTML = `<h3 class="ua-h">Listings live</h3>
    <ul class="ua-list"><li><span>Auctions</span><b>${fmt(L.auctions)}</b></li><li><span>Available</span><b>${fmt(L.buy)}</b></li><li><span>Liens &amp; certificates</span><b>${fmt(L.lien)}</b></li></ul>
    <h3 class="ua-h">County guide "notify me" alerts</h3><p class="admin-note ov-alerts">${esc(alertsText)}</p>`;
  document.getElementById("adminOverviewTraffic").innerHTML = `<h3 class="ua-h">Visitors who have not signed in</h3>
    <p class="admin-note">The counts above are signed-in accounts only. Anonymous visits to the site and the county guides are counted by Cloudflare Web Analytics; Google searches that found the guides are in Google Search Console.</p>
    <p class="admin-actions"><a class="admin-btn admin-btn-quiet" href="${CLOUDFLARE_ANALYTICS_URL}" target="_blank" rel="noopener noreferrer">Cloudflare Web Analytics</a>
    <a class="admin-btn admin-btn-quiet" href="${SEARCH_CONSOLE_URL}" target="_blank" rel="noopener noreferrer">Google Search Console</a></p>`;
  status.textContent = `${real.length} real account${real.length === 1 ? "" : "s"}; ${active7} active in the last 7 days.`
    + (testers.length ? ` Mark or unmark testers in People (kept on this device).` : ` Mark friends-and-family accounts as testers in People to leave them out.`);
}

// ---- Business (2026-12-14, master plan section 6) ----------------------------
// "Run the business from one screen": every workflow's last run, coverage per
// state, the unconfirmed-row flags and the server changes still waiting, the
// county list-request tracker and the company directory / guide alert counts.
// Nothing here is public: the tab sits behind the same server admin check, and
// the request tracker is readable by administrators only (migration 066 RLS).
var GH_API = "https://api.github.com/repos/rodzmodzllc-max/taxdeed-scraper";
var GH_ACTIONS = "https://github.com/rodzmodzllc-max/taxdeed-scraper/actions";
var JOBS_CACHE_MS = 5 * 60000;            // GitHub allows 60 unauthenticated requests an hour per address
var JOBS_FAILED_DETAIL_MAX = 8;           // at most this many extra reads for "why it failed"
var COVERAGE_LEDGERS = [["buy", "Available"], ["auctions", "Auctions"], ["lien", "Liens & certificates"]];
var COVERAGE_SOURCE_OF = { buy: "laft", auctions: "auction", lien: "certificate" };
var OUTREACH_REMINDER_DAYS = 10;          // the request log's rule: one reminder, 10+ days after sending
var BUSINESS_066_MISSING = "needs migration 066 (scripts/migrations/066_admin_business_screen.sql) applied on the server";
// Server changes written but not live, as recorded in CLAUDE.md and checked
// against production on 2026-12-14 (migration list and deployed functions).
// Static on purpose: re-check Supabase before acting on a line.
var UNAPPLIED_CHANGES = [
  { what: "Migration 027 - commercial billing and entitlements", needs: "Stripe set up first; then apply 027 and deploy billing-checkout, billing-portal and stripe-webhook (the webhook without sign-in checks). Billing stays off in config.js until then." },
  { what: "Migration 031 - customer publication gate", needs: "Apply 031, then run the publication writer for every state at once (harvest workflow, job = publication): between the two steps customers see nothing." },
  { what: "Migration 032 - publication gate on the side tables", needs: "Needs 031 applied and the writer run first; re-apply after 024." },
  { what: "Migration 033 - billing (held by the billing pull request, not on main)", needs: "Merge the billing pull request first; it belongs with 027." },
  { what: "Migration 066 - this Business tab's request tracker and coverage counts", needs: "Apply 066; then import the request log with scripts/import_outreach_log.py." },
  { what: "Migration 068 - class videos, quizzes and certificates", needs: "Apply 068; then load the lesson file and the video folder under People > Class content and videos. The classes stay locked." },
  { what: "Function admin-run-job (not deployed)", needs: "Deploy it and set the GITHUB_DISPATCH_TOKEN secret (fine-grained, Actions read/write on this repository) so Run works from the Sources tab." },
  { what: "Functions billing-checkout, billing-portal, stripe-webhook (not deployed)", needs: "Deploy with migration 027 when billing goes live." },
  { what: "Functions notify-signup and send-digest (not deployed)", needs: "Not used by the current app; deploy only if the sign-up alert or the digest e-mail is turned on." },
];

function bizRelative(iso) { return iso ? agoText(iso) : "never"; }
function bizDate(iso) { return iso ? dateOnly(iso) : ""; }

// ---- Jobs strip ---------------------------------------------------------------
async function ghJson(path) {
  const r = await fetch(GH_API + path, { headers: { Accept: "application/vnd.github+json" }, credentials: "omit" });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? "GitHub's hourly limit for unsigned reads was reached; try again later" : "GitHub answered " + r.status);
  return r.json();
}
var JOBS_CACHE = null;                    // kept in memory only: a reload reads GitHub again
function jobsFromCache() {
  return JOBS_CACHE && Date.now() - JOBS_CACHE.at < JOBS_CACHE_MS ? JOBS_CACHE : null;
}
async function readJobs(force) {
  if (!force) { const c = jobsFromCache(); if (c) return c; }
  const [wf, runs] = await Promise.all([ghJson("/actions/workflows?per_page=100"), ghJson("/actions/runs?per_page=100")]);
  const allRuns = (runs && runs.workflow_runs) || [];
  const latest = new Map();
  const scheduled = new Set();
  allRuns.forEach(r => {
    if (!latest.has(r.workflow_id)) latest.set(r.workflow_id, r);
    if (r.event === "schedule") scheduled.add(r.workflow_id);
  });
  const items = ((wf && wf.workflows) || []).filter(w => w.state === "active").map(w => {
    const r = latest.get(w.id) || null;
    return {
      name: w.name, path: w.path, url: r ? r.html_url : (w.html_url || GH_ACTIONS), scheduled: scheduled.has(w.id),
      run: r && { status: r.status, conclusion: r.conclusion, at: r.run_started_at || r.created_at, event: r.event, jobs_url: r.jobs_url },
      why: null,
    };
  });
  const failed = items.filter(i => i.run && i.run.status === "completed" && i.run.conclusion === "failure").slice(0, JOBS_FAILED_DETAIL_MAX);
  await Promise.all(failed.map(async i => {
    try {
      const u = new URL(i.run.jobs_url);
      const j = await ghJson(u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "") + "?per_page=100");
      i.why = ((j && j.jobs) || []).filter(x => x.conclusion === "failure").map(x => {
        const step = (x.steps || []).find(s => s.conclusion === "failure");
        return x.name + (step ? ": " + step.name : "");
      }).join("; ") || null;
    } catch { i.why = null; }
  }));
  const out = { at: Date.now(), items: items.map(i => ({ ...i, run: i.run && { ...i.run, jobs_url: undefined } })) };
  JOBS_CACHE = out;
  return out;
}
function jobState(i) {
  if (!i.run) return "none";
  if (i.run.status !== "completed") return "running";
  if (i.run.conclusion === "success") return "green";
  if (i.run.conclusion === "failure" || i.run.conclusion === "timed_out" || i.run.conclusion === "startup_failure") return "red";
  return "other";
}
var JOB_STATE_TEXT = { green: "Passed", red: "Failed", running: "Running", other: "Ended", none: "No recent run" };
var JOB_STATE_ORDER = { red: 0, running: 1, other: 2, none: 3, green: 4 };
function renderJobs(data) {
  const list = document.getElementById("adminJobsList");
  const status = document.getElementById("adminJobsStatus");
  const items = data.items.slice().sort((a, b) => JOB_STATE_ORDER[jobState(a)] - JOB_STATE_ORDER[jobState(b)] || Number(b.scheduled) - Number(a.scheduled) || a.name.localeCompare(b.name));
  const red = items.filter(i => jobState(i) === "red").length;
  status.textContent = `${items.length} workflow${items.length === 1 ? "" : "s"}; ${red ? red + " failed on the last run" : "none failed on the last run"}. Read ${agoText(new Date(data.at).toISOString())}.`;
  list.innerHTML = `<ul class="biz-job-list">${items.map(i => {
    const st = jobState(i);
    const when = i.run ? `${esc(bizRelative(i.run.at))}${i.run.event === "schedule" ? " · scheduled" : i.run.event === "workflow_dispatch" ? " · started by hand" : i.run.event ? " · " + esc(i.run.event) : ""}` : "no run among the last 100";
    return `<li class="biz-job" data-state="${st}"${i.scheduled ? ' data-scheduled="1"' : ""}><span class="biz-dot" aria-hidden="true"></span>
      <a href="${esc(/^https:\/\/github\.com\//.test(i.url) ? i.url : GH_ACTIONS)}" target="_blank" rel="noopener noreferrer">${esc(i.name)}</a>
      <span class="biz-job-state">${JOB_STATE_TEXT[st]}</span> <span class="admin-sub">${when}</span>
      ${st === "red" ? `<p class="biz-why">${i.why ? "Failed in " + esc(i.why) : "Open the run to see which job failed."}</p>` : ""}</li>`;
  }).join("")}</ul>`;
}
// Fallback when GitHub's public API cannot be read: the admin-run-job
// function's run list (the harvest workflow only, needs its token).
async function renderJobsFallback(reason) {
  const list = document.getElementById("adminJobsList");
  const status = document.getElementById("adminJobsStatus");
  const r = await runJobCall({ action: "runs" });
  if (r.error || !r.data) {
    status.textContent = `Could not read the workflow runs (${reason}).`;
    list.innerHTML = `<p class="admin-note"><a href="${GH_ACTIONS}" target="_blank" rel="noopener noreferrer">Open the runs on GitHub</a></p>`;
    return;
  }
  status.textContent = `GitHub's public API could not be read (${reason}); showing the harvest workflow only, from the admin-run-job function.`;
  list.innerHTML = `<ul class="biz-job-list">${(r.data.runs || []).map(x => {
    const st = x.status !== "completed" ? "running" : x.conclusion === "success" ? "green" : x.conclusion === "failure" ? "red" : "other";
    return `<li class="biz-job" data-state="${st}"><span class="biz-dot" aria-hidden="true"></span><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title || "Harvest")}</a> <span class="biz-job-state">${JOB_STATE_TEXT[st]}</span> <span class="admin-sub">${esc(agoText(x.created_at))}</span></li>`;
  }).join("")}</ul>`;
}
async function refreshJobs(force) {
  const status = document.getElementById("adminJobsStatus");
  if (!status) return;
  status.textContent = "Loading the jobs";
  try { renderJobs(await readJobs(force)); }
  catch (e) { await renderJobsFallback(e && e.message ? e.message : String(e)); }
}

// ---- Coverage -------------------------------------------------------------------
var COUNTY_UNIVERSE = null;
async function countyUniverse() {
  if (COUNTY_UNIVERSE) return COUNTY_UNIVERSE;
  try {
    const r = await fetch("county-centroids.json", { cache: "no-cache" });
    const j = r.ok ? await r.json() : {};
    COUNTY_UNIVERSE = Object.fromEntries(Object.entries(j).map(([st, c]) => [st, Object.keys(c || {})]));
  } catch { COUNTY_UNIVERSE = {}; }
  return COUNTY_UNIVERSE;
}
async function headCount(build) {
  try {
    const { data, error, count } = await build(sb.from("properties").select("id", { count: "exact", head: true }));
    if (error) return null;
    return typeof count === "number" ? count : (data || []).length;
  } catch { return null; }
}
function unconfirmedFilter(q, ledger) {
  const cutoff = new Date(Date.now() - ATTENTION_UNCONFIRMED_DAYS * 86400000).toISOString();
  q = q.eq("ledger_type", ledger).in("status", ["active", "available"]).or(`last_seen_at.is.null,last_seen_at.lt.${cutoff}`);
  if (ledger === "auctions") q = q.gte("sale_date", new Date().toISOString().slice(0, 10));
  return q;
}
// { source: "server" | "fallback", rows: [{state, ledger_type, active_rows, counties_with_rows, unconfirmed_rows, newest_seen}] }
async function readCoverage(states) {
  const { data, error } = await sb.rpc("admin_coverage");
  if (!error) return { source: "server", rows: data || [] };
  if (!rpcMissing(error)) throw new Error(error.message || error.code);
  const rows = [];
  await Promise.all(states.flatMap(st => COVERAGE_LEDGERS.map(async ([lt]) => {
    const n = await headCount(q => q.eq("state", st).eq("ledger_type", lt).in("status", ["active", "available"]));
    if (n) rows.push({ state: st, ledger_type: lt, active_rows: n, counties_with_rows: null, unconfirmed_rows: null, newest_seen: null });
  })));
  return { source: "fallback", rows };
}
var COVERAGE = null;
async function refreshCoverage() {
  const status = document.getElementById("adminCoverageStatus");
  const list = document.getElementById("adminCoverageList");
  if (!status) return;
  const universe = await countyUniverse();
  const { data: registry } = await registryRead();
  const states = [...new Set([...Object.keys(universe), ...(registry || []).map(r => r.state)])].filter(Boolean).sort();
  const cov = await readCoverage(states);
  COVERAGE = cov;
  const by = new Map();
  states.forEach(st => by.set(st, { st, total: (universe[st] || []).length, registry: new Set(), withRows: null, rows: {}, lastRead: null, readCounties: new Set() }));
  (registry || []).forEach(r => {
    const s = by.get(r.state); if (!s) return;
    s.registry.add(r.county);
    if (r.last_success_at && (!s.lastRead || r.last_success_at > s.lastRead)) s.lastRead = r.last_success_at;
    if (Number(r.last_success_row_count) > 0) s.readCounties.add(r.county);
  });
  cov.rows.forEach(r => {
    const s = by.get(r.state); if (!s) return;
    s.rows[r.ledger_type] = Number(r.active_rows) || 0;
    if (r.counties_with_rows !== null && r.counties_with_rows !== undefined) s.withRows = Math.max(s.withRows || 0, Number(r.counties_with_rows));
    if (r.newest_seen && (!s.lastSeen || r.newest_seen > s.lastSeen)) s.lastSeen = r.newest_seen;
  });
  const rowsHtml = [...by.values()].filter(s => s.total || s.registry.size || Object.keys(s.rows).length).map(s => {
    const withRows = cov.source === "server" ? (s.withRows || 0) : s.readCounties.size;
    const noData = (universe[s.st] || []).filter(c => !s.registry.has(c));
    return `<tr data-state="${esc(s.st)}"><td>${esc(s.st)}</td><td>${s.total || "-"}</td><td>${s.registry.size}</td>
      <td>${withRows}${cov.source === "server" ? "" : "*"}</td>
      ${COVERAGE_LEDGERS.map(([lt]) => `<td>${(s.rows[lt] || 0).toLocaleString("en-US")}</td>`).join("")}
      <td>${esc(s.lastRead ? bizRelative(s.lastRead) : "never")}</td>
      <td>${noData.length ? `<details><summary>${noData.length}</summary>${esc(noData.join(", "))}</details>` : "0"}</td></tr>`;
  }).join("");
  list.innerHTML = `<table class="admin-usage-table biz-coverage-table"><thead><tr><th>State</th><th>Counties on map</th><th>In registry</th><th>With current rows</th>
    ${COVERAGE_LEDGERS.map(([, n]) => `<th>${esc(n)}</th>`).join("")}<th>Last read</th><th>No source</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
  status.textContent = cov.source === "server"
    ? `${states.length} states. Current rows and counties from the server's admin_coverage().`
    : `${states.length} states. * Counties whose last read found rows (the registry): admin_coverage() ${BUSINESS_066_MISSING}.`;
}

// ---- Flags ------------------------------------------------------------------------
async function refreshFlags() {
  const status = document.getElementById("adminFlagsStatus");
  const list = document.getElementById("adminFlagsList");
  if (!status) return;
  document.getElementById("adminUnappliedList").innerHTML = `<ul class="biz-unapplied-list">${UNAPPLIED_CHANGES.map(c =>
    `<li><b>${esc(c.what)}</b><br><span class="admin-sub">${esc(c.needs)}</span></li>`).join("")}</ul>`;
  let per = null;
  if (COVERAGE && COVERAGE.source === "server") {
    per = {};
    COVERAGE.rows.forEach(r => { per[r.ledger_type] = (per[r.ledger_type] || 0) + (Number(r.unconfirmed_rows) || 0); });
  } else {
    per = {};
    await Promise.all(COVERAGE_LEDGERS.map(async ([lt]) => { per[lt] = await headCount(q => unconfirmedFilter(q, lt)); }));
  }
  list.innerHTML = `<ul class="ua-list">${COVERAGE_LEDGERS.map(([lt, n]) =>
    `<li data-ledger="${lt}"><span>${esc(n)}: not confirmed by its source in ${ATTENTION_UNCONFIRMED_DAYS} days</span><b>${per[lt] === null || per[lt] === undefined ? "not available" : Number(per[lt]).toLocaleString("en-US")}</b></li>`).join("")}</ul>`;
  status.textContent = `Rows withheld from customers because their own list has not confirmed them (an auction counts only while its sale is ahead). Nothing is closed. The per-county list is in Needs attention.`;
}

// ---- County list requests (migration 066) -------------------------------------------
var OUTREACH = { rows: null, missing: false };
function outreachToday() { return new Date().toISOString().slice(0, 10); }
function outreachWaiting(r) { return r.status === "sent" && !r.replied_on; }
function outreachDue(r) { return outreachWaiting(r) && r.next_reminder_on && r.next_reminder_on <= outreachToday(); }
async function refreshOutreach() {
  const status = document.getElementById("adminOutreachStatus");
  if (!status) return;
  initOutreachForm();
  const { data, error } = await sb.from("outreach_requests")
    .select("id,state,county,office,contact,status,sent_on,replied_on,reply,next_reminder_on,notes,updated_at").order("state").order("county");
  if (error) {
    OUTREACH = { rows: null, missing: error.code === "PGRST205" || error.code === "42P01" || /schema cache|does not exist/i.test(error.message || "") };
    status.textContent = OUTREACH.missing ? "The request tracker " + BUSINESS_066_MISSING + "." : "Could not load the requests: " + (error.message || error.code);
    document.getElementById("adminOutreachNew").disabled = OUTREACH.missing;
    return;
  }
  OUTREACH = { rows: data || [], missing: false };
  renderOutreach();
}
function renderOutreach() {
  const rows = OUTREACH.rows || [];
  const sent = rows.filter(r => r.status === "sent" || r.status === "replied" || r.sent_on).length;
  const replied = rows.filter(r => r.status === "replied" || r.replied_on).length;
  const waiting = rows.filter(outreachWaiting).length;
  const due = rows.filter(outreachDue).length;
  const drafts = rows.filter(r => r.status === "draft").length;
  const next = rows.filter(r => outreachWaiting(r) && r.next_reminder_on).map(r => r.next_reminder_on).sort()[0];
  const tile = (v, l, s) => `<div class="ua-tile"><b>${esc(v)}</b><span>${esc(l)}</span>${s ? `<small>${esc(s)}</small>` : ""}</div>`;
  document.getElementById("adminOutreachTiles").innerHTML = [tile(sent, "Sent"), tile(replied, "Replied"), tile(waiting, "Waiting", drafts ? drafts + " draft" + (drafts === 1 ? "" : "s") : ""),
    tile(due, "Reminders due", next ? "next " + dateOnly(next) : "none scheduled")].join("");
  const f = document.getElementById("adminOutreachFilter").value;
  const shown = rows.filter(r => f === "all" ? true : f === "due" ? outreachDue(r) : f === "replied" ? (r.status === "replied" || r.replied_on) : (outreachWaiting(r) || r.status === "draft"));
  const st = r => r.status === "sent" ? (outreachDue(r) ? "Reminder due" : "Waiting") : ({ draft: "Draft", replied: "Replied", closed: "Closed", skipped: "Skipped" })[r.status] || r.status;
  document.getElementById("adminOutreachList").innerHTML = shown.length ? `<table class="admin-usage-table biz-outreach-table"><thead><tr><th>County</th><th>Office</th><th>Status</th><th>Sent</th><th>Replied</th><th>Next reminder</th><th>Reply</th><th></th></tr></thead><tbody>${shown.map(r =>
    `<tr data-id="${esc(r.id)}" data-status="${esc(r.status)}"><td>${esc(r.county)}, ${esc(r.state)}</td><td>${esc(r.office || "")}</td><td>${esc(st(r))}</td><td>${esc(bizDate(r.sent_on))}</td><td>${esc(bizDate(r.replied_on))}</td>
     <td>${esc(outreachWaiting(r) ? bizDate(r.next_reminder_on) : "")}</td><td>${esc(r.reply || "")}</td><td><button class="mini-btn" type="button" data-outreach-edit="${esc(r.id)}">Edit</button></td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-note">Nothing to show for this filter.</p>`;
  document.getElementById("adminOutreachStatus").textContent = `${rows.length} request${rows.length === 1 ? "" : "s"} on file.`;
}
var OUTREACH_WIRED = false;
function initOutreachForm() {
  if (OUTREACH_WIRED) return;
  OUTREACH_WIRED = true;
  const form = document.getElementById("adminOutreachForm");
  const open = r => {
    form.reset();
    ["id", "state", "county", "office", "contact", "status", "sent_on", "replied_on", "next_reminder_on", "reply", "notes"].forEach(k => { if (form.elements[k]) form.elements[k].value = (r && r[k]) || (k === "status" ? "draft" : ""); });
    form.hidden = false;
    form.elements.state.focus();
  };
  document.getElementById("adminOutreachNew").addEventListener("click", () => open(null));
  document.getElementById("adminOutreachCancel").addEventListener("click", () => { form.hidden = true; });
  document.getElementById("adminOutreachFilter").addEventListener("change", () => { if (OUTREACH.rows) renderOutreach(); });
  document.getElementById("adminOutreachList").addEventListener("click", e => {
    const b = e.target.closest("[data-outreach-edit]");
    if (b) open((OUTREACH.rows || []).find(r => String(r.id) === b.dataset.outreachEdit));
  });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const v = k => { const x = String(form.elements[k].value || "").trim(); return x || null; };
    const row = { state: (v("state") || "").toUpperCase(), county: v("county"), office: v("office"), contact: v("contact"), status: v("status") || "draft",
      sent_on: v("sent_on"), replied_on: v("replied_on"), next_reminder_on: v("next_reminder_on"), reply: v("reply"), notes: v("notes") };
    if (row.status === "sent" && row.sent_on && !row.next_reminder_on) {
      const d = new Date(row.sent_on + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + OUTREACH_REMINDER_DAYS);
      row.next_reminder_on = d.toISOString().slice(0, 10);
    }
    if (row.replied_on && row.status === "sent") row.status = "replied";
    const id = v("id");
    const status = document.getElementById("adminOutreachStatus");
    const { error } = id ? await sb.from("outreach_requests").update(row).eq("id", Number(id)) : await sb.from("outreach_requests").insert(row);
    if (error) { status.textContent = "Could not save: " + (error.message || error.code); return; }
    form.hidden = true;
    await refreshOutreach();
    status.textContent = `Saved ${row.county}, ${row.state}.`;
  });
}

// ---- Company directory and guide alerts -----------------------------------------
async function refreshGrowth() {
  const status = document.getElementById("adminGrowthStatus");
  const list = document.getElementById("adminGrowthList");
  if (!status) return;
  const [companies, alerts] = await Promise.all([
    sb.rpc("admin_company_listings").then(r => r, e => ({ error: e })),
    sb.from("guide_notify_requests").select("created_at,confirmed_at,notified_at,unsubscribed_at").then(r => r, e => ({ error: e })),
  ]);
  const notSetUp = e => e && (e.code === "PGRST202" || e.code === "PGRST205" || /schema cache|does not exist|Could not find/i.test(e.message || ""));
  const c = companies.data || [];
  const companyText = companies.error ? (notSetUp(companies.error) ? "not set up" : "could not be read")
    : `${c.length} request${c.length === 1 ? "" : "s"} · ${c.filter(x => x.status === "pending").length} waiting · ${c.filter(x => x.status === "approved").length} shown · ${c.filter(x => x.status === "declined").length} not shown`;
  const a = alerts.data || [];
  const alertText = alerts.error ? (notSetUp(alerts.error) ? "not set up" : "could not be read")
    : `${a.length} sign-up${a.length === 1 ? "" : "s"} · ${a.filter(x => x.confirmed_at).length} confirmed · ${a.filter(x => x.notified_at).length} alerted · ${a.filter(x => x.unsubscribed_at).length} unsubscribed`;
  list.innerHTML = `<li id="adminGrowthCompanies"><span>Company directory</span><b>${esc(companyText)}</b></li><li id="adminGrowthAlerts"><span>Guide "notify me" alerts</span><b>${esc(alertText)}</b></li>`;
  status.textContent = "Approve or decline companies in Needs attention.";
}

// ---- Where sign-ups come from (2026-12-24, migration 072) ---------------------------------
// admin_ref_funnel(weeks): one row per week and first-touch ref. Totals per ref first (the
// question the weekly review asks: which channel brings accounts that set an alert), then
// the weeks. '(none)' is an account or a sign-up form opened with no ref.
var FUNNEL_COLS = [["visits", "Visits"], ["signup_opens", "Opened sign-up"], ["accounts", "Accounts"], ["searched", "Searched"], ["alert_set", "Set an alert"]];
async function refreshFunnel() {
  const status = document.getElementById("adminFunnelStatus"), list = document.getElementById("adminFunnelList");
  const sel = document.getElementById("adminFunnelWeeks");
  if (!status || !list) return;
  if (sel && !sel.dataset.wired) { sel.dataset.wired = "1"; sel.addEventListener("change", () => refreshFunnel()); }
  status.textContent = "Counting";
  const weeks = Number(sel && sel.value) || 12;
  const r = await sb.rpc("admin_ref_funnel", { p_weeks: weeks }).then(x => x, e => ({ error: e }));
  if (r.error) {
    const missing = r.error.code === "PGRST202" || /schema cache|does not exist|Could not find/i.test(r.error.message || "");
    status.textContent = missing ? "Not set up yet: migrations 071 and 072 are not applied." : "Could not be read: " + (r.error.message || r.error.code);
    list.innerHTML = "";
    return;
  }
  const rows = (r.data || []).map(x => Object.assign({}, x, ...FUNNEL_COLS.map(([k]) => ({ [k]: Number(x[k]) || 0 }))));
  if (!rows.length) { status.textContent = `Nothing recorded in the last ${weeks} weeks.`; list.innerHTML = ""; return; }
  const byRef = new Map();
  rows.forEach(x => { const t = byRef.get(x.ref) || { ref: x.ref }; FUNNEL_COLS.forEach(([k]) => { t[k] = (t[k] || 0) + x[k]; }); byRef.set(x.ref, t); });
  const totals = [...byRef.values()].sort((a, b) => b.accounts - a.accounts || b.visits - a.visits || String(a.ref).localeCompare(String(b.ref)));
  const head = `<tr><th>Ref</th>${FUNNEL_COLS.map(([, t]) => `<th>${esc(t)}</th>`).join("")}</tr>`;
  const line = x => FUNNEL_COLS.map(([k]) => `<td>${x[k].toLocaleString("en-US")}</td>`).join("");
  const weeksHtml = [...new Set(rows.map(x => x.week))].map(w => `<tbody class="funnel-week"><tr><th colspan="${FUNNEL_COLS.length + 1}">Week of ${esc(String(w))}</th></tr>${rows.filter(x => x.week === w).map(x => `<tr><td>${esc(x.ref)}</td>${line(x)}</tr>`).join("")}</tbody>`).join("");
  list.innerHTML = `<h3 class="admin-label">By ref, last ${weeks} weeks</h3><table class="admin-usage-table admin-funnel-table"><thead>${head}</thead><tbody>${totals.map(x => `<tr><td>${esc(x.ref)}</td>${line(x)}</tr>`).join("")}</tbody></table>`
    + `<h3 class="admin-label">By week</h3><table class="admin-usage-table admin-funnel-table"><thead>${head}</thead>${weeksHtml}</table>`;
  status.textContent = `${totals.length} ref${totals.length === 1 ? "" : "s"} in the last ${weeks} weeks.`;
}

async function refreshBusiness() {
  const jobsBtn = document.getElementById("adminJobsRefresh");
  if (jobsBtn && !jobsBtn.dataset.wired) {
    jobsBtn.dataset.wired = "1";
    jobsBtn.addEventListener("click", async () => { jobsBtn.disabled = true; try { await refreshJobs(true); } finally { jobsBtn.disabled = false; } });
  }
  await Promise.all([
    refreshJobs(false),
    refreshCoverage().catch(e => { document.getElementById("adminCoverageStatus").textContent = "Could not load coverage: " + (e && e.message ? e.message : e); })
      .then(() => refreshFlags()),
    refreshOutreach(),
    refreshGrowth(),
    refreshFunnel(),
  ]);
}

document.getElementById("adminSignOut").addEventListener("click", async () => {
  if (sb) await sb.auth.signOut();
  leave();
});

if (sb) {
  sb.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT") leave();
  });
}

gate().catch(() => leave());
