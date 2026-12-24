// TAXACQ signed-out listings (2026-12-07). Reads the public files that
// scripts/publish_public_listings.py writes and draws them. Every value goes in
// as text; a link or image is used only when it is https.
(function () {
  var SRC = "https://cqnnnvpbocafuvpzfbzu.supabase.co/storage/v1/object/public/public-listings/v1.json";
  var NAMES = { AL: "Alabama", AZ: "Arizona", CO: "Colorado", FL: "Florida", LA: "Louisiana", MI: "Michigan", MN: "Minnesota", MO: "Missouri",
    OK: "Oklahoma", PA: "Pennsylvania", SC: "South Carolina", TN: "Tennessee", TX: "Texas", WI: "Wisconsin", WY: "Wyoming" };
  var box = document.getElementById("listings"), count = document.getElementById("lCount");
  if (!box) return;
  var state = box.dataset.state, view = box.dataset.view, cap = box.dataset.cap;
  if (view) SRC = SRC.replace("v1.json", { sold: "fl-sold-prices-v1.json", calendar: "calendar-v1.json", new: "new-v1.json", half: "half-v1.json" }[view] || "under-v1.json");

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function https(u) { return /^https:\/\//.test(String(u || "")) ? u : null; }
  function day(iso) {
    var d = new Date(String(iso).slice(0, 10) + "T12:00:00Z");
    return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  }
  function money(v) {
    return Number(v).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: v % 1 ? 2 : 0 });
  }
  function num(n) { return Number(n || 0).toLocaleString("en-US"); }
  function place(county, st) { return /City$/.test(county) ? county + ", " + st : county + (st === "LA" ? " Parish, " : " County, ") + st; }
  function totals(s) {
    var parts = [];
    // A dated list is never called available (Louisiana's adjudicated property).
    if ((s.listings || []).some(function (c) { return c.dated_list; })) return num(s.available) + " properties on the adjudicated property list";
    if (s.auctions) parts.push(num(s.auctions) + (s.auctions === 1 ? " property going to auction" : " properties going to auction"));
    if (s.available) parts.push(num(s.available) + (s.available === 1 ? " property on an available list" : " properties on available lists"));
    return parts.join(" and ");
  }

  // The teaser card (owner, 2026-12-24: "very minimal ... make them want to go into it and sign up"): where it is,
  // what is on it, the amount and its share of the county's value, and when. The address, parcel number, map outline
  // and county link are what a free account opens; the public file never carries them.
  var LOCK = "M7 10V7a5 5 0 0 1 10 0v3h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm2 0h6V7a3 3 0 0 0-6 0z";
  function lockIcon() {
    var ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", "14"); svg.setAttribute("height", "14");
    svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false"); svg.setAttribute("class", "l-lock-i");
    path.setAttribute("d", LOCK); svg.append(path);
    return svg;
  }
  function titleCase(s) { return /[a-z]/.test(s) ? s : s.toLowerCase().replace(/(^|[\s/-])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); }); }
  function onIt(c) {
    var parts = [];
    if (c.building) parts.push("Building on record");
    else if (c.kind) parts.push(titleCase(c.kind));
    if (c.acres) parts.push(c.acres + (c.acres === 1 ? " acre" : " acres"));
    return parts.join(" · ");
  }
  function card(c, st) {
    var li = el("li", "l-card");
    li.dataset.ledger = c.ledger;
    if (https(c.photo)) {
      var fig = el("figure", "l-photo"), img = el("img");
      img.loading = "lazy"; img.alt = "Aerial view of the property's location"; img.src = c.photo;
      img.addEventListener("error", function () { fig.remove(); li.classList.add("l-nophoto"); });
      fig.append(img, el("figcaption", "", "Aerial: USDA" + (c.photo_year ? ", " + c.photo_year : "")));
      li.append(fig);
    } else li.classList.add("l-nophoto");
    var b = el("div", "l-body");
    b.append(el("p", "l-kind", c.ledger === "auction" ? "Auction · " + day(c.sale_date)
      : c.dated_list ? "On the adjudicated property list" : "Available now, no auction"));
    b.append(el("h3", "l-place", place(c.county, st)));
    var what = onIt(c);
    if (what) b.append(el("p", "l-facts", what));
    var a = el("p", "l-amount");
    if (c.amount) a.append(el("span", "", c.amount_label), el("strong", "", money(c.amount)));
    else { a.classList.add("l-none"); a.textContent = "No price published"; }
    b.append(a);
    if (c.pct) b.append(el("p", "l-share", c.pct + "% of the county's value"));
    var lock = el("a", "l-locked");
    lock.href = signupHref(appPage(st), st.toLowerCase());
    lock.append(lockIcon(), el("span", "", "Address, parcel, map outline and county link: free with an account"));
    b.append(lock);
    li.append(b);
    return li;
  }
  function grid(list) {
    var ul = el("ul", "l-grid");
    list.forEach(function (c) { ul.append(card(c, c.state)); });
    return ul;
  }
  var SHOW = 4;      // one row on a desktop, so the button stays in view
  // 3 to 6 cards (4), different on purpose: one with a building, the lowest share of the county's value, the lowest amount,
  // then the rest in an order that changes every day. Never more than one property of a state.
  function daily(s) {
    var h = 2166136261, key = new Date().toISOString().slice(0, 10) + s;
    for (var i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  // perState: how many of one state may be shown (the under-half page allows 3; a new state is still preferred).
  function pick(pool, max, perState) {
    var out = [], used = {}, cap = 1;
    function add(c) { if (c && out.length < max && (used[c.state] || 0) < cap && out.indexOf(c) < 0) { out.push(c); used[c.state] = (used[c.state] || 0) + 1; } }
    function best(fits, by) { return pool.filter(function (c) { return fits(c) && (used[c.state] || 0) < cap && out.indexOf(c) < 0; }).sort(by)[0]; }
    function has(fits) { return out.some(fits); }
    // A building on record and a share of the county's value are always shown when the file has them, even as a
    // second card of a state; a new state is preferred.
    [[function (c) { return c.building; }, function (x, y) { return (x.pct || 999) - (y.pct || 999); }],
      [function (c) { return c.pct; }, function (x, y) { return x.pct - y.pct; }]].forEach(function (g) {
      if (has(g[0])) return;
      cap = 1; var c = best(g[0], g[1]);
      if (!c) { cap = 2; c = best(g[0], g[1]); }
      cap = 2; add(c); cap = 1;
    });
    add(best(function (c) { return c.amount; }, function (x, y) { return x.amount - y.amount; }));
    var rest = pool.slice().sort(function (x, y) { return (!!x.extra - !!y.extra) || (!!y.photo - !!x.photo) || (!!y.amount - !!x.amount) || daily(x.state + x.county + x.amount) - daily(y.state + y.county + y.amount); });
    rest.forEach(add);
    for (cap = 2; cap <= (perState || 1); cap++) rest.forEach(add);
    return out;
  }
  // The published file holds one property per state; this also covers an older file.
  function one(list) {
    return (list.filter(function (c) { return c.ledger !== "auction"; }).concat(list)).slice(0, 1);
  }
  // A sale that has passed since the file was written is never shown.
  function open(list) {
    var today = new Date(Date.now() - 12 * 3600e3).toISOString().slice(0, 10);
    return (list || []).filter(function (c) { return c.ledger !== "auction" || c.sale_date >= today; });
  }
  function message(text) { box.replaceChildren(el("p", "g-none", text)); }

  function plural(n, one, many) { return num(n) + " " + (n === 1 ? one : many); }
  function ageDays(iso) { return (Date.now() - Date.parse(iso)) / 864e5; }
  function section(title, note) {
    var sec = el("section", "l-state");
    sec.append(el("h2", "", title), el("p", "g-summary", note));
    return sec;
  }

  function signupHref(page, ref) { return page + "?signup=1&ref=listings" + (ref ? "-" + ref : ""); }
  function appPage(st) { return st === "FL" ? "/" : "/" + st.toLowerCase(); }
  var lead = document.getElementById("lLead");
  function setLead(text) { if (lead && text) lead.textContent = text; }
  function show(list) { box.replaceChildren(grid(list)); }

  // "Listed at $1,000 / $5,000 or less". Each card names its amount the way the source does: an opening bid is never a price.
  function drawUnder(doc) {
    var d = doc.caps[cap], age = ageDays(doc.generated_at), under = money(Number(cap)) + " or less";
    // The rows are only good for a week after their source confirmed them.
    if (!(age < 7)) return message("This list has not been updated since " + (day(doc.generated_at) || "an unknown date") + ", so it is not shown. A free account shows what is listed now.");
    var total = d.amounts.total + d.bids.total, list = pick(open(d.amounts.listings.concat(d.bids.listings)), SHOW);
    if (!total || !list.length) return message("No listings at " + under + " to show right now. New lists are checked every day.");
    setLead(plural(total, "property", "properties") + " listed at " + under + " right now." +
      (age > 2 ? " The list is older than usual, so some may be gone." : ""));
    show(list);
  }

  // Under half the county's value (2026-12-24): the count, and sample properties that match, each with its share.
  function drawHalf(doc) {
    var age = ageDays(doc.generated_at);
    if (!(age < 7)) return message("This list has not been updated since " + (day(doc.generated_at) || "an unknown date") + ", so it is not shown. A free account shows what is listed now.");
    var list = pick(open(doc.listings).filter(function (c) { return c.pct; }), SHOW, 3);
    if (!doc.total || !list.length) return message("No listings under half the county's value to show right now. New lists are checked every day.");
    setLead(plural(doc.total, "property opens", "properties open") + " at under half the county's own value, in " +
      plural(doc.counties, "county", "counties") + "." + (age > 2 ? " The list is older than usual, so some may be gone." : ""));
    show(list);
  }

  // Florida opening bid and sold price: medians per county, never one sale.
  function drawSold(doc) {
    if (!doc.counties.length) return message("There are not enough sales to show yet.");
    count.textContent = plural(doc.sales, "sale", "sales") + " in " + plural(doc.counties.length + doc.too_few.length, "Florida county", "Florida counties") +
      ", held " + day(doc.from) + " to " + day(doc.to) + ". Worked out " + day(doc.generated_at) + "." +
      (ageDays(doc.generated_at) > 3 ? " Newer sales are not in these figures yet." : "");
    count.hidden = false;
    var heads = ["County", "Sales", "Sale dates", "Median opening bid", "Median sold price", "Median sold ÷ opening"];
    // The explicit roles keep it a table for a screen reader when the phone layout stacks the rows.
    function row(parent, tag, cells) {
      var tr = el("tr");
      tr.setAttribute("role", "row");
      cells.forEach(function (text, i) {
        var c = el(i && tag === "td" ? "td" : "th", "", text);
        c.setAttribute("role", tag === "th" ? "columnheader" : i ? "cell" : "rowheader");
        if (c.tagName === "TH") c.scope = tag === "th" ? "col" : "row";
        if (tag === "td") c.dataset.label = heads[i];
        tr.append(c);
      });
      parent.append(tr);
    }
    var table = el("table", "l-table"), head = el("thead"), body = el("tbody");
    table.setAttribute("role", "table");
    [head, body].forEach(function (x) { x.setAttribute("role", "rowgroup"); });
    table.append(el("caption", "", "Florida counties with " + doc.min_sales + " or more sales"), head, body);
    row(head, "th", heads);
    doc.counties.forEach(function (c) {
      row(body, "td", [c.county, num(c.sales), day(c.from) + " to " + day(c.to), money(c.median_opening_bid), money(c.median_sold_price),
        c.median_sold_to_opening.toFixed(1) + " times"]);
    });
    var out = [table];
    if (doc.too_few.length) {
      var sec = section("Too few sales yet", "Fewer than " + doc.min_sales + " sales, so no figures. The number of sales we have is beside each county.");
      var ul = el("ul", "l-few");
      doc.too_few.forEach(function (c) { ul.append(el("li", "", c.county + ": " + num(c.sales))); });
      sec.append(ul);
      out.push(sec);
    }
    box.replaceChildren.apply(box, out);
  }

  // Upcoming sale days, by month. Counts only, never a property.
  function drawCalendar(doc) {
    var list = open(doc.sales.map(function (s) { return Object.assign({ ledger: "auction", sale_date: s.date }, s); }));
    if (!(ageDays(doc.generated_at) < 7)) return message("These dates have not been updated since " + (day(doc.generated_at) || "an unknown date") + ", so they are not shown. Check the county's own page.");
    if (!list.length) return message("No upcoming sale dates to show right now. New lists are checked every day.");
    var counties = new Set(list.map(function (s) { return s.state + s.county; })).size, out = [], month = "", ul;
    count.textContent = plural(list.length, "sale day", "sale days") + " in " + plural(counties, "county", "counties") + ", checked " + day(doc.generated_at) + ".";
    count.hidden = false;
    list.forEach(function (s) {
      var name = new Date(s.date + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      if (name !== month) {
        var sec = el("section", "l-state");
        ul = el("ul", "l-cal");
        sec.append(el("h2", "", month = name), ul);
        out.push(sec);
      }
      var li = el("li"), when = el("time", "", new Date(s.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }));
      when.dateTime = s.date;
      li.append(when, el("strong", "", place(s.county, s.state)), el("span", "", plural(s.properties, "property", "properties") + " listed"));
      if (https(s.url)) {
        var a = el("a", "l-link", "Official page");
        a.href = s.url; a.target = "_blank"; a.rel = "noopener"; a.referrerPolicy = "origin";
        a.setAttribute("aria-label", "Official page for the " + place(s.county, s.state) + " sale on " + day(s.date) + " (new tab)");
        li.append(a);
      }
      ul.append(li);
    });
    box.replaceChildren.apply(box, out);
  }

  // What TAXACQ first saw in the last 7 days. Counts per state and county, never a property.
  function drawNew(doc) {
    if (!(ageDays(doc.generated_at) < 4)) return message("These numbers have not been updated since " + (day(doc.generated_at) || "an unknown date") + ", so they are not shown.");
    var list = Object.keys(doc.states || {}).filter(function (st) { return NAMES[st] && doc.states[st].total > 0; })
      .sort(function (a, b) { return doc.states[b].total - doc.states[a].total; });
    if (!list.length) return message("Nothing new in the last 7 days. New lists are checked every day.");
    var all = list.reduce(function (n, st) { return n + doc.states[st].total; }, 0);
    count.textContent = plural(all, "new property", "new properties") + " in " + plural(list.length, "state", "states") + " since " + day(doc.since) + ".";
    count.hidden = false;
    box.replaceChildren.apply(box, list.map(function (st) {
      var s = doc.states[st], sec = el("section", "l-state"), ul = el("ul", "l-new");
      sec.append(el("h2", "", NAMES[st]), el("p", "g-summary", plural(s.total, "new property", "new properties")));
      s.counties.forEach(function (c, i) {
        var li = el("li", i >= 8 ? "l-more" : ""), parts = [];
        if (c.auctions) parts.push(num(c.auctions) + " going to auction");
        if (c.available) parts.push(num(c.available) + " available without an auction");
        li.append(el("strong", "", place(c.county, st)), el("span", "", parts.join(" · ")));
        if (c.added) li.append(el("em", "", (st === "LA" ? "Parish" : "County") + " added to TAXACQ this week"));
        li.hidden = i >= 8;
        ul.append(li);
      });
      if (s.members_only) ul.append(el("li", "l-in", num(s.members_only) + (s.counties.length ? " more" : "") + " inside a free account"));
      if (ul.children.length) sec.append(ul);
      if (s.counties.length > 8) {
        var b = el("button", "l-all", "Show all " + s.counties.length + (st === "LA" ? " parishes" : " counties"));
        b.type = "button";
        b.addEventListener("click", function () { ul.querySelectorAll("[hidden]").forEach(function (x) { x.hidden = false; }); b.remove(); });
        sec.append(b);
      }
      return sec;
    }));
  }

  function draw(doc) {
    if (view) return view === "sold" ? drawSold(doc) : view === "calendar" ? drawCalendar(doc) : view === "new" ? drawNew(doc) : view === "half" ? drawHalf(doc) : drawUnder(doc);
    if (state) {
      var s = doc.states[state] || {}, list = one(open(s.listings)).concat(open(s.extras || [])).slice(0, 3)
        .map(function (c) { return Object.assign({ state: state }, c); });
      if (!list.length) return message("No current " + NAMES[state] + " listings to show right now. New lists are checked every day.");
      setLead(totals(s) + " in " + NAMES[state] + ".");
      return show(list);
    }
    var pool = [];
    Object.keys(NAMES).forEach(function (st) {
      var s = doc.states[st];
      if (s) one(open(s.listings)).concat(open(s.extras || []).map(function (c) { return Object.assign({ extra: true }, c); }))
        .forEach(function (c) { pool.push(Object.assign({ state: st }, c)); });
    });
    var list = pick(pool, SHOW);
    if (!list.length) return message("No listings to show right now. New lists are checked every day.");
    show(list);
  }

  // The lines under the button, from the home page counters (stats-v1.json). Hidden when they cannot be read.
  var why = document.getElementById("lWhy");
  if (why) {
    fetch(SRC.replace(/[^/]+$/, "stats-v1.json")).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (s) {
      if (!(s.properties > 0 && s.counties > 0 && s.states > 0) || !(ageDays(s.generated_at) < 7)) return;
      document.getElementById("lWhyCounties").textContent = "From the public lists of " + num(s.counties) + " counties";
      document.getElementById("lWhyAll").textContent = num(s.properties) + " properties in " + num(s.states) + " states, free to search";
      document.getElementById("lWhyAll").hidden = !state && !view;      // the index's lead already says it
      if (!state && !view) setLead(num(s.properties) + " properties in " + num(s.states) + " states, from the official public lists. Free to search.");
      why.hidden = false;
    }).catch(function () {});
  }

  fetch(SRC).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(draw)
    .catch(function () { message(view === "new" ? "The numbers could not be loaded. Reload the page to try again." : view === "calendar" ? "The sale dates could not be loaded. Reload the page to try again." : view === "sold" ? "The figures could not be loaded. Reload the page to try again." : "The listings could not be loaded. Reload the page, or create a free account to see the full list."); });
})();
