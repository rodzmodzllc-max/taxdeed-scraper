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

  // One example per state, without its address or official page (owner, 2026-12-08):
  // a free account opens those. `s`, the state's totals, is given on the page of all states.
  function card(c, st, s) {
    var li = el("li", "l-card");
    li.dataset.ledger = c.ledger;
    if (https(c.photo)) {
      var fig = el("figure", "l-photo"), img = el("img");
      img.loading = "lazy"; img.alt = "Aerial view of the property's location"; img.src = c.photo;
      img.addEventListener("error", function () { fig.remove(); });
      fig.append(img, el("figcaption", "", "Aerial: USDA" + (c.photo_year ? ", " + c.photo_year : "")));
      li.append(fig);
    }
    var b = el("div", "l-body");
    b.append(el("p", "l-kind", c.ledger === "auction" ? "Auction on " + day(c.sale_date)
      : c.dated_list ? "On the adjudicated property list" : "Available without an auction"));
    if (s) b.prepend(el("h2", "", NAMES[st]), el("p", "l-total", totals(s)));
    b.append(el(s ? "p" : "h3", s ? "l-place" : "", place(c.county, st)));
    var a = el("p", "l-amount");
    if (c.amount) a.append(el("span", "", c.amount_label), document.createTextNode(money(c.amount)));
    else { a.classList.add("l-none"); a.textContent = "No price published. Ask the office."; }
    b.append(a);
    var facts = [c.kind, c.acres ? c.acres + (c.acres === 1 ? " acre" : " acres") : ""].filter(Boolean);
    if (facts.length) b.append(el("p", "l-facts", facts.join(" · ")));
    var read = [c.list_as_of ? "List dated " + day(c.list_as_of) : "", c.read_on ? "Checked " + day(c.read_on) : ""].filter(Boolean);
    if (read.length) b.append(el("p", "l-read", read.join(" · ")));
    var more = signup(s ? "See all in " + NAMES[st] : "See the address and official page", appPage(st), st.toLowerCase());
    more.className = "l-link";
    b.append(more);
    li.append(b);
    return li;
  }
  function grid(list, st) {
    var ul = el("ul", "l-grid");
    list.forEach(function (c) { ul.append(card(c, st)); });
    return ul;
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

  // The way to the whole list, beside the count and not only under the cards.
  function signup(text, page, ref) {
    var a = el("a", "", text);
    a.href = page + "?signup=1&ref=listings" + (ref ? "-" + ref : "");
    return a;
  }
  function seeRest(page, ref) { count.append(" ", signup("Sign up free to see the rest", page, ref)); }
  function appPage(st) { return st === "FL" ? "/" : "/" + st.toLowerCase(); }

  // "Listed at $1,000 / $5,000 or less". Opening bids are never mixed with prices.
  function drawUnder(doc) {
    var d = doc.caps[cap], age = ageDays(doc.generated_at), under = money(Number(cap)) + " or less";
    // The rows are only good for a week after their source confirmed them.
    if (!(age < 7)) return message("This list has not been updated since " + (day(doc.generated_at) || "an unknown date") + ", so it is not shown. A free account shows what is listed now.");
    var out = [], shown = [], per = {};
    [["amounts", "Published prices and amounts", "The amount under the name its source gives it. The total to pay may be higher."],
      ["bids", "Opening bids and minimums", "Where bidding or an offer starts. Not a price: a property can sell for much more."]].forEach(function (g) {
      var list = open(d[g[0]].listings).filter(function (c) { per[c.state] = (per[c.state] || 0) + 1; return per[c.state] <= 1; }), sec;
      if (!list.length) return;
      sec = section(g[1], plural(d[g[0]].total, "match", "matches") + " in " + plural(d[g[0]].counties, "county", "counties") + ". " + (list.length < d[g[0]].total ? "Showing " + list.length + ". " : "") + g[2]);
      var ul = el("ul", "l-grid");
      list.forEach(function (c) { ul.append(card(c, c.state)); });
      sec.append(ul);
      out.push(sec);
      shown = shown.concat(list);
    });
    if (!out.length) return message("No listings at " + under + " to show right now. New lists are checked every day.");
    var total = d.amounts.total + d.bids.total, states = new Set(shown.map(function (c) { return c.state; })).size;
    count.textContent = plural(total, "listing matches", "listings match") + " " + under + ", counted " + day(doc.generated_at) + ". " +
      (shown.length < total ? "This is a sample of " + shown.length + " from " + plural(states, "state", "states") + "." : "All of them are on this page.") +
      (age > 2 ? " The list is older than usual, so some may be gone." : "");
    if (shown.length < total) seeRest("/", "under-" + cap);
    count.hidden = false;
    box.replaceChildren.apply(box, out);
  }

  // Under half the county's value (2026-12-24): the count, and the sample properties that match, each with its share.
  function drawHalf(doc) {
    var age = ageDays(doc.generated_at);
    if (!(age < 7)) return message("This list has not been updated since " + (day(doc.generated_at) || "an unknown date") + ", so it is not shown. A free account shows what is listed now.");
    var per = {}, list = open(doc.listings).filter(function (c) { per[c.state] = (per[c.state] || 0) + 1; return per[c.state] <= 1; });
    if (!doc.total) return message("No listings under half the county's value right now. New lists are checked every day.");
    count.textContent = plural(doc.total, "property opens", "properties open") + " at under half the county's own value, in " +
      plural(doc.counties, "county", "counties") + ", counted " + day(doc.generated_at) + "." +
      (list.length && list.length < doc.total ? " This is a sample of " + list.length + "." : "") +
      (age > 2 ? " The list is older than usual, so some may be gone." : "");
    if (list.length < doc.total) seeRest("/", "half");
    count.hidden = false;
    if (!list.length) return box.replaceChildren();
    var ul = el("ul", "l-grid");
    list.forEach(function (c) {
      var li = card(c, c.state);
      li.querySelector(".l-amount").after(el("p", "l-share", (c.ledger === "auction" ? "Opening amount: " : "") + c.pct + "% of the county's value"));
      ul.append(li);
    });
    box.replaceChildren(ul);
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
      var s = doc.states[state] || {}, list = one(open(s.listings));
      if (!list.length) return message("No current " + NAMES[state] + " listings to show right now. New lists are checked every day.");
      count.textContent = totals(s) + " in " + NAMES[state] + "." + (list.length < s.available + s.auctions ? " Here is one of them." : "");
      if (list.length < s.available + s.auctions) seeRest(appPage(state), state.toLowerCase());
      count.hidden = false;
      return box.replaceChildren(grid(list, state));
    }
    var all = 0, out = [];
    // Florida and Texas first: the most lists, and where most links point.
    ["FL", "TX"].concat(Object.keys(NAMES).filter(function (k) { return k !== "FL" && k !== "TX"; })).forEach(function (st) {
      var s = doc.states[st], list = s ? open(s.listings) : [];
      if (!list.length) return;
      all += s.available + s.auctions;
      out.push(card(one(list)[0], st, s));
    });
    if (!out.length) return message("No listings to show right now. New lists are checked every day.");
    count.textContent = num(all) + " properties on the lists TAXACQ follows, in " + out.length + " states.";
    count.hidden = false;
    var ul = el("ul", "l-grid");
    ul.append.apply(ul, out);
    box.replaceChildren(ul);
  }

  fetch(SRC).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(draw)
    .catch(function () { message(view === "new" ? "The numbers could not be loaded. Reload the page to try again." : view === "calendar" ? "The sale dates could not be loaded. Reload the page to try again." : view === "sold" ? "The figures could not be loaded. Reload the page to try again." : "The listings could not be loaded. Reload the page, or create a free account to see the full list."); });
})();
