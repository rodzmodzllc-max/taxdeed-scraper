// TAXACQ signed-out listings (2026-12-07). Reads the public sample that
// scripts/publish_public_listings.py writes and draws it. Every value goes in
// as text; a link or image is used only when it is https.
(function () {
  var SRC = "https://cqnnnvpbocafuvpzfbzu.supabase.co/storage/v1/object/public/public-listings/v1.json";
  var NAMES = { AZ: "Arizona", CO: "Colorado", FL: "Florida", LA: "Louisiana", MI: "Michigan", MN: "Minnesota", MO: "Missouri",
    OK: "Oklahoma", PA: "Pennsylvania", SC: "South Carolina", TN: "Tennessee", TX: "Texas", WI: "Wisconsin", WY: "Wyoming" };
  var box = document.getElementById("listings"), count = document.getElementById("lCount");
  if (!box) return;
  var state = box.dataset.state;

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

  function card(c, st) {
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
    b.append(el("h3", "", c.address), el("p", "l-place", place(c.county, st)));
    var a = el("p", "l-amount");
    if (c.amount) a.append(el("span", "", c.amount_label), document.createTextNode(money(c.amount)));
    else { a.classList.add("l-none"); a.textContent = "No price published. Ask the office."; }
    b.append(a);
    var facts = [c.kind, c.acres ? c.acres + (c.acres === 1 ? " acre" : " acres") : ""].filter(Boolean);
    if (facts.length) b.append(el("p", "l-facts", facts.join(" · ")));
    var read = [c.list_as_of ? "List dated " + day(c.list_as_of) : "", c.read_on ? "Checked " + day(c.read_on) : ""].filter(Boolean);
    if (read.length) b.append(el("p", "l-read", read.join(" · ")));
    if (https(c.url)) {
      var link = el("a", "l-link", "Open the official page");
      link.href = c.url; link.target = "_blank"; link.rel = "noopener"; link.referrerPolicy = "origin";
      link.setAttribute("aria-label", "Open the official page for " + c.address + " (new tab)");
      b.append(link);
    }
    li.append(b);
    return li;
  }
  function grid(list, st) {
    var ul = el("ul", "l-grid");
    list.forEach(function (c) { ul.append(card(c, st)); });
    return ul;
  }
  // A sale that has passed since the file was written is never shown.
  function open(list) {
    var today = new Date(Date.now() - 12 * 3600e3).toISOString().slice(0, 10);
    return (list || []).filter(function (c) { return c.ledger !== "auction" || c.sale_date >= today; });
  }
  function message(text) { box.replaceChildren(el("p", "g-none", text)); }

  function draw(doc) {
    if (state) {
      var s = doc.states[state] || {}, list = open(s.listings);
      if (!list.length) return message("No current " + NAMES[state] + " listings to show right now. New lists are checked every day.");
      count.textContent = totals(s) + " in " + NAMES[state] + ". Here are " + list.length + " of them.";
      count.hidden = false;
      return box.replaceChildren(grid(list, state));
    }
    var all = 0, out = [];
    // Florida and Texas first: the most lists, and where most links point.
    ["FL", "TX"].concat(Object.keys(NAMES).filter(function (k) { return k !== "FL" && k !== "TX"; })).forEach(function (st) {
      var s = doc.states[st], list = s ? open(s.listings) : [];
      if (!list.length) return;
      all += s.available + s.auctions;
      // Both lists where a state has both, so an auction never hides what is available now.
      var auctions = list.filter(function (c) { return c.ledger === "auction"; });
      var other = list.filter(function (c) { return c.ledger !== "auction"; });
      var pick = other.slice(0, auctions.length ? 2 : 3);
      pick = pick.concat(auctions.slice(0, 3 - pick.length));
      var sec = el("section", "l-state"), more = el("p", "l-more"), a = el("a", "", "More " + NAMES[st] + " listings");
      a.href = "/listings/" + st.toLowerCase();
      more.append(a);
      sec.append(el("h2", "", NAMES[st]), el("p", "g-summary", totals(s)), grid(pick, st), more);
      out.push(sec);
    });
    if (!out.length) return message("No listings to show right now. New lists are checked every day.");
    count.textContent = num(all) + " properties on the lists TAXACQ follows, in " + out.length + " states. Here are a few from each.";
    count.hidden = false;
    box.replaceChildren.apply(box, out);
  }

  fetch(SRC).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(draw)
    .catch(function () { message("The listings could not be loaded. Reload the page, or create a free account to see the full list."); });
})();
