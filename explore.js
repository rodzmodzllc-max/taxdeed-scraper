// ============================================================================
// Map page: the county cluster-bubble / real-pin map that lives on its own
// nav destination (#pageMap in index.html/tx.html), county rail, floating
// preview card, and (once zoomed into a county) the property-card strip.
//
// Phase 54: this module used to also run the Auctions page's List/Split/Map
// view-toggle, with the map as a panel embedded beside the card list. That
// made "go to Map" feel like nothing had really happened - same masthead,
// same ledger tabs, same toolbar, just the panel next to the list changed.
// Map is a real page now, with its own header and its own toolbar (search,
// county select, an All/Auctions/Lands Available/Certificates ledger-pill
// row, a Watchlist-only pill - see #pageMap's markup), and this module's job
// shrank to match: it draws that page, full stop. There is no more List or
// Split mode here, no more shared shell with the Auctions list, and no more
// cross-highlighting a county-group in a list that isn't on this page.
//
// WHY THIS IS A SEPARATE MODULE, not code inside app.js:
// app.js is ~4500 lines and owns every filter, every render path and all of
// the Supabase wiring. This file draws a second, independent *view* of data
// app.js has already filtered, and it does that without reaching into
// app.js's internals at all. The entire contract between them is one event:
//
//     window.addEventListener("tdw:maprendered", e => e.detail)
//        -> { rows, ledger, openDetail }
//
// dispatched by app.js's renderMapPage() - see that function and mapFilter
// near the page router in app.js. `rows` is the exact set the Map page's own
// toolbar just filtered ALL[] down to, computed independently of the
// Auctions page's own state/passes() (the Map page has no single active
// ledger, and its four controls are a different, portfolio-wide question -
// see renderMapPage()'s own comment for why that's deliberate, not drift).
//
// app.js also parks that same payload on window.__tdwMapLastRender before
// dispatching, and this module reads it on startup. Both files are
// type="module" (so both are deferred and app.js runs first), and app.js's
// first renderMapPage() call happens well after Supabase data has loaded -
// so in practice the listener below is always registered in time.
// "In practice" is doing too much work there: if a render ever DOES land
// first, an event-only contract drops it silently and the map sits empty
// until the user happens to touch the toolbar. One stashed value on each
// side makes the ordering irrelevant, same pattern app.js's own
// tdw:rendered/window.__tdwLastRender already used for the list.
//
// WHY COUNTY BUBBLES AND NOT PARCEL PINS:
// Measured against the live database (2026-08-31): of 2,837 properties, only
// 60 have latitude/longitude - 51 auctions, 9 certificates, and ZERO Lands
// Available. geocode_properties.py backfills a few hundred per deeds run, but
// coverage is ~2% today. A street-level pin map would therefore render an
// almost empty map and imply the other 98% don't exist. A county-level
// cluster is the honest unit at this coverage AND is the same visual idea as
// the numbered clusters on a listing-search map: one bubble per area, sized
// by how much is there, click to drill in.
//
// When geocoding coverage is high enough to be worth it, the upgrade path is
// contained: swap renderBubbles() for real pins over a tile basemap. That
// needs a CSP change too (public/_headers currently allows img-src 'self'
// data: only, so third-party map tiles are blocked by design) - deliberately
// NOT done here, since it would quietly start leaking which parcels a user is
// looking at to a tile provider.
//
// The basemap is the app's own fl-counties.svg - same-origin, already shipped,
// already cached by the service worker, and allowed by the existing CSP. No
// new dependency, no API key, and the map still works fully offline at a
// courthouse, which the PWA is explicitly built for.
// ============================================================================

const CANVAS_ID = "exploreMapCanvas";

// Which state desk this page is. Mirrors app.js's own PAGE_STATE constant
// (read from the same <body data-state="FL|TX"> app.js sets) - this module
// never reaches into app.js for it, same rule as everything else here.
// STATE_ASSETS mirrors app.js's STATE_META for the same reason: the states
// this map has a basemap, city and zip file (and a PROJ fit) for. A state
// outside it gets no Florida assets in its place - the page falls back to
// FL only so it still loads, and app.js logs the mismatch.
const STATE_ASSETS = {
  FL: { basemap: "fl-counties.svg", cities: "fl-cities.json", zips: "fl-zips.json" },
  TX: { basemap: "tx-counties.svg", cities: "tx-cities.json", zips: "tx-zips.json" },
  LA: { basemap: "la-parishes.svg", cities: "la-cities.json", zips: "la-zips.json", unit: "Parish" },
  MI: { basemap: "mi-counties.svg", cities: "mi-cities.json", zips: "mi-zips.json" },
  WY: { basemap: "wy-counties.svg", cities: "wy-cities.json", zips: "wy-zips.json" },
  SC: { basemap: "sc-counties.svg", cities: "sc-cities.json", zips: "sc-zips.json" },
  CO: { basemap: "co-counties.svg", cities: "co-cities.json", zips: "co-zips.json" },
  WI: { basemap: "wi-counties.svg", cities: "wi-cities.json", zips: "wi-zips.json" },
  MO: { basemap: "mo-counties.svg", cities: "mo-cities.json", zips: "mo-zips.json" },
  OK: { basemap: "ok-counties.svg", cities: "ok-cities.json", zips: "ok-zips.json" },
  PA: { basemap: "pa-counties.svg", cities: "pa-cities.json", zips: "pa-zips.json" },
  MN: { basemap: "mn-counties.svg", cities: "mn-cities.json", zips: "mn-zips.json" },
  TN: { basemap: "tn-counties.svg", cities: "tn-cities.json", zips: "tn-zips.json" },
  AZ: { basemap: "az-counties.svg", cities: "az-cities.json", zips: "az-zips.json" },
  AL: { basemap: "al-counties.svg", cities: "al-cities.json", zips: "al-zips.json" }
};
const PAGE_STATE = STATE_ASSETS[document.body.dataset.state] ? document.body.dataset.state : "FL";
const STATE_INFO = STATE_ASSETS[PAGE_STATE];
// County (FL, TX) or parish (LA) - the unit this page's rows name.
const UNIT_WORD = STATE_INFO.unit || "County";
// The unit's display name: an independent city stored as its own unit
// ("St. Louis City") is never "<city> County" (audit F35; app.js unitLabelOf).
const unitLabelOf = c => (/\bcity$/i.test(String(c || "").trim()) ? String(c).trim() : `${c} ${UNIT_WORD}`);

// Live state, all of it derived from the last tdw:maprendered event.
let rows = [];
let ledger = "all";
let openDetail = null;
let svgLoaded = false;
let centroids = new Map();     // county -> {cx, cy} in SVG user units
let centroidsOk = false;       // false while the only measurements we have
                               // came from a hidden (unlaid-out) SVG
let pendingAbsorb = null;      // a tdw:maprendered payload received while the
                               // Map page was hidden (audit F28): kept, not
                               // drawn, until the page is next shown
let pendingDraw = false;       // a draw was asked for while the panel had no
                               // geometry yet; run it once it does
let selectedCounty = null;     // county the map has filtered the list to
let zoomCounty = null;         // county the map is zoomed into, null = statewide
let homeViewBox = null;        // the SVG's own viewBox, restored on zoom out
let viewScale = 1;             // homeWidth / currentWidth - pins and labels
                               // divide by this so they keep a constant size
                               // on screen no matter how far we zoom
let activeProp = null;         // property showing in the preview card
let cities = null;             // county -> [[name, lat, lon, population], ...]
let zips = null;               // county -> [[zip, [[lon,lat], ...]], ...]
let cityTop = [];              // the statewide majors, picked once on load
let zoomAnim = null;           // in-flight viewBox tween

const $ = id => document.getElementById(id);

// ---------------------------------------------------------------------------
// basemap
// ---------------------------------------------------------------------------
async function ensureMap() {
  if (svgLoaded) return;
  const canvas = $(CANVAS_ID);
  if (!canvas) return;
  svgLoaded = true;                       // set first: a slow fetch must not
                                          // queue a second one behind it
  try {
    const res = await fetch(STATE_INFO.basemap);
    if (!res.ok) throw new Error("HTTP " + res.status);
    canvas.innerHTML = await res.text();
    // Start watching now that there is a map to re-measure.
    watchCanvasResize();
    computeCentroids(canvas);
    draw();
    loadCities();
    loadZips();
  } catch {
    // Offline with a cold cache, or the file moved. The list is unaffected,
    // so degrade to a plain message instead of throwing into the console.
    svgLoaded = false;
    canvas.innerHTML = '<div class="explore-map-empty">Map unavailable offline.</div>';
  }
}

// Bounding-box centers rather than true polygon centroids: works for all 67
// shapes with no per-county tuning, and is what the filter-panel map already
// does (see computeCountyCentroids in app.js). The tradeoff is a label that
// can land slightly off inside a very concave county - Monroe's Keys chain
// being the one that actually shows it.
//
// getBBox() on an element inside a display:none subtree returns zeros (or
// throws) rather than failing loudly. This module loads while the auth gate
// is still up and #app is hidden, so the FIRST measurement is always the
// worthless one: every county comes back 0x0, every centroid lands on the
// SVG origin, and all 67 bubbles stack in the top-left corner of Florida.
// That shipped to the preview and is what this flag exists to stop - we only
// trust a measurement pass that produced at least one real box, and redraw
// once the panel is actually on screen (see watchForVisibility below).
// Phase 67: the county boxes are cached alongside the centroids. With the
// Google or MapTiler basemap showing, the outline SVG is display:none and
// getBBox() returns zeros - countyViewBox() then fell back to "no such
// county" and the county zoom (and with it the strip/preview in the side
// panel) silently never happened on those basemaps. The cached box lets the
// zoom state, the property list and the preview work whichever basemap is
// on screen; the outline map itself simply redraws when shown again.
let countyBoxes = new Map();
function computeCentroids(canvas) {
  const next = new Map();
  const boxes = new Map();
  let sawRealGeometry = false;
  canvas.querySelectorAll("path[data-county]").forEach(p => {
    try {
      const b = p.getBBox();
      if (b.width > 0 || b.height > 0) {
        sawRealGeometry = true;
        boxes.set(p.dataset.county, { x: b.x, y: b.y, width: b.width, height: b.height });
      }
      next.set(p.dataset.county, { cx: b.x + b.width / 2, cy: b.y + b.height / 2 });
    } catch { /* not laid out yet - retried once the panel is visible */ }
  });
  // Keep the previous good values rather than overwriting them with zeros if
  // this pass happened to run while hidden again (e.g. a mode switch).
  if (sawRealGeometry) {
    centroids = next;
    countyBoxes = boxes;
    centroidsOk = true;
  }
  return sawRealGeometry;
}

// Redraw as soon as the map actually has layout. Covers both paths into a
// visible panel: signing in (#app un-hidden by app.js's showApp) and any
// later size change, which is also when a stale zero-measurement would
// otherwise persist.
function watchForVisibility() {
  const canvas = $(CANVAS_ID);
  const app = document.getElementById("app");
  if (!canvas) return;

  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(() => {
      if (pendingAbsorb && canvas.clientWidth > 0) { const d = pendingAbsorb; pendingAbsorb = null; absorb(d); return; }
      if (canvas.clientWidth > 0 && (!centroidsOk || pendingDraw)) {
        if (computeCentroids(canvas)) { pendingDraw = false; draw(); }
      }
    });
    ro.observe(canvas);
  }

  // ResizeObserver alone can miss the display:none -> visible flip on some
  // engines, so watch the attribute app.js actually toggles as well.
  if (app && typeof MutationObserver === "function") {
    const mo = new MutationObserver(() => {
      if (!app.hidden && svgLoaded) {
        if (computeCentroids(canvas)) { pendingDraw = false; draw(); }
      }
    });
    mo.observe(app, { attributes: true, attributeFilter: ["hidden"] });
  }
}

// ---------------------------------------------------------------------------
// projection: lat/long -> SVG user units
// ---------------------------------------------------------------------------
// fl-counties.svg is a plain equirectangular projection, which is worth
// stating precisely rather than assuming: the coefficients below are a
// least-squares affine fit of all 67 counties' SVG bounding-box centres
// against the same counties' real bounding-box centres taken from the US
// Census county polygons. Worst residual across the 67 is 0.05 SVG units,
// about 128 feet on the ground - so a pin sits on the right parcel, not just
// in the right part of the county.
//
// The two cross terms are nearly zero (the projection is essentially
// north-up, unrotated) but are kept because dropping them costs ~700 feet.
//
// The coefficients are fractions, so they need a basis to multiply by. That
// basis is the ORIGINAL 1000x960 box the fit was computed against - a fixed
// property of the fit, not of whatever viewBox the SVG happens to carry.
//
// It used to read the live viewBox, which was the same 1000x960 by
// coincidence and stopped being so the moment the basemap grew a margin for
// the Gulf, the Atlantic and the state line with Georgia. Worse, the viewBox
// is rewritten on every county zoom, so the old form was one careless read
// of the live value (rather than the cached "home" one) away from putting
// every pin in the wrong place while zoomed in. Pinning it here removes the
// coupling entirely: the basemap can be reframed without touching the
// projection, and the projection can't drift when the view moves.
// PROJ is now keyed by state, since tx-counties.svg is a second basemap with
// its own basis. FL keeps the least-squares fit described above (still worth
// reading in full); TX's coefficients come from build_tx_basemap.py's own
// print-out - a DIRECT equirectangular projection (longitude scaled by
// cos(mean latitude), corrected for TX's ~29.9deg reference latitude) rather
// than a fit against a pre-existing shape, because tx-counties.svg was built
// from scratch and there was nothing to fit against. Both forms end up in the
// same shape here - fractions of a baseW x baseH basis - on purpose, so
// projectLatLng() below needs no per-state branch beyond picking which one.
const PROJ = {
  FL: {
    x: { lon: 0.131515586, lat: -0.000001417, c: 11.525408765 },
    y: { lon: 0.000002902, lat: -0.154887536, c: 4.801899887 },
    // The fit's own basis. Change these only by re-running the fit.
    baseW: 1000,
    baseH: 960
  },
  TX: {
    x: { lon: 0.058139535, lat: 0, c: 6.313953488 },
    y: { lon: 0, lat: -0.066666276, c: 2.493318735 },
    baseW: 1000,
    baseH: 1006
  },
  // la-parishes.svg (2026-09-30) was generated from us-atlas with exactly
  // this linear projection (cos 31deg), so the fit is exact by construction.
  LA: {
    x: { lon: 0.175438596, lat: 0, c: 16.543859649 },
    y: { lon: 0, lat: -0.227161516, c: 7.541762328 },
    baseW: 1000,
    baseH: 901
  },
  // Six-state expansion (2026-09-30): <code>-counties.svg generated by
  // scripts/build_state_basemap.py with this exact linear projection.,
  MI: {
    x: { lon: 0.119991956, lat: 0, c: 10.869241064 },
    y: { lon: 0, lat: -0.148577311, c: 7.177557321 },
    baseW: 1000,
    baseH: 1141
  },
  WY: {
    x: { lon: 0.137019503, lat: 0, c: 15.237171277 },
    y: { lon: 0, lat: -0.236855008, c: 10.685194997 },
    baseW: 1000,
    baseH: 791
  },
  SC: {
    x: { lon: 0.199449716, lat: 0, c: 16.644666914 },
    y: { lon: 0, lat: -0.298662094, c: 10.542429635 },
    baseW: 1000,
    baseH: 802
  },
  CO: {
    x: { lon: 0.136809243, lat: 0, c: 14.940306052 },
    y: { lon: 0, lat: -0.235972008, c: 9.702332433 },
    baseW: 1000,
    baseH: 746
  },
  WI: {
    x: { lon: 0.158355281, lat: 0, c: 14.728962896 },
    y: { lon: 0, lat: -0.209887398, c: 9.899736672 },
    baseW: 1000,
    baseH: 1063
  },
  MO: {
    x: { lon: 0.143951598, lat: 0, c: 13.805962504 },
    y: { lon: 0, lat: -0.206811222, c: 8.421914195 },
    baseW: 1000,
    baseH: 887
  },
  OK: {
    x: { lon: 0.112002542, lat: 0, c: 11.556716219 },
    y: { lon: 0, lat: -0.271783884, c: 10.096205637 },
    baseW: 1000,
    baseH: 505
  },
  PA: {
    x: { lon: 0.164794867, lat: 0, c: 13.289401314 },
    y: { lon: 0, lat: -0.365727205, c: 15.492773054 },
    baseW: 1000,
    baseH: 597
  },
  MN: {
    x: { lon: 0.123882385, lat: 0, c: 12.066279913 },
    y: { lon: 0, lat: -0.163731421, c: 8.104039826 },
    baseW: 1000,
    baseH: 1098
  },
  TN: {
    x: { lon: 0.110842134, lat: 0, c: 10.030011741 },
    y: { lon: 0, lat: -0.50263163, c: 18.509220566 },
    baseW: 1000,
    baseH: 272
  },
  AZ: {
    x: { lon: 0.166435638, lat: 0, c: 19.128947313 },
    y: { lon: 0, lat: -0.170327471, c: 6.319718643 },
    baseW: 1000,
    baseH: 1181
  },
  AL: {
    x: { lon: 0.267998066, lat: 0, c: 23.731020373 },
    y: { lon: 0, lat: -0.2035645, c: 7.13924761 },
    baseW: 1000,
    baseH: 1563
  }
};

function projectLatLng(lat, lon) {
  const p = PROJ[PAGE_STATE];   // every STATE_ASSETS key has its own fit; never another state's
  return {
    x: (p.x.lon * lon + p.x.lat * lat + p.x.c) * p.baseW,
    y: (p.y.lon * lon + p.y.lat * lat + p.y.c) * p.baseH
  };
}

// Rows carry latitude/longitude straight from Supabase (app.js selects *),
// but only about 2% of them are geocoded today - none of the Lands Available
// rows at all. So a pin is strictly opt-in per property: everything else
// still appears in the strip of cards below the map, and the map says how
// many it could not place rather than quietly showing fewer properties than
// the list does.
function hasPin(p) {
  return typeof p.latitude === "number" && typeof p.longitude === "number" &&
         isFinite(p.latitude) && isFinite(p.longitude);
}

// ---------------------------------------------------------------------------
// city labels
// ---------------------------------------------------------------------------
// Without them the map is a blue silhouette: correct, and unreadable. Zoomed
// into a county it was worse - one flat shape with a couple of pins on it and
// nothing to say WHERE in the county they are, which is the first thing
// anyone wants to know.
//
// fl-cities.json is 472 places keyed by county, built from the US cities
// dataset with each city's ZIP-level points averaged to a single point and
// the county then re-derived by point-in-polygon against the Census county
// boundaries - the dataset's own COUNTY column assigns by ZIP area and puts
// Kissimmee in Polk. Five coastal places whose centre falls offshore (the
// Keys, Holmes Beach) are snapped to the nearest county.
//
// Failure here is silent and non-fatal: no city file, no labels, same map as
// before.
async function loadCities() {
  try {
    // tx-cities.json doesn't exist yet (deliberately deferred - see
    // fl-tx-region-switcher.md) - this 404s and falls into the catch below,
    // same as being offline with a cold cache. The map is fine without city
    // labels; this is not a silent failure to fix, it's the designed fallback.
    const res = await fetch(STATE_INFO.cities);
    if (!res.ok) return;
    cities = await res.json();
    // Statewide we only want the handful that orient you at a glance.
    cityTop = Object.keys(cities)
      .reduce((all, c) => all.concat(cities[c]), [])
      .filter(c => c[3] > 0)
      .sort((a, b) => b[3] - a[3])
      .slice(0, 9);
    draw();
  } catch { /* map is fine without labels */ }
}

// A county drawn as one flat shape reads as a diagram, not a map - there is
// nothing to tell you which part of it you are looking at. fl-zips.json
// carries every county's ZIP areas as simplified polygons (Census ZCTAs,
// Douglas-Peucker at ~880m, 267KB raw / 73KB over the wire for the whole
// state, median 3KB per county), which is enough structure to place a
// property by eye.
//
// ZIP areas rather than city limits on purpose: incorporated places leave
// unincorporated land blank, and unincorporated land is exactly where a lot
// of tax deed inventory sits. ZIPs tile the whole county, and a bidder
// already thinks in them.
async function loadZips() {
  try {
    // tx-zips.json is likewise deferred - see loadCities() above.
    const res = await fetch(STATE_INFO.zips);
    if (!res.ok) return;
    zips = await res.json();
    if (zoomCounty) draw();
  } catch { /* the map is fine without them */ }
}

// Areas containing a property we can actually place are tinted and counted;
// the rest are outline only. With geocoding at 2% most areas are outline
// only today, and that is the honest picture rather than a decorative one.
function drawZipAreas(svg, county, pins) {
  let layer = svg.querySelector(".zip-layer");
  if (!layer) {
    layer = document.createElementNS(NS, "g");
    layer.setAttribute("class", "zip-layer");
    svg.insertBefore(layer, svg.querySelector(".city-layer") || svg.querySelector(".cluster-layer") || null);
  }
  layer.innerHTML = "";
  const list = zips && county && zips[county];
  if (!list) return;

  const upp = unitsPerPixel(svg);

  const pointIn = (x, y, pts) => {
    let hit = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) hit = !hit;
    }
    return hit;
  };

  // Counts are computed once per county / row set (pinCache.zipCounts) with a
  // bounding-box pre-filter - point-in-polygon for every pin against every
  // ZIP was quadratic, and a 30,000-pin county made it hang.
  const counts = pinCache.county === county && pinCache.pts === pins && pinCache.zipCounts ? pinCache.zipCounts : new Map();
  const fresh = !counts.size;
  list.forEach(([zip, ring]) => {
    const pts = ring.map(([lon, lat]) => {
      const q = projectLatLng(lat, lon);
      return [q.x, q.y];
    });
    let n = counts.get(zip);
    if (n === undefined) {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      pts.forEach(([x, y]) => { if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; });
      n = 0;
      (pins || []).forEach(q => { if (q.x >= x1 && q.x <= x2 && q.y >= y1 && q.y <= y2 && pointIn(q.x, q.y, pts)) n++; });
      counts.set(zip, n);
    }

    const poly = document.createElementNS(NS, "polygon");
    poly.setAttribute("points", pts.map(q => q[0].toFixed(1) + "," + q[1].toFixed(1)).join(" "));
    poly.setAttribute("class", "zip-area" + (n ? " has-rows" : ""));
    layer.appendChild(poly);

    // Label the area only when there is room for the number - a ZIP printed
    // across a sliver of coastline is noise. An area that HOLDS a property is
    // the exception and always gets its count, however small it is: that
    // label is the answer to "where are the properties", which is the whole
    // reason the areas are drawn.
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
    const w = (Math.max(...xs) - Math.min(...xs)) / upp;
    const h = (Math.max(...ys) - Math.min(...ys)) / upp;
    if (!n && (w < 44 || h < 26)) return;
    const t = document.createElementNS(NS, "text");
    t.setAttribute("x", (Math.min(...xs) + Math.max(...xs)) / 2);
    t.setAttribute("y", (Math.min(...ys) + Math.max(...ys)) / 2);
    t.setAttribute("font-size", 9 * upp);
    t.setAttribute("class", "zip-label" + (n ? " has-rows" : ""));
    t.textContent = n ? `${zip} · ${n}` : zip;
    layer.appendChild(t);
  });
  if (fresh && pinCache.county === county && pinCache.pts === pins) pinCache.zipCounts = counts;
}

// Labels are placed largest-first and any that would collide with one already
// placed is dropped. Overlapping town names are worse than fewer of them.
function drawCities(svg, list, blockers) {
  let layer = svg.querySelector(".city-layer");
  if (!layer) {
    layer = document.createElementNS(NS, "g");
    layer.setAttribute("class", "city-layer");
    // Before the bubble/pin layer so a label can never sit over a pin.
    const clusters = svg.querySelector(".cluster-layer");
    svg.insertBefore(layer, clusters || null);
  }
  layer.innerHTML = "";
  if (!list || !list.length) return;

  const home = readHomeViewBox(svg);
  // Sized in real screen pixels so a label reads the same at any zoom.
  const upp = unitsPerPixel(svg);
  const fs = (zoomCounty ? 13 : 11) * upp;
  const r = 2.6 * upp;
  // Count bubbles and property pins are the data; a town name half-hidden
  // under one is worse than no town name, so they reserve their space first.
  const placed = (blockers || []).slice();
  const vb = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const bounds = vb.length === 4 && vb.every(isFinite)
    ? { x1: vb[0], y1: vb[1], x2: vb[0] + vb[2], y2: vb[1] + vb[3] } : null;

  list.forEach(([rawName, lat, lon]) => {
    // The source dataset writes "Mc David" for McDavid, "Mc Intosh" for
    // McIntosh, and so on.
    const name = rawName.replace(/^Mc\s+(\S)/, (m, c) => "Mc" + c);
    const { x, y } = projectLatLng(lat, lon);
    // Rough text box: 0.52em average glyph width is close enough for a
    // collision test and costs nothing to compute.
    // 0.52em per glyph under-measured real Inter text often enough that a
    // label the collision test believed was clear still overlapped a count
    // bubble by a few pixels on screen. The estimate is deliberately
    // generous now - reserving slightly too much space costs an occasional
    // label position, while reserving too little costs a name you cannot
    // read, and the harness checks for exactly that overlap.
    const w = name.length * fs * 0.58 + fs * 0.4, h = fs * 1.25;
    const gap = r + fs * 0.35;

    // Try the label above the dot first, then below, then out to each side.
    // Dropping a name on the first collision lost Pensacola from Escambia -
    // the county's own city, hidden because two pins happened to sit on it.
    // Moving it is almost always better than losing it.
    const cands = [
      { cx: x, ty: y - gap, anchor: "middle", x1: x - w / 2, x2: x + w / 2, y1: y - gap - h, y2: y - gap },
      { cx: x, ty: y + gap + h * 0.8, anchor: "middle", x1: x - w / 2, x2: x + w / 2, y1: y + gap, y2: y + gap + h },
      { cx: x + gap, ty: y + h * 0.3, anchor: "start", x1: x + gap, x2: x + gap + w, y1: y - h / 2, y2: y + h / 2 },
      { cx: x - gap, ty: y + h * 0.3, anchor: "end", x1: x - gap - w, x2: x - gap, y1: y - h / 2, y2: y + h / 2 }
    ];

    const pad = fs * 0.3;
    const fits = c => {
      if (bounds && (c.x1 < bounds.x1 + pad || c.x2 > bounds.x2 - pad ||
                     c.y1 < bounds.y1 + pad || c.y2 > bounds.y2 - pad)) return false;
      return !placed.some(b => !(c.x2 < b.x1 || c.x1 > b.x2 || c.y2 < b.y1 || c.y1 > b.y2));
    };
    const spot = cands.find(fits);
    if (!spot) return;
    placed.push(spot);

    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "city-marker");
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.setAttribute("r", r);
    g.appendChild(dot);
    const t = document.createElementNS(NS, "text");
    t.setAttribute("x", spot.cx);
    t.setAttribute("y", spot.ty);
    t.setAttribute("text-anchor", spot.anchor);
    t.setAttribute("font-size", fs);
    t.setAttribute("stroke-width", fs * 0.28);
    t.textContent = name;
    g.appendChild(t);
    layer.appendChild(g);
  });
}

// ---------------------------------------------------------------------------
// zoom
// ---------------------------------------------------------------------------
function readHomeViewBox(svg) {
  if (homeViewBox) return homeViewBox;
  const vb = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  homeViewBox = vb.length === 4 && vb.every(isFinite)
    ? { x: vb[0], y: vb[1], w: vb[2], h: vb[3] }
    : { x: 0, y: 0, w: 1000, h: 960 };
  return homeViewBox;
}

function setViewBox(svg, b) {
  svg.setAttribute("viewBox", `${b.x} ${b.y} ${b.w} ${b.h}`);
  viewScale = readHomeViewBox(svg).w / b.w;
}

// How many SVG user units make one CSS pixel on screen right now. Sizing pins
// and labels off the viewBox ratio alone was wrong: it holds them constant
// relative to the HOME view, not to the screen, so in a ~570px-wide panel
// showing a 1000-unit viewBox an 11-unit label rendered at about 6px and was
// unreadable. Divide by this instead and a size means what it says.
// Measured off the SVG ITSELF, not off the canvas that contains it.
//
// Those were the same number back when the SVG filled the canvas edge to
// edge. They stopped being the same once the map got capped to its own
// aspect ratio (so the element is narrower than the panel on a wide screen)
// and a county rail took a slice of the row. Reading the container meant
// every label and pin was sized against a box the map wasn't actually
// drawn in - measured live, a name asking for 11px was rendering at 18px,
// which is why the city names sat on the map like captions rather than
// belonging to it.
//
// getBoundingClientRect() on the <svg> is the real drawn width, after
// max-width, flexbox and letterboxing have all had their say.
function unitsPerPixel(svg) {
  const vb = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  if (vb.length !== 4 || !isFinite(vb[2]) || !vb[2]) return 1;
  let w = svg.getBoundingClientRect().width;
  if (!w) {
    const canvas = $(CANVAS_ID);
    w = canvas ? canvas.clientWidth : 0;
  }
  if (!w) return 1;
  // With preserveAspectRatio the drawn scale is set by whichever axis is the
  // tighter fit, so take the larger units-per-pixel of the two. Sizing off
  // width alone overstated the scale whenever the panel was short and wide.
  const h = svg.getBoundingClientRect().height;
  const byW = vb[2] / w;
  const byH = h ? vb[3] / h : byW;
  return Math.max(byW, byH);
}

// Tween rather than jump: a viewBox that snaps from the whole state to one
// county gives no sense of WHERE that county was, which is most of the value
// of zooming on a map at all. Honoured only when the user hasn't asked for
// reduced motion.
function animateViewBox(svg, to, done) {
  if (zoomAnim) { cancelAnimationFrame(zoomAnim); zoomAnim = null; }
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches;
  const cur = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const from = cur.length === 4 && cur.every(isFinite)
    ? { x: cur[0], y: cur[1], w: cur[2], h: cur[3] } : to;
  if (reduce) { setViewBox(svg, to); if (done) done(); return; }
  const t0 = performance.now(), MS = 420;
  const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const step = now => {
    const t = Math.min(1, (now - t0) / MS), k = ease(t);
    setViewBox(svg, {
      x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k,
      w: from.w + (to.w - from.w) * k, h: from.h + (to.h - from.h) * k
    });
    if (t < 1) { zoomAnim = requestAnimationFrame(step); }
    else { zoomAnim = null; if (done) done(); }
  };
  zoomAnim = requestAnimationFrame(step);
}

// Frame one county with padding, keeping the home aspect ratio so the shape
// isn't stretched - a county box is rarely the same proportion as the panel.
function countyViewBox(svg, county) {
  const path = svg.querySelector(`path[data-county="${cssEscape(county)}"]`);
  if (!path) return null;
  let b;
  try { b = path.getBBox(); } catch { b = null; }
  // Hidden (another basemap is showing): use the box measured while visible.
  if (!(b && b.width > 0 && b.height > 0)) b = countyBoxes.get(county) || null;
  if (!b) return null;
  // Deliberately the HOME aspect, not the panel's.
  //
  // Matching the panel was tried, to stop the county letterboxing inside a
  // wide desktop map, and it introduced a genuine ordering bug: the target
  // box is computed here, and only afterwards does the .zoomed class change
  // what the SVG is allowed to be sized to. So the aspect was measured
  // against one width and applied against another, the two disagreed, and
  // pins near the edge of the county ended up outside the drawn area - which
  // is what the harness caught. Filling the panel needs the element's size
  // to stop depending on the zoom state, not a different number here.
  const home = readHomeViewBox(svg);
  const aspect = home.w / home.h;
  const pad = Math.max(b.width, b.height) * 0.18;
  let w = b.width + pad * 2, h = b.height + pad * 2;
  if (w / h > aspect) h = w / aspect; else w = h * aspect;
  return { x: b.x + b.width / 2 - w / 2, y: b.y + b.height / 2 - h / 2, w, h };
}

function cssEscape(v) {
  return window.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/"/g, '\\"');
}

// The county zoom and the pin preview are layers a user expects Back to undo,
// same as a modal. app.js owns the stack so ordering across both modules is
// right - the preview closes before the zoom because it was opened later.
const back = {
  push: (n, f) => { if (window.tdwBack) window.tdwBack.push(n, f); },
  pop: n => { if (window.tdwBack) window.tdwBack.pop(n); }
};

// Activating a cluster frames its members (home aspect, padded); pins that
// still share a cell there cluster again until they separate.
function zoomIntoCluster(boxStr) {
  const canvas = $(CANVAS_ID);
  const svg = canvas && canvas.querySelector("svg");
  if (!svg || !zoomCounty) return;
  const [x1, y1, x2, y2] = String(boxStr).split(",").map(Number);
  if (![x1, y1, x2, y2].every(isFinite)) return;
  const home = readHomeViewBox(svg);
  const aspect = home.w / home.h;
  const minW = home.w / 1500;
  let w = Math.max(x2 - x1, minW), h = Math.max(y2 - y1, minW / aspect);
  const pad = Math.max(w, h) * 0.25;
  w += pad * 2; h += pad * 2;
  if (w / h > aspect) h = w / aspect; else w = h * aspect;
  const box = { x: (x1 + x2) / 2 - w / 2, y: (y1 + y2) / 2 - h / 2, w, h };
  if (!subZoomBox) back.push("map-subzoom", () => zoomBackToCounty());
  subZoomBox = box;
  previewNudge = null;
  setBackVisible(true);
  animateViewBox(svg, box, () => draw());
}
function zoomBackToCounty() {
  const canvas = $(CANVAS_ID);
  const svg = canvas && canvas.querySelector("svg");
  subZoomBox = null;
  previewNudge = null;
  back.pop("map-subzoom");
  setBackVisible(!!zoomCounty);
  if (svg && zoomCounty) animateViewBox(svg, countyViewBox(svg, zoomCounty) || readHomeViewBox(svg), () => draw());
}

function zoomTo(county) {
  subZoomBox = null;
  back.pop("map-subzoom");
  const canvas = $(CANVAS_ID);
  const svg = canvas && canvas.querySelector("svg");
  if (!svg) return;
  readHomeViewBox(svg);
  const box = county && countyViewBox(svg, county);
  zoomCounty = box ? county : null;
  // A different county (or statewide): the open card belongs to the old view.
  if (activeProp) { activeProp = null; back.pop("map-preview"); }
  showPreviewHidden();
  if (zoomCounty) back.push("map-county", () => zoomOut());
  else back.pop("map-county");
  animateViewBox(svg, box || homeViewBox, () => draw());
  draw();
}

// ---------------------------------------------------------------------------
// drawing
// ---------------------------------------------------------------------------
const NS = "http://www.w3.org/2000/svg";
const fmtShort = n => "$" + Math.round(Number(n)).toLocaleString("en-US");

// sqrt scaling, not linear: bubble AREA should track the count, or one big
// county visually swamps a map where every other county still matters.
function radiusFor(count, max) {
  const MIN_R = 13, MAX_R = 38;
  if (max <= 1) return MIN_R;
  return MIN_R + (MAX_R - MIN_R) * Math.sqrt(count / max);
}

// Statewide bubble layout (investor sprint, 2026-11-12). Radii shrink as more
// counties are drawn (a 67-county map cannot carry 38-unit bubbles), then up
// to 240 relaxation steps push every overlapping pair apart along the line
// between their centres - the smaller bubble moves more - with a pull back to
// its own county so nothing drifts further than it must. Deterministic: the
// same rows always give the same map. Returns [{county, list, c, r, x, y}].
var BUBBLE_GAP = 2;
function layoutBubbles(items, max) {
  const n = items.length;
  const scale = n > 40 ? 0.62 : n > 24 ? 0.72 : n > 12 ? 0.85 : 1;
  const bs = items.map(b => ({ ...b, r: Math.max(10, radiusFor(b.list.length, max) * scale), x: b.c.cx, y: b.c.cy }));
  bs.sort((a, b) => String(a.county).localeCompare(String(b.county)));
  for (let it = 0; it < 240; it++) {
    let moved = false;
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i], b = bs[j];
      let dx = b.x - a.x, dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      const need = a.r + b.r + BUBBLE_GAP;
      if (d >= need) continue;
      if (d < 1e-6) { dx = 1; dy = (i % 2 ? 1 : -1) * 0.5; d = Math.hypot(dx, dy); }   // same point: a fixed nudge
      const push = (need - d) / d;
      const wa = b.r / (a.r + b.r), wb = a.r / (a.r + b.r);   // the smaller one moves more
      a.x -= dx * push * wa; a.y -= dy * push * wa;
      b.x += dx * push * wb; b.y += dy * push * wb;
      moved = true;
    }
    // A gentle pull home, weaker than any push, only while nothing overlaps it.
    if (!moved) break;
    bs.forEach(b => { b.x += (b.c.cx - b.x) * 0.02; b.y += (b.c.cy - b.y) * 0.02; });
  }
  // The pull can leave a sliver of overlap on the last step: resolve it
  // without any pull until no pair overlaps.
  for (let it = 0; it < 120; it++) {
    let moved = false;
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i], b = bs[j];
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-6, need = a.r + b.r + BUBBLE_GAP;
      if (d >= need) continue;
      const push = (need - d) / d / 2;
      a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
      moved = true;
    }
    if (!moved) break;
  }
  return bs;
}

function draw() {
  const canvas = $(CANVAS_ID);
  const svg = canvas && canvas.querySelector("svg");
  if (!svg) return;

  canvas.dataset.ledger = ledger;
  // Never draw from measurements taken while hidden - that is what put every
  // bubble on the origin. Defer instead; watchForVisibility() re-runs this
  // the moment the panel has real geometry.
  if (!centroidsOk && !computeCentroids(canvas)) { pendingDraw = true; return; }

  // Group the rows the list is currently showing, by county.
  const byCounty = new Map();
  rows.forEach(p => {
    if (!byCounty.has(p.county)) byCounty.set(p.county, []);
    byCounty.get(p.county).push(p);
  });

  svg.querySelectorAll("path[data-county]").forEach(path => {
    const name = path.dataset.county;
    path.classList.toggle("has-rows", byCounty.has(name));
    path.classList.toggle("sel", selectedCounty === name);
  });

  let layer = svg.querySelector(".cluster-layer");
  if (!layer) {
    layer = document.createElementNS(NS, "g");
    layer.setAttribute("class", "cluster-layer");
    svg.appendChild(layer);
  }

  // Zoomed into a county: individual pins instead of one summary bubble.
  // If the filters moved on and that county no longer has rows, fall back to
  // the statewide view rather than showing an empty magnified county.
  if (zoomCounty && !byCounty.has(zoomCounty)) { zoomOut(); return; }
  if (zoomCounty) { drawPins(svg, layer, byCounty.get(zoomCounty) || []); return; }
  if (canvas) canvas.classList.remove("zoomed");
  drawZipAreas(svg, null, null);
  renderStrip(null);
  setBackVisible(false);
  showPreviewHidden();

  // Every redraw replaces all the bubble nodes. For a mouse that is
  // invisible; for the keyboard it silently drops focus to the top of the
  // document, so activating a bubble would lose your place every time -
  // caught by the harness, which pressed Enter twice and found the second
  // press went nowhere. Remember the focused county and restore it below.
  const activeEl = document.activeElement;
  const refocusCounty = activeEl && activeEl.classList &&
    activeEl.classList.contains("cluster-bubble") ? activeEl.dataset.county : null;

  layer.innerHTML = "";

  const counts = Array.from(byCounty.values(), r => r.length);
  const max = counts.length ? Math.max(...counts) : 0;
  const bubbleBoxes = [];

  // Readable bubbles (investor sprint, owner 2026-11-12): statewide, dozens
  // of central Florida bubbles overlapped and their numbers were unreadable.
  // Bubbles are scaled down when many counties are drawn, then a collision
  // pass nudges overlapping ones apart; a bubble moved off its county keeps a
  // thin leader line to the county's centre. Every count stays exact and
  // every bubble stays its own county's control.
  const placed = layoutBubbles(Array.from(byCounty.entries())
    .map(([county, list]) => ({ county, list, c: centroids.get(county) }))
    .filter(b => b.c), max);
  const leaders = document.createElementNS(NS, "g");
  leaders.setAttribute("class", "bubble-leaders");
  leaders.setAttribute("aria-hidden", "true");
  layer.appendChild(leaders);

  // Biggest first so a small county's bubble is never buried under a large
  // neighbour's - later siblings paint on top in SVG.
  placed
    .sort((a, b) => b.list.length - a.list.length)
    .forEach(({ county, list, r, x, y, c: home }) => {
      const c = { cx: x, cy: y };
      const g = document.createElementNS(NS, "g");
      g.setAttribute("class", "cluster-bubble" + (selectedCounty === county ? " sel" : "") +
        (selectedCounty && selectedCounty !== county ? " dim" : ""));
      g.dataset.county = county;
      // A bubble is a control, so it has to behave like one for anyone not
      // using a mouse: focusable, announced, and operable from the keyboard.
      // An SVG <g> gets none of that for free - without this the map is a
      // mouse-only feature, which is the same gap the filter chips have.
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("aria-label",
        `${unitLabelOf(county)}, ${list.length} ${list.length === 1 ? "property" : "properties"}` +
        (selectedCounty === county ? " - selected, activate to clear" : " - activate to filter the list"));
      g.setAttribute("aria-pressed", selectedCounty === county ? "true" : "false");
      // Moved off its county by the collision pass: a leader to the county.
      // (Drawn in a layer under every bubble, so a line never crosses a number.)
      if (Math.hypot(x - home.cx, y - home.cy) > r * 0.6) {
        const lead = document.createElementNS(NS, "line");
        lead.setAttribute("class", "bubble-leader");
        lead.setAttribute("x1", home.cx); lead.setAttribute("y1", home.cy);
        lead.setAttribute("x2", x); lead.setAttribute("y2", y);
        lead.dataset.county = county;
        leaders.appendChild(lead);
        const dot = document.createElementNS(NS, "circle");
        dot.setAttribute("class", "bubble-anchor");
        dot.setAttribute("cx", home.cx); dot.setAttribute("cy", home.cy); dot.setAttribute("r", Math.max(1.5, r * 0.14));
        leaders.appendChild(dot);
        g.dataset.nudged = "1";
      }

      // Touch target (2026-10-24): a small bubble is well under 44px on a phone.
      // A transparent hit circle behind it guarantees a 44px target on screen,
      // sized from the SVG's current scale (viewBox units per rendered pixel).
      const vbW = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number)[2] || svg.clientWidth || 1;
      const unitsPerPx = vbW / Math.max(1, svg.clientWidth || vbW);
      // Never reaching over a neighbouring bubble, which would take its taps.
      const room = placed.reduce((m, o) => (o.county === county ? m : Math.min(m, Math.hypot(o.x - x, o.y - y) - o.r - 1)), Infinity);
      const hitR = Math.max(r, Math.min(22 * unitsPerPx, room));
      if (hitR > r) {
        const hit = document.createElementNS(NS, "circle");
        hit.setAttribute("class", "bubble-hit");
        hit.setAttribute("cx", c.cx);
        hit.setAttribute("cy", c.cy);
        hit.setAttribute("r", hitR);
        g.appendChild(hit);
      }
      const circle = document.createElementNS(NS, "circle");
      circle.setAttribute("cx", c.cx);
      circle.setAttribute("cy", c.cy);
      circle.setAttribute("r", r);
      g.appendChild(circle);

      const text = document.createElementNS(NS, "text");
      text.setAttribute("x", c.cx);
      text.setAttribute("y", c.cy);
      // The number always fits inside its bubble (a long count gets a smaller font).
      const digits = String(list.length).length;
      text.setAttribute("font-size", Math.min(Math.max(10, Math.min(24, r * 0.95)), (1.7 * r) / (0.62 * Math.max(1, digits))));
      text.textContent = list.length;
      g.appendChild(text);

      bubbleBoxes.push({ x1: c.cx - r, y1: c.cy - r, x2: c.cx + r, y2: c.cy + r });
      layer.appendChild(g);
    });

  // After the bubbles, so their positions can reserve space.
  drawCities(svg, cityTop, bubbleBoxes);

  if (refocusCounty) {
    const again = layer.querySelector(
      `.cluster-bubble[data-county="${window.CSS && CSS.escape ? CSS.escape(refocusCounty) : refocusCounty}"]`);
    if (again) again.focus({ preventScroll: true });
  }

  updateSummary(byCounty, max);
}

// ---------------------------------------------------------------------------
// county detail: pins, the card strip, and the preview card
// ---------------------------------------------------------------------------
// Pin geometry is divided by viewScale throughout. The viewBox shrinks as we
// zoom, so anything sized in user units would balloon on screen - a pin has
// to stay pin-sized however far in we are.
// Scale (2026-10-02): a county can hold tens of thousands of geocoded rows
// (Detroit Land Bank, Wayne MI: 30,000+). Drawing one SVG pin per row is not
// viable, so pins in view are CLUSTERED on a screen-space grid once there are
// more than PIN_CLUSTER_MIN of them: a cluster is one circle with its exact
// count; activating it zooms into its extent, where it splits again, until
// individual pins appear. Nothing is sampled or dropped - every row is in a
// cluster or a pin, and the selected property is always drawn as its own pin.
const PIN_CLUSTER_MIN = 250;
const CLUSTER_CELL_PX = 56;
let pinCache = { rows: null, county: null, len: -1, placed: [], pts: [], zipCounts: null };
let subZoomBox = null;   // a viewBox inside the zoomed county (after a cluster tap)
function projectedPins(list) {
  if (pinCache.rows === rows && pinCache.county === zoomCounty && pinCache.len === list.length) return pinCache;
  const placed = list.filter(hasPin);
  const pts = placed.map(p => projectLatLng(p.latitude, p.longitude));
  pinCache = { rows, county: zoomCounty, len: list.length, placed, pts, zipCounts: null };
  return pinCache;
}
function currentViewBox(svg) {
  const vb = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  return vb.length === 4 && vb.every(isFinite) ? { x: vb[0], y: vb[1], w: vb[2], h: vb[3] } : readHomeViewBox(svg);
}
function makePin(p, x, y, r) {
  const g = document.createElementNS(NS, "g");
  g.setAttribute("class", "map-pin" + (activeProp && activeProp.id === p.id ? " sel" : ""));
  g.dataset.pid = String(p.id);
  g.setAttribute("tabindex", "0");
  g.setAttribute("role", "button");
  g.setAttribute("aria-label", `${pinLabel(p)} - activate for details`);
  // A teardrop, drawn so its POINT is the coordinate - a circle centred on
  // the spot reads as "somewhere around here", which is the opposite of
  // what a geocoded parcel deserves.
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d",
    `M ${x} ${y} l ${-r * 0.72} ${-r * 1.25} a ${r} ${r} 0 1 1 ${r * 1.44} 0 Z`);
  g.appendChild(path);
  // Touch target (2026-11-10): the teardrop is ~14px across. A transparent
  // circle behind its head gives every pin a 44px target on screen (r is
  // 7 screen px in SVG units, so 22 px = r * 22 / 7). Not a path, so the
  // `.map-pin path` geometry the peek card keeps clear is unchanged.
  const hit = document.createElementNS(NS, "circle");
  hit.setAttribute("cx", x); hit.setAttribute("cy", y - r * 1.25);
  hit.setAttribute("r", r * 22 / 7);
  hit.setAttribute("class", "pin-hit");
  g.insertBefore(hit, path);
  const dot = document.createElementNS(NS, "circle");
  dot.setAttribute("cx", x); dot.setAttribute("cy", y - r * 1.25);
  dot.setAttribute("r", r * 0.32);
  dot.setAttribute("class", "pin-dot");
  g.appendChild(dot);
  // Phase 66: a halo ring under the SELECTED pin only.
  if (activeProp && activeProp.id === p.id) {
    const halo = document.createElementNS(NS, "circle");
    halo.setAttribute("cx", x); halo.setAttribute("cy", y - r * 1.25);
    halo.setAttribute("r", r * 2.1);
    halo.setAttribute("class", "pin-halo");
    g.insertBefore(halo, g.firstChild);
  }
  return g;
}
function drawPins(svg, layer, list) {
  svg.querySelectorAll("path[data-county]").forEach(path => {
    path.classList.toggle("zoom-focus", path.dataset.county === zoomCounty);
    path.classList.toggle("zoom-off", path.dataset.county !== zoomCounty);
  });

  const home = readHomeViewBox(svg);
  const upp = unitsPerPixel(svg);
  layer.innerHTML = "";
  const pc = projectedPins(list);
  const placed = pc.placed, pinPts = pc.pts;
  const r = 7 * upp;
  const vb = currentViewBox(svg);
  const m = 24 * upp;
  const inView = [];
  for (let i = 0; i < pinPts.length; i++) {
    const q = pinPts[i];
    if (q.x >= vb.x - m && q.x <= vb.x + vb.w + m && q.y >= vb.y - m && q.y <= vb.y + vb.h + m) inView.push(i);
  }
  // At the deepest zoom, pins that still share a cell are shown individually.
  const maxZoom = vb.w <= home.w / 1500;
  const clustered = inView.length > PIN_CLUSTER_MIN && !maxZoom;
  drawZipAreas(svg, zoomCounty, pinPts);

  const boxes = [];
  const activeIdx = activeProp ? placed.findIndex(p => p.id === activeProp.id) : -1;
  let clusterCount = 0, pinCount = 0;
  if (!clustered) {
    inView.forEach(i => {
      if (i === activeIdx) return;
      const q = pinPts[i];
      layer.appendChild(makePin(placed[i], q.x, q.y, r));
      boxes.push({ x1: q.x - r, y1: q.y - r * 2.4, x2: q.x + r, y2: q.y });
      pinCount++;
    });
  } else {
    const cell = CLUSTER_CELL_PX * upp;
    const cells = new Map();
    inView.forEach(i => {
      if (i === activeIdx) return;
      const q = pinPts[i];
      const key = Math.floor((q.x - vb.x) / cell) + "," + Math.floor((q.y - vb.y) / cell);
      let c = cells.get(key);
      if (!c) { c = { n: 0, sx: 0, sy: 0, x1: q.x, y1: q.y, x2: q.x, y2: q.y, first: i }; cells.set(key, c); }
      c.n++; c.sx += q.x; c.sy += q.y;
      if (q.x < c.x1) c.x1 = q.x; if (q.x > c.x2) c.x2 = q.x;
      if (q.y < c.y1) c.y1 = q.y; if (q.y > c.y2) c.y2 = q.y;
    });
    cells.forEach(c => {
      if (c.n === 1) {
        const q = pinPts[c.first];
        layer.appendChild(makePin(placed[c.first], q.x, q.y, r));
        boxes.push({ x1: q.x - r, y1: q.y - r * 2.4, x2: q.x + r, y2: q.y });
        pinCount++;
        return;
      }
      const cx = c.sx / c.n, cy = c.sy / c.n;
      const cr = (11 + 5 * Math.log10(c.n)) * upp;
      const g = document.createElementNS(NS, "g");
      g.setAttribute("class", "pin-cluster");
      g.dataset.box = [c.x1, c.y1, c.x2, c.y2].join(",");
      g.dataset.count = String(c.n);
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute("aria-label", `${c.n} properties here - activate to zoom in`);
      const circle = document.createElementNS(NS, "circle");
      circle.setAttribute("cx", cx); circle.setAttribute("cy", cy); circle.setAttribute("r", cr);
      g.appendChild(circle);
      const text = document.createElementNS(NS, "text");
      text.setAttribute("x", cx); text.setAttribute("y", cy);
      text.setAttribute("font-size", Math.max(10, Math.min(15, cr / upp * 0.8)) * upp);
      text.textContent = c.n.toLocaleString("en-US");
      g.appendChild(text);
      layer.appendChild(g);
      boxes.push({ x1: cx - cr, y1: cy - cr, x2: cx + cr, y2: cy + cr });
      clusterCount++;
    });
  }
  // The selected property is always its own pin, on top.
  if (activeIdx >= 0) {
    const q = pinPts[activeIdx];
    layer.appendChild(makePin(placed[activeIdx], q.x, q.y, r));
    pinCount++;
  }
  drawCities(svg, cities && cities[zoomCounty], boxes);

  const canvas = $(CANVAS_ID);
  if (canvas) {
    canvas.classList.add("zoomed");
    canvas.dataset.pinMode = clustered ? "clusters" : "pins";
    canvas.dataset.pinNodes = String(pinCount);
    canvas.dataset.clusterNodes = String(clusterCount);
    canvas.dataset.pinsInView = String(inView.length);
  }
  // Zooming destroys the bubble that was just activated. For a mouse that is
  // invisible; for the keyboard it drops focus to the top of the document, so
  // the county you just opened becomes unreachable without tabbing back
  // through the whole page. Hand focus to the back control instead - it is
  // the one thing every zoomed view has, and :focus-visible keeps a mouse
  // user from seeing a ring they did not ask for.
  const hadFocus = document.activeElement;
  const cameFromBubble = hadFocus && hadFocus.classList &&
    hadFocus.classList.contains("cluster-bubble");
  // The county tooltip is a statewide affordance. Clicking a bubble leaves it
  // on screen (the pointer never moves, so no mousemove fires to clear it),
  // where it sits over the county you just zoomed into.
  const tip = $("clusterTip");
  if (tip) tip.classList.remove("show");
  setBackVisible(true);
  if (cameFromBubble || hadFocus === document.body) {
    const back = $("exploreZoomOut");
    if (back) back.focus({ preventScroll: true });
  }
  renderStrip(list, placed.length);
  updateSummary(new Map([[zoomCounty, list]]));
  applyPendingSelect();
}

// Phase 66: app.js's "Show on the Map page" (showOnMap) asks for a property
// to be selected once the map has zoomed into its county and drawn its
// pins/strip. The request arrives (tdw:mapselect, plus the
// window.__tdwMapSelectPid stash for the same module-load-order reason
// tdw:maprendered has __tdwMapLastRender) before the zoom animation and
// the redraw it triggers, so it is parked here and consumed by drawPins()
// - the one place that knows the strip and pins now exist. Ignored if the
// row is not in the zoomed county's list (filtered out, or the county
// select rejected the value); a stale request never selects a wrong row.
let pendingSelectPid = null;
function applyPendingSelect() {
  if (pendingSelectPid == null) return;
  const p = propById(pendingSelectPid);
  if (!p || p.county !== zoomCounty) return;
  pendingSelectPid = null;
  showPreview(p);
}
window.addEventListener("tdw:mapselect", e => {
  pendingSelectPid = e.detail && e.detail.pid != null ? String(e.detail.pid) : null;
  window.__tdwMapSelectPid = null;
});
if (window.__tdwMapSelectPid != null) { pendingSelectPid = String(window.__tdwMapSelectPid); window.__tdwMapSelectPid = null; }

function pinLabel(p) {
  const a = (p.address || "").trim();
  if (a && !/^parcel\b/i.test(a)) return a;
  if (p.certificate_no) return "Certificate #" + p.certificate_no;
  return "Parcel " + (p.parcel || "unknown");
}

// The strip is built here rather than in index.html so the whole county-detail
// view stays inside this module - app.js and the page markup know nothing
// about it, same as the rest of the explore view.
// Phase 67: the strip and the preview live in the side panel (#mapSideBody,
// see index.html's Phase 67 note) when the page has one, so the map stage
// keeps its full height and the list reads as the panel's property list.
// The old placement (inside .explore-map / the canvas) is the fallback so
// nothing breaks if the markup ever lacks the panel.
function sideHost() {
  return $("mapSideBody") || document.querySelector(".explore-map");
}
// The element that contains BOTH the stage and the side panel - delegated
// strip/preview listeners and the pin<->card lookups scope to it, since the
// strip and the pins now live in different columns of the workspace.
function workspaceEl() {
  return $("mapWorkspace") || document.querySelector(".explore-map");
}
function stripEl() {
  const host = sideHost();
  if (!host) return null;
  let strip = $("exploreStrip");
  if (!strip) {
    strip = document.createElement("div");
    strip.id = "exploreStrip";
    strip.className = "explore-strip";
    strip.hidden = true;
    const anchor = host.querySelector(".explore-map-note") || host.querySelector(".explore-map-foot");
    host.insertBefore(strip, anchor || null);
  }
  return strip;
}

// Scale (2026-10-02): the strip lists STRIP_PAGE cards at a time with the
// true total and a "Show next" control - a 30,000-row county never builds
// 30,000 buttons. The selected property is always within the listed page.
const STRIP_PAGE = 100;
let stripLimit = { key: null, n: STRIP_PAGE };
let lastStrip = { list: null, placed: 0 };
function renderStrip(list, placedCount) {
  const strip = stripEl();
  if (!strip) return;
  lastStrip = { list, placed: placedCount || 0 };
  if (!list) { strip.hidden = true; strip.innerHTML = ""; return; }
  const key = zoomCounty + "|" + list.length;
  if (stripLimit.key !== key) stripLimit = { key, n: STRIP_PAGE };
  if (activeProp) {
    const idx = list.findIndex(p => p.id === activeProp.id);
    if (idx >= stripLimit.n) stripLimit.n = Math.ceil((idx + 1) / STRIP_PAGE) * STRIP_PAGE;
  }
  const shownN = Math.min(stripLimit.n, list.length);
  const page = shownN < list.length ? list.slice(0, shownN) : list;

  const missing = list.length - (placedCount || 0);
  // Say plainly how many could not be placed. Showing 8 pins for a county of
  // 241 properties without saying so would read as "this county has 8".
  const note = !placedCount
    ? `<p class="strip-note">None of these ${list.length} have mapped coordinates yet — pick one below.</p>`
    : missing
      ? `<p class="strip-note"><b>${placedCount}</b> of ${list.length} are mapped. The rest are listed here.</p>`
      : `<p class="strip-note">All ${list.length} mapped.</p>`;

  const more = shownN < list.length
    ? `<button class="strip-more" type="button" data-act="strip-more">Show next ${Math.min(STRIP_PAGE, list.length - shownN).toLocaleString("en-US")} · ${shownN.toLocaleString("en-US")} of ${list.length.toLocaleString("en-US")} listed</button>`
    : "";
  strip.dataset.listed = String(shownN);
  strip.dataset.total = String(list.length);
  strip.innerHTML = note + '<div class="strip-rail">' + page.map(p => `
    <button class="strip-card${hasPin(p) ? " mapped" : ""}${activeProp && activeProp.id === p.id ? " sel" : ""}"
            type="button" data-pid="${escAttr(p.id)}">
      <span class="strip-title">${escHtml(pinLabel(p))}</span>
      <span class="strip-sub">${escHtml(stripSubText(p))}</span>
      <span class="strip-bid">${bidText(p)}</span>
      ${hasPin(p) ? '<span class="strip-flag" aria-label="on the map">◉</span>' : ""}
    </button>`).join("") + more + "</div>";
  strip.hidden = false;
}

// Phase 67: one quiet line under each strip card - ledger word and the one
// date that matters - so the list in the side panel can be scanned without
// opening each preview. Wording matches the cards' own kicker (app.js).
function stripSubText(p) {
  const f = facts(p);
  if (f) return f.kicker;
  if (p.source === "certificate") return "Certificate" + (p.expiration_date ? " · expires " + p.expiration_date : "");
  // A Texas "laft" row is struck-off / future-sale inventory (LGBS), never
  // Florida's statutory fixed-price list - same rule as app.js's kickerParts().
  if (p.source === "laft") return p.state === "TX" ? "Struck-off inventory" : "Lands Available · over the counter";
  return "Auction" + (p.sale_date ? " · sale " + p.sale_date : " · not scheduled");
}
// app.js hands over previewFacts() with each render (see absorb()); this is
// the one place explore.js reads a property's labels from, so the honest
// wording (value-year labels, "Not published", flood states) is defined in
// app.js exactly once. Null when the payload predates Phase 67.
function facts(p) {
  return typeof previewFacts === "function" ? previewFacts(p) : null;
}

function bidText(p) {
  // 2026-10-05: always with its label (app.js amountShort) - an Available
  // opening bid is never a bare figure that reads as the price.
  if (typeof amountShort === "function") { const a = amountShort(p); return escHtml(`${a.label}: ${a.text}`); }
  const n = Number(p.bid);
  return p.bid !== null && p.bid !== undefined && n > 0 ? fmtShort(n) : "Not published";
}

function escHtml(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const escAttr = escHtml;

// ---------------------------------------------------------------------------
// The map peek card (2026-10-29)
// ---------------------------------------------------------------------------
// One compact card for all three basemaps (outline pins, strip cards,
// showOnMap, and the Google / MapTiler pins through tdw:pinselect). It holds
// a picture (never blank), the ledger, the stamp, the address, at most three
// facts and one way in ("Open property") beside the Watchlist button. Every
// word comes from app.js over the tdw:maprendered payload (previewFacts,
// cardStamp, propertyVisual, bidListBtnHtml); a fact with no value is left
// out - the full property page owns the honest gap lists. Parcel, case,
// source, coordinates, flood and the "More" list live on that page.
//
// Where it sits: over the map STAGE on every width (bottom-left on desktop,
// so the side panel's property list stays on screen; a fixed-height sheet
// on a phone). It never covers the selected pin: once laid out it publishes
// the stage area it covers (window.__tdwPreviewInset, and `inset` on
// tdw:mapselection), the outline map flips the card or nudges its viewBox,
// and the satellite maps pad their camera (satellite-map.js).
const PEEK_PHONE_MQ = "(max-width:1023px)";
const ZERO_INSET = { top: 0, right: 0, bottom: 0, left: 0 };
const PEEK_QUIET_STAMPS = new Set(["scheduled", "soon", "today", "unscheduled", "noresult"]);
let peekSeq = 0;
let previewNudge = null;   // temporary viewBox offset (SVG units) the open card asked for
function isPhone() { return !!(window.matchMedia && window.matchMedia(PEEK_PHONE_MQ).matches); }
function reducedMotion() { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches); }
function stageEl() { return document.querySelector("#mapStage .explore-map-stage"); }
function previewHost() {
  return stageEl() || sideHost() || $(CANVAS_ID);
}
function previewEl() {
  const host = previewHost();
  if (!host) return null;
  let card = $("explorePreview");
  if (card && card.parentNode !== host) host.appendChild(card);
  if (!card) {
    card = document.createElement("div");
    card.id = "explorePreview";
    card.className = "explore-preview mp";
    card.hidden = true;
    card.setAttribute("role", "dialog");
    host.appendChild(card);
    let swallowClick = false;
    card.addEventListener("click", e => {
      if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); return; }
      if (e.target.closest("[data-act='close']")) { showPreview(null); return; }
      if (e.target.closest("[data-act='streetview']")) { if (activeProp) openStreetView(activeProp); return; }
      const step = e.target.closest("[data-act='prev'],[data-act='next']");
      if (step) { stepPreview(step.dataset.act === "next" ? 1 : -1, e.detail === 0); return; }
      if (e.target.closest("a")) return;
      // The button or the picture: one tap to the full property page. The
      // Watchlist button (data-action="bidlist") is left to app.js's own
      // document-level handler - no stopPropagation here.
      if (e.target.closest("[data-act='open']") && activeProp && openDetail) openDetail(activeProp);
    }, true);
    card.addEventListener("keydown", e => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      if (e.target.closest && e.target.closest("input,select,textarea")) return;
      if (stepPreview(e.key === "ArrowRight" ? 1 : -1, true)) e.preventDefault();
    });
    // A provider snapshot that fails to load removes itself (app.js); the
    // card puts the county locator in its place, so the picture is never blank.
    card.addEventListener("tdw:visualfailed", () => {
      setTimeout(() => {
        const media = card.querySelector(".mp-media");
        if (!media || !activeProp || media.querySelector(".pv-visual")) return;
        media.insertAdjacentHTML("afterbegin", locatorHtml(activeProp));
        if (typeof hydrateVisuals === "function") hydrateVisuals(media);
      }, 0);
    });
    bindPeekSwipe(card, () => { swallowClick = true; setTimeout(() => { swallowClick = false; }, 400); });
    watchPeekCredit(card);
  }
  return card;
}

// Phone: drag the sheet down past 56px to close it; less snaps back.
function bindPeekSwipe(card, onDragged) {
  let y0 = null, dy = 0, pid = null;
  card.addEventListener("pointerdown", e => {
    if (!isPhone() || card.hidden || (e.button !== undefined && e.button > 0)) return;
    if (e.target.closest && e.target.closest("button,a,input,select,textarea,summary")) return;
    y0 = e.clientY; dy = 0; pid = e.pointerId;
    card.classList.add("dragging");
    try { card.setPointerCapture(pid); } catch { /* synthetic events */ }
  });
  card.addEventListener("pointermove", e => {
    if (y0 == null || e.pointerId !== pid) return;
    dy = Math.max(0, e.clientY - y0);
    card.style.transform = dy ? `translateY(${dy}px)` : "";
  });
  const end = () => {
    if (y0 == null) return;
    y0 = null;
    card.classList.remove("dragging");
    card.style.transform = "";
    if (dy > 8 && onDragged) onDragged();
    if (dy > 56) showPreview(null);
    dy = 0;
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);
}

// The parcel-outline credit (app.js boundaryCreditHtml) lands after the
// picture. On the card it is kept visible as one line under the actions,
// with the full credit in its title - never hidden (its conditions need it).
function watchPeekCredit(card) {
  if (typeof MutationObserver !== "function") return;
  new MutationObserver(() => {
    const media = card.querySelector(".mp-media");
    const body = card.querySelector(".mp-body");
    if (!media || !body) return;
    const fresh = media.querySelector(":scope > [data-pb-credit]");
    if (!fresh) return;
    body.querySelectorAll(":scope > [data-pb-credit]").forEach(n => n.remove());
    fresh.classList.add("mp-credit");
    fresh.title = (fresh.textContent || "").replace(/\s+/g, " ").trim();
    body.appendChild(fresh);
  }).observe(card, { childList: true, subtree: true });
}

// The picture when the row has no stored photo, live aerial or provider
// snapshot: the county on the app's own basemap. "Pinned in" only when the
// row has coordinates - never a position the row does not have.
function locatorHtml(p) {
  const unit = unitWordFromApp || UNIT_WORD;
  return `<div class="pv-visual mp-locator" data-imagery="locator"><span class="minimap minimap-county" data-county="${escAttr(p.county)}" data-frame="state" aria-hidden="true"></span><span class="mp-locator-text">${hasPin(p) ? "Pinned in " : "Listed in "}${escHtml(p.county)} ${escHtml(unit)}</span></div>`;
}

// At most three facts, each only when it has a value: the amount under its
// own label (previewFacts.bidLabel - an opening or minimum bid is never
// "Price"), the status, then the county value or the identifier.
function peekFacts(p, f) {
  if (!f) {
    const a = typeof amountShort === "function" ? amountShort(p) : null;
    return a && a.text ? [{ label: a.label, value: a.text, cls: "bid" + (/\$/.test(a.text) ? "" : " text"), title: a.label }] : [];
  }
  const out = [];
  // Whole dollars like the cards beside it ("$8,000", not "$8,000.00"); a
  // figure with real cents keeps them.
  const bidShown = typeof f.bid === "string" ? f.bid.replace(/^(\$[\d,]+)\.00$/, "$1") : f.bid;
  if (f.bid) out.push({ label: f.bidLabel, value: bidShown, cls: "bid" + (/\$/.test(f.bid) ? "" : " text"), title: f.bidNote || (bidShown !== f.bid ? "Exact amount " + f.bid : ""), note: !!f.bidNote });
  if (f.phase) out.push({ label: "Status", value: f.phase, cls: "status " + (f.phaseCls || "") });
  if (f.value) out.push({ label: f.valueLabel || "Value on file", value: f.value, cls: "value", title: f.valueLabel || "" });
  else if (f.parcel) out.push({ label: f.parcelLabel, value: f.parcel, cls: "id" });
  return out.slice(0, 3);
}
// Available rows: how to acquire, only when a verified path is on file.
function peekAcquire(p, f) {
  if (!f || p.source !== "laft" || !Array.isArray(f.more)) return "";
  const m = f.more.find(x => x && x[0] === "How to acquire");
  if (!m || !m[1] || /^Not yet verified/.test(m[1])) return "";
  return `<p class="mp-acq" title="${escAttr(m[1])}"><span>How to acquire</span> ${escHtml(m[1])}</p>`;
}
function peekPager(p) {
  const list = lastStrip.list;
  if (!list || list.length < 2) return "";
  const i = list.findIndex(x => x.id === p.id);
  if (i < 0) return "";
  return `<div class="mp-pager" role="group" aria-label="Step through this ${escAttr((unitWordFromApp || UNIT_WORD).toLowerCase())}'s properties">` +
    `<button type="button" data-act="prev" aria-label="Previous property"${i === 0 ? " disabled" : ""}>‹</button>` +
    `<span class="mp-pager-pos">${(i + 1).toLocaleString("en-US")} of ${list.length.toLocaleString("en-US")}</span>` +
    `<button type="button" data-act="next" aria-label="Next property"${i === list.length - 1 ? " disabled" : ""}>›</button></div>`;
}
function stepPreview(dir, keyboard) {
  const list = lastStrip.list;
  if (!list || !activeProp) return false;
  const i = list.findIndex(x => x.id === activeProp.id);
  const next = i < 0 ? null : list[i + dir];
  if (!next) return false;
  showPreview(next, { keyboard: !!keyboard, focusSel: keyboard ? (dir > 0 ? "[data-act='next']" : "[data-act='prev']") : null });
  return true;
}

// Side-effect free: builds the card's markup from the row and nothing else.
// A tdw:maprendered re-render refreshes the Watchlist button through
// refreshPeekWatch(); it never re-announces the selection or moves a map.
function renderPeek(card, p) {
  const f = facts(p);
  const st = typeof cardStamp === "function" ? cardStamp(p) : null;
  const vis = typeof propertyVisual === "function" ? propertyVisual(p, "pv-visual") : "";
  const picture = vis || locatorHtml(p);
  const type = f && f.type ? f.type : "";
  const showStamp = st && !PEEK_QUIET_STAMPS.has(st.key);
  const factsHtml = peekFacts(p, f).map(x =>
    `<div class="mp-fact ${escAttr(x.cls || "")}"><dt${x.title ? ` title="${escAttr(x.title)}"` : ""}>${escHtml(x.label)}${x.note ? ' <span class="mp-note" aria-hidden="true">ⓘ</span>' : ""}</dt><dd>${escHtml(x.value)}</dd></div>`).join("");
  const pager = peekPager(p);
  const head = showStamp || pager ? `<div class="mp-head${showStamp ? "" : " no-stamp"}">${showStamp ? `<span class="pc-stamp mp-stamp ${escAttr(st.cls)}" title="${escAttr(st.title || "")}">${escHtml(st.label)}</span>` : "<span></span>"}${pager}</div>` : "";
  const title = pinLabel(p);
  card.setAttribute("aria-label", "Property preview: " + title);
  card.innerHTML = `
    <article class="mp-inner" data-ledger="${escAttr(p.source)}">
      <div class="mp-media" data-act="open" role="button" tabindex="-1" aria-hidden="true">${picture}${type ? `<span class="mp-ledger">${escHtml(type)}</span>` : ""}</div>
      <button class="preview-close" type="button" data-act="close" aria-label="Close preview">✕</button>
      <div class="mp-body">
        ${head}
        ${type ? `<span class="sr-only">${escHtml(type)}.</span>` : ""}
        <p class="preview-title" title="${escAttr(title)}">${escHtml(title)}</p>
        <p class="preview-sub">${escHtml(f ? f.where : `${p.county} ${unitWordFromApp || UNIT_WORD}`)}</p>
        ${factsHtml ? `<dl class="mp-facts">${factsHtml}</dl>` : ""}
        ${peekAcquire(p, f)}
        <div class="mp-actions">
          <button class="preview-open" type="button" data-act="open">Open property <span aria-hidden="true">→</span></button>
          <span class="mp-watch">${typeof watchBtn === "function" ? watchBtn(p) : ""}</span>
          ${streetViewAllowed(p) ? '<button class="mp-sv" type="button" data-act="streetview" title="Google Street View near this point (admins only)">Street View</button>' : ""}
        </div>
      </div>
    </article>`;
}
function refreshPeekWatch() {
  const card = $("explorePreview");
  if (!card || card.hidden || !activeProp || typeof watchBtn !== "function") return;
  const slot = card.querySelector(".mp-watch");
  if (slot) slot.innerHTML = watchBtn(activeProp);
}

function hidePeek(card) {
  if (card) {
    card.hidden = true;
    card.classList.remove("mp-right", "mp-top", "dragging", "expanded");
    card.style.transform = "";
    card.style.removeProperty("--mp-lift");
  }
  const stage = stageEl();
  if (stage) stage.classList.remove("mp-open");
  window.__tdwPreviewInset = Object.assign({}, ZERO_INSET);
}

// Short phones (375x667, 360x640): the stage (56-58vh, min 320px) runs
// under the fixed ledger bar, and the card is pinned to the STAGE's bottom
// edge - so its Open property / Watchlist buttons sat under the bar. The
// card is lifted by exactly how far the stage runs under the bar at this
// scroll position (--mp-lift, read by explore.css), re-measured on scroll
// and resize while it is open, 0 on desktop (merged-work review,
// 2026-11-02). The page itself is never scrolled.
function navBottomHeight() {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-bottom-h"));
  return isFinite(v) && v > 0 ? v : 0;
}
function liftPeekAboveBar(card) {
  card = card || $("explorePreview");
  const stage = stageEl();
  if (!card || !stage) return 0;
  let lift = 0;
  if (isPhone() && !card.hidden) {
    const s = stage.getBoundingClientRect();
    const limit = window.innerHeight - navBottomHeight();
    lift = Math.max(0, Math.round(s.bottom - limit));
    // Never lift the card off the top of the stage: at worst it fills it.
    lift = Math.min(lift, Math.max(0, Math.round(s.height - card.offsetHeight - 8)));
  }
  if (lift) card.style.setProperty("--mp-lift", lift + "px");
  else card.style.removeProperty("--mp-lift");
  return lift;
}
let liftWatching = false;
function onPeekViewportMove() {
  const card = $("explorePreview");
  if (!card || card.hidden || !activeProp) return;
  const before = card.style.getPropertyValue("--mp-lift");
  liftPeekAboveBar(card);
  if (card.style.getPropertyValue("--mp-lift") !== before) window.__tdwPreviewInset = computeInset(card);
}
function watchPeekViewport() {
  if (liftWatching) return;
  liftWatching = true;
  window.addEventListener("scroll", onPeekViewportMove, { passive: true });
  window.addEventListener("resize", onPeekViewportMove);
}

// ---------------------------------------------------------------------------
// Google Street View, ADMINS ONLY (2026-11-10). The button is drawn only for
// an admin (window.__tdwIsAdmin === true, set by app.js once it knows the
// account), only with a googleMapsApiKey, and only for a row with its own
// coordinates. The panorama opens over the map stage; map-3d.js loads Google
// only on that click. Customers never see the button and never cause a
// request to Google from it.
// ---------------------------------------------------------------------------
let svHandle = null;
// Google refused Street View for this key earlier in this session (no billing
// on its Cloud project): the button is not offered again until a new session,
// because every attempt also puts Google's error overlay on the Google basemap.
const SV_REFUSED_KEY = "tdw_sv_refused_v1";
function streetViewRefused() { try { return sessionStorage.getItem(SV_REFUSED_KEY) === "1"; } catch { return false; } }
function streetViewAllowed(p) {
  const k = (window.TDW_CONFIG || {}).googleMapsApiKey;
  return !streetViewRefused() && window.__tdwIsAdmin === true && typeof k === "string" && k.trim() !== "" && !!p && hasPin(p);
}
let svOpener = null;
// restoreFocus: the panel's own close button or Escape hands focus back to
// what opened it (the peek card's Street View button), never to <body>.
function closeStreetView(restoreFocus) {
  const panel = $("mapStreetView");
  if (svHandle) { try { svHandle.destroy(); } catch { /* gone */ } svHandle = null; }
  const hadFocus = panel && panel.contains(document.activeElement);
  if (panel) panel.remove();
  const opener = svOpener;
  svOpener = null;
  if ((restoreFocus || hadFocus) && opener && opener.isConnected) { try { opener.focus({ preventScroll: true }); } catch { /* gone */ } }
}
// Phone: the stage runs under the fixed ledger bar, so the panel is bounded
// by the stage's visible bottom (the same measure liftPeekAboveBar() uses).
function fitStreetView(panel) {
  const stage = stageEl();
  if (!panel || !stage) return;
  if (!isPhone()) { panel.style.removeProperty("max-height"); return; }
  const s = stage.getBoundingClientRect();
  const bottom = Math.min(s.bottom, window.innerHeight - navBottomHeight());
  const top = panel.getBoundingClientRect().top || s.top;
  const h = Math.floor(bottom - top - 8);
  if (h > 0) panel.style.maxHeight = h + "px";
}
async function openStreetView(p) {
  if (!streetViewAllowed(p)) return;
  const opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.querySelector("#explorePreview .mp-sv");
  closeStreetView();
  svOpener = opener;
  const stage = stageEl();
  if (!stage) return;
  const panel = document.createElement("div");
  panel.id = "mapStreetView";
  panel.className = "map-sv";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Street View near " + pinLabel(p));
  panel.innerHTML = `<div class="map-sv-head"><b>Street View</b><span>Google · near ${escHtml(pinLabel(p))}</span>` +
    `<button type="button" class="map-sv-close" aria-label="Close Street View">✕</button></div>` +
    `<div class="map-sv-pano"><p class="map-sv-msg">Loading Street View…</p></div>` +
    `<p class="map-sv-note">Google's imagery of the street near the recorded point. It does not show the parcel's boundary, its current condition or who owns it.</p>`;
  stage.appendChild(panel);
  fitStreetView(panel);
  const pid = p.id;
  panel.querySelector(".map-sv-close").addEventListener("click", () => closeStreetView(true));
  panel.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); closeStreetView(true); } });
  panel.querySelector(".map-sv-close").focus({ preventScroll: true });
  let res;
  try {
    const m = await import("./map-3d.js");
    res = await m.mountStreetView(panel.querySelector(".map-sv-pano"), { lat: p.latitude, lng: p.longitude, onRefused: () => {
      try { sessionStorage.setItem(SV_REFUSED_KEY, "1"); } catch { /* private mode: this page only */ }
      if (svHandle) { try { svHandle.destroy(); } catch { /* gone */ } svHandle = null; }
      const host = panel.querySelector(".map-sv-pano");
      if (host) host.innerHTML = `<p class="map-sv-msg">Google refused Street View for this key: billing is not enabled on its Google Cloud project. Street View stays off for this session. If the Google basemap now shows an error notice, reload the page; the MapTiler map is not affected.</p>`;
      document.querySelectorAll("#explorePreview .mp-sv").forEach(b => b.remove());
    } });
  } catch { res = { status: "error" }; }
  if (!panel.isConnected || !activeProp || activeProp.id !== pid) { if (res && res.destroy) res.destroy(); return; }
  svHandle = res;
  const msg = { no_imagery: "Google has no Street View imagery within 50 m of this point.",
    error: "Street View could not load. Check your connection and try again.",
    unconfigured: "Street View needs a Google Maps key in config.js.",
    not_admin: "Street View is available to administrators only." }[res && res.status];
  if (msg) panel.querySelector(".map-sv-pano").innerHTML = `<p class="map-sv-msg">${escHtml(msg)}</p>`;
}

function showPreview(p, opts) {
  const prev = activeProp;
  if (!p || !prev || prev.id !== p.id) closeStreetView();
  activeProp = p;
  const card = previewEl();
  if (!card) return;
  if (!p) {
    peekSeq++;
    hidePeek(card);
    back.pop("map-preview");
    restoreNudge();
    draw();
    announceSelection(null);
    return;
  }
  if (!prev) back.push("map-preview", () => showPreview(null));
  renderPeek(card, p);
  card.classList.remove("mp-right", "mp-top", "dragging");
  card.style.transform = "";
  card.hidden = false;
  card.dataset.pid = String(p.id);
  liftPeekAboveBar(card);
  watchPeekViewport();
  const stage = stageEl();
  if (stage) stage.classList.add("mp-open");
  if (typeof hydrateVisuals === "function") hydrateVisuals(card);
  draw();
  syncSelection();
  // Focus moves into the card only for a keyboard selection; a pointer
  // selection never steals focus (or scrolls the page).
  if (opts && opts.keyboard) {
    const target = (opts.focusSel && card.querySelector(`${opts.focusSel}:not([disabled])`)) || card.querySelector(".preview-open");
    if (target) target.focus({ preventScroll: true });
  }
  // Measure once laid out, keep the pin clear of the card, then tell the
  // other basemaps (with the covered area) - in that order.
  const token = ++peekSeq;
  requestAnimationFrame(() => {
    if (token !== peekSeq || activeProp !== p || card.hidden) return;
    keepPinClear(card, p);
    window.__tdwPreviewInset = computeInset(card);
    announceSelection(p, false);
  });
}

// The stage area the card covers, as padding the satellite maps apply.
function computeInset(card) {
  const stage = stageEl();
  if (!stage || !card || card.hidden) return Object.assign({}, ZERO_INSET);
  const s = stage.getBoundingClientRect(), c = card.getBoundingClientRect();
  const out = Object.assign({}, ZERO_INSET);
  if (!s.width || !c.width) return out;
  if (isPhone()) out.bottom = Math.max(0, Math.round(s.bottom - c.top + 16));
  else if (card.classList.contains("mp-top")) out.top = Math.max(0, Math.round(c.bottom - s.top + 16));
  else if (card.classList.contains("mp-right")) out.right = Math.max(0, Math.round(s.right - c.left + 24));
  else out.left = Math.max(0, Math.round(c.right - s.left + 24));
  return out;
}

// Outline map only: the selected pin must not sit under (or within 24px of)
// the card. Desktop first moves the CARD (bottom-right, then top-right) so
// the reader's view does not move; a phone sheet, or a desktop pin no corner
// clears, nudges the viewBox instead - a temporary offset, undone when the
// card closes, never a new county / cluster zoom box.
function selectedPinRect() {
  const canvas = $(CANVAS_ID);
  if (!canvas || canvas.hidden || !activeProp) return null;
  const g = canvas.querySelector(`.map-pin.sel[data-pid="${cssEscape(String(activeProp.id))}"]`);
  const shape = g && g.querySelector("path");
  const r = shape && shape.getBoundingClientRect();
  return r && r.width ? r : null;
}
function rectsNear(a, b, m) {
  return !(a.right + m < b.left || a.left - m > b.right || a.bottom + m < b.top || a.top - m > b.bottom);
}
function keepPinClear(card, p) {
  if (!zoomCounty || !hasPin(p)) return;
  const pin = selectedPinRect();
  if (!pin) return;
  const stage = stageEl();
  if (!stage) return;
  if (!rectsNear(pin, card.getBoundingClientRect(), 24)) return;
  if (!isPhone()) {
    card.classList.add("mp-right");
    if (!rectsNear(pin, card.getBoundingClientRect(), 24)) return;
    card.classList.remove("mp-right");
    card.classList.add("mp-top");
    if (!rectsNear(pin, card.getBoundingClientRect(), 24)) return;
    card.classList.remove("mp-top");
  }
  const s = stage.getBoundingClientRect(), c = card.getBoundingClientRect();
  const px = pin.left + pin.width / 2, py = pin.top + pin.height / 2;
  let dx = 0, dy = 0;
  if (isPhone()) dy = py - (s.top + (c.top - s.top) / 2);
  else dx = px - (c.right + (s.right - c.right) / 2);
  nudgeOutline(dx, dy);
}
function nudgeOutline(dxPx, dyPx) {
  const canvas = $(CANVAS_ID);
  const svg = canvas && canvas.querySelector("svg");
  if (!svg || (!dxPx && !dyPx)) return;
  const upp = unitsPerPixel(svg);
  const vb = currentViewBox(svg);
  const dx = dxPx * upp, dy = dyPx * upp;
  previewNudge = { dx: (previewNudge ? previewNudge.dx : 0) + dx, dy: (previewNudge ? previewNudge.dy : 0) + dy, county: zoomCounty };
  animateViewBox(svg, { x: vb.x + dx, y: vb.y + dy, w: vb.w, h: vb.h }, () => draw());
}
function restoreNudge() {
  const n = previewNudge;
  previewNudge = null;
  if (!n || n.county !== zoomCounty || !zoomCounty) return;
  const canvas = $(CANVAS_ID);
  const svg = canvas && canvas.querySelector("svg");
  if (!svg) return;
  const vb = currentViewBox(svg);
  animateViewBox(svg, { x: vb.x - n.dx, y: vb.y - n.dy, w: vb.w, h: vb.h }, () => draw());
}

// Phase 67: the one selection, told to the other basemaps. satellite-map.js
// listens for this to mark its own marker for the same property and, when
// it is the active basemap, to bring it into the part of the stage the card
// leaves clear (`inset`). `focus` asks for a closer look even on a
// re-selection. pid null = cleared.
function announceSelection(p, focus) {
  const inset = p ? Object.assign({}, ZERO_INSET, window.__tdwPreviewInset || {}) : Object.assign({}, ZERO_INSET);
  const detail = p
    ? { pid: String(p.id), county: p.county, lat: hasPin(p) ? p.latitude : null, lng: hasPin(p) ? p.longitude : null, focus: !!focus, inset }
    : { pid: null, county: null, lat: null, lng: null, focus: false, inset };
  window.__tdwMapSelection = detail;
  window.dispatchEvent(new CustomEvent("tdw:mapselection", { detail }));
}
// ...and the reverse: a pin tapped on Google/MapTiler selects here, so all
// three basemaps share the one card instead of each opening its own popup.
window.addEventListener("tdw:pinselect", e => {
  const pid = e.detail && e.detail.pid;
  if (pid == null) return;
  const p = propById(pid);
  if (!p) return;
  if (activeProp && String(activeProp.id) === String(pid)) { announceSelection(p, true); return; }
  showPreview(p, { keyboard: !!(e.detail && e.detail.keyboard) });
});
// A tap on empty Google / MapTiler map closes the card, as the outline does.
window.addEventListener("tdw:mapbackgroundtap", () => { if (activeProp) showPreview(null); });

// Phase 65: one property, three views - the pin on the map, its card in the
// strip, the card over the map. draw() already rebuilds pins and the strip
// with `.sel` on the active one; this brings the selected strip card into
// view by scrolling the strip's OWN scroller only (the horizontal rail on a
// phone, the side panel on desktop) - never the page, so the map does not
// jump under the header - and lifts the selected pin above its neighbours.
function syncSelection() {
  const map = workspaceEl();
  if (!map) return;
  const id = activeProp ? String(activeProp.id) : null;
  if (!id) return;
  const card = map.querySelector(`.strip-card[data-pid="${cssEscape(id)}"]`);
  if (card) scrollStripTo(card);
  const pin = map.querySelector(`.map-pin[data-pid="${cssEscape(id)}"]`);
  if (pin && pin.parentNode) pin.parentNode.appendChild(pin);
}
function scrollStripTo(card) {
  const behavior = reducedMotion() ? "auto" : "smooth";
  const rail = card.closest(".strip-rail");
  const c = card.getBoundingClientRect();
  if (rail && getComputedStyle(rail).flexDirection === "row") {
    if (rail.scrollWidth <= rail.clientWidth) return;
    const r = rail.getBoundingClientRect();
    const left = rail.scrollLeft + (c.left - r.left) - (rail.clientWidth - c.width) / 2;
    rail.scrollTo({ left: Math.max(0, left), behavior });
    return;
  }
  const sc = $("mapSideBody");
  if (!sc || sc.scrollHeight <= sc.clientHeight + 1) return;
  const s = sc.getBoundingClientRect();
  if (c.top >= s.top && c.bottom <= s.bottom) return;
  sc.scrollTo({ top: Math.max(0, sc.scrollTop + (c.top - s.top) - sc.clientHeight / 3), behavior });
}

// Phase 65: hover linkage between the strip and the pins, in both directions.
// `.hover` is a class rather than :hover because the two elements live in
// different subtrees (an SVG <g> and a <button>) and only one of them can
// actually be under the pointer.
function setHoverLink(id) {
  const map = workspaceEl();
  if (!map) return;
  map.querySelectorAll(".strip-card.hover, .map-pin.hover").forEach(el => el.classList.remove("hover"));
  if (!id) return;
  const sel = `[data-pid="${cssEscape(String(id))}"]`;
  map.querySelectorAll(`.strip-card${sel}, .map-pin${sel}`).forEach(el => el.classList.add("hover"));
}

function setBackVisible(on) {
  const map = $(CANVAS_ID);
  if (!map) return;
  let btn = $("exploreZoomOut");
  if (!btn) {
    btn = document.createElement("button");
    btn.id = "exploreZoomOut";
    btn.className = "explore-zoom-out";
    btn.type = "button";
    btn.addEventListener("click", () => (subZoomBox ? zoomBackToCounty() : zoomOut()));
    map.appendChild(btn);
  }
  btn.textContent = subZoomBox && zoomCounty ? `← All of ${zoomCounty}` : "← All counties";
  btn.hidden = !on;
}

// Phase 63: Escape should close exactly one layer, same as the hardware/
// Android Back button already does (see back.push()'s own comment near its
// definition - "the preview closes before the zoom because it was opened
// later"). Both keydown listeners below used to check zoomCounty only and
// call zoomOut() directly, which pops BOTH "map-preview" and "map-county" at
// once - so dismissing a preview card with Escape unexpectedly snapped all
// the way out to the statewide view instead of just closing the card.
function handleEscapeToExitTopLayer(e) {
  if (e.key !== "Escape") return false;
  if (activeProp) { e.preventDefault(); showPreview(null); return true; }
  if (subZoomBox) { e.preventDefault(); zoomBackToCounty(); return true; }
  if (zoomCounty) { e.preventDefault(); zoomOut(); return true; }
  return false;
}

function zoomOut() {
  const wasFiltered = selectedCounty;
  subZoomBox = null;
  back.pop("map-subzoom");
  zoomCounty = null;
  activeProp = null;
  back.pop("map-preview");
  back.pop("map-county");
  showPreviewHidden();
  const canvas = $(CANVAS_ID);
  const svg = canvas && canvas.querySelector("svg");
  if (svg) {
    svg.querySelectorAll("path[data-county]").forEach(p => {
      p.classList.remove("zoom-focus", "zoom-off");
    });
    animateViewBox(svg, readHomeViewBox(svg), () => draw());
  }
  // Zooming out is also "show me everything again" - leaving the list pinned
  // to one county while the map shows the whole state is the kind of quiet
  // mismatch this view exists to avoid.
  if (wasFiltered) applyCounty(wasFiltered); else draw();
}

function showPreviewHidden() {
  const card = $("explorePreview");
  if (card && !card.hidden) peekSeq++;
  hidePeek(card);
  // The zoom that came through here set its own viewBox; a card's nudge no
  // longer applies to it.
  previewNudge = null;
  // Phase 67: the other basemaps must drop their highlight too (zoomOut()
  // and a statewide redraw both come through here with activeProp cleared).
  if (!activeProp && window.__tdwMapSelection && window.__tdwMapSelection.pid != null) announceSelection(null);
}

// The counties in view, most first. This is the part of the map's job that
// bubbles are genuinely bad at: a 12-property county and an 8-property one
// are circles of almost the same size, and nothing on the map tells you
// which of the eight you are looking at is the biggest. A list does that in
// one glance, and it doubles as a keyboard-reachable way to pick a county -
// the bubbles are pointer targets sized by data, which is a poor tap target
// when the count is 1.
function renderCountyRail(byCounty) {
  const rail = $("exploreMapRail");
  if (!rail) return;

  // Zoomed into a county the rail would just be that one county, and the
  // strip of property cards below the map is already the better list.
  if (zoomCounty || !byCounty.size) {
    rail.hidden = true;
    rail.innerHTML = "";
    return;
  }

  const entries = [...byCounty.entries()]
    .map(([county, list]) => ({ county, n: list.length }))
    .sort((a, b) => b.n - a.n || a.county.localeCompare(b.county));
  const max = entries[0].n;

  rail.hidden = false;
  rail.innerHTML =
    '<div class="rail-head">Counties in view</div>' +
    '<ol class="rail-list">' +
    entries.map(e => `
      <li>
        <button class="rail-row${e.county === selectedCounty ? " on" : ""}" type="button"
                data-county="${escAttr(e.county)}">
          <span class="rail-name">${escHtml(e.county)}</span>
          <span class="rail-n">${e.n}</span>
          <span class="rail-bar" style="--w:${Math.round((e.n / max) * 100)}%"></span>
        </button>
      </li>`).join("") +
    '</ol>';

  rail.querySelectorAll(".rail-row").forEach(btn => {
    btn.addEventListener("click", () => applyCounty(btn.dataset.county));
  });
}

// Everything drawn in user units - city names, pins, the strip - is sized
// from the map's rendered size at draw time. Switching List -> Map, opening
// the county rail, or just resizing the window all change that size, and
// nothing redrew, so the map kept whatever scale it happened to be built
// at. One observer, debounced, fixes all three at once.
let resizeTimer = null;
function watchCanvasResize() {
  const canvas = $(CANVAS_ID);
  if (!canvas || !window.ResizeObserver || canvas.dataset.resizeWatched) return;
  canvas.dataset.resizeWatched = "1";
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    // Long enough that a drag-resize doesn't redraw on every frame, short
    // enough that letting go feels immediate.
    resizeTimer = setTimeout(() => { if (rows && rows.length) draw(); }, 120);
  }).observe(canvas);
}

function updateSummary(byCounty) {
  renderCountyRail(byCounty);
  const titleEl = document.querySelector(".explore-map-title");
  if (titleEl) titleEl.textContent = zoomCounty ? unitLabelOf(zoomCounty) : "Where these are";
  const countEl = $("exploreMapCount");
  if (countEl) {
    const inCounty = zoomCounty ? (byCounty.get(zoomCounty) || []).length : 0;
    countEl.innerHTML = zoomCounty
      ? `<b>${inCounty}</b> ${inCounty === 1 ? "property" : "properties"}`
      : byCounty.size
        ? `<b>${rows.length}</b> shown across <b>${byCounty.size}</b> ${byCounty.size === 1 ? UNIT_WORD.toLowerCase() : (UNIT_WORD === "Parish" ? "parishes" : "counties")}`
        : "Nothing matches the current filters";
  }
  const resetBtn = $("exploreMapReset");
  if (resetBtn) resetBtn.hidden = !selectedCounty;
  // The standing footnote describes the statewide bubbles. Zoomed in there
  // are no bubbles - there are pins at real coordinates - so leaving it up
  // would be describing the wrong map.
  const note = document.querySelector(".explore-map-note");
  if (note) {
    note.textContent = zoomCounty
      ? "Pins are the geocoded parcel locations we hold. Properties without coordinates are listed above but not pinned."
      : "Bubbles are county totals of the records that match your filters, listings, auctions and liens together when All ledgers is selected. They are not exact parcel locations, and records without coordinates are counted here but not pinned.";
  }
  const hint = $("exploreMapHint");
  if (hint) {
    hint.textContent = zoomCounty
      ? "Tap a pin or a card below for details"
      : selectedCounty
        ? `Filtered to ${selectedCounty} - tap it again to clear`
        : "Tap a county to zoom in and filter the list to it";
  }
  renderBubbleLegend(byCounty);
}

// A key for what the bubbles actually mean, built from the real counts on
// screen right now rather than a fixed set of made-up sample sizes - this
// map has no fixed scale (a 3-county filtered view and the full statewide
// list both range MIN_R..MAX_R), so a static legend would describe the
// wrong range as often as the right one. Mirrors radiusFor()'s own sqrt
// scaling (area, not radius, should track county size) at a fixed small/
// large swatch size, since the legend sits outside the map's own SVG
// viewBox and has no shared scale with it to draw from directly. Hidden
// once zoomed into a county: pins replace bubbles there, and a pin isn't
// sized by count.
function renderBubbleLegend(byCounty) {
  const el = $("exploreMapLegend");
  if (!el) return;
  if (zoomCounty || !byCounty.size) { el.hidden = true; return; }
  const counts = Array.from(byCounty.values(), list => list.length);
  const max = Math.max(...counts), min = Math.min(...counts);
  const DOT_MIN = 7, DOT_MAX = 19;
  const dot = n => max <= 0 ? DOT_MIN : Math.round(DOT_MIN + (DOT_MAX - DOT_MIN) * Math.sqrt(n / max));
  const steps = min === max ? [max] : [min, max];
  el.hidden = false;
  el.innerHTML =
    '<span class="map-legend-label">Bubble size = matching records in that county</span>' +
    steps.map(n => `
      <span class="map-legend-item">
        <i class="map-legend-dot" style="--d:${dot(n)}px"></i>${n}
      </span>`).join("");
}

// ---------------------------------------------------------------------------
// interaction
// ---------------------------------------------------------------------------
// Clicking a bubble drives the Map page's OWN county select (#mapCountySelect,
// built by app.js's buildMapCountySelect()) rather than this module keeping a
// second, independent idea of "which county is picked." Dispatching a change
// event on it runs app.js's own listener, which updates mapFilter.county and
// re-dispatches tdw:maprendered - same round trip the toolbar itself takes.
function applyCounty(county) {
  const select = $("mapCountySelect");
  if (!select) return;
  const next = selectedCounty === county ? "ALL" : county;
  // A county with no rows in this ledger isn't in the dropdown; ignore rather
  // than setting a value the select will reject and silently keep as-is.
  if (next !== "ALL" && !Array.from(select.options).some(o => o.value === next)) return;
  select.value = next;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  selectedCounty = next === "ALL" ? null : next;
  // Filtering to a county and zooming into it are one gesture, not two:
  // picking a county on a map should take you there.
  if (next === "ALL") { if (zoomCounty) zoomTo(null); else draw(); }
  else zoomTo(next);
}

function bindMapInteraction() {
  const canvas = $(CANVAS_ID);
  if (!canvas) return;
  const tip = $("clusterTip");

  // Enter/Space on a focused bubble does what a click does. Space is
  // preventDefault'd or the page scrolls out from under the selection.
  canvas.addEventListener("keydown", e => {
    // stopPropagation once handled here: canvas is a descendant of the
    // .explore-map panel bindStrip() also listens on below, and without
    // this an Escape that closed the preview here would keep bubbling and
    // get handled AGAIN by that outer listener - which would then see
    // zoomCounty still set and immediately zoom out too, right back to the
    // same one-Escape-does-both bug this split was meant to fix.
    if (handleEscapeToExitTopLayer(e)) { e.stopPropagation(); return; }
    if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
    const pin = e.target.closest && e.target.closest(".map-pin");
    if (pin) { e.preventDefault(); showPreview(propById(pin.dataset.pid), { keyboard: true }); return; }
    const cluster = e.target.closest && e.target.closest(".pin-cluster");
    if (cluster) { e.preventDefault(); zoomIntoCluster(cluster.dataset.box); return; }
    const bubble = e.target.closest && e.target.closest(".cluster-bubble");
    if (!bubble) return;
    e.preventDefault();
    applyCounty(bubble.dataset.county);
  });

  canvas.addEventListener("click", e => {
    // The preview card and the back control are children of the canvas so they
    // can be positioned over the map. That puts their clicks through this
    // handler too, and the "tap empty space to dismiss" branch below was
    // closing the card the moment you pressed a button inside it.
    if (e.target.closest("#explorePreview") || e.target.closest("#exploreZoomOut")) return;
    const pin = e.target.closest(".map-pin");
    if (pin) { showPreview(propById(pin.dataset.pid)); return; }
    const cluster = e.target.closest(".pin-cluster");
    if (cluster) { zoomIntoCluster(cluster.dataset.box); return; }
    const bubble = e.target.closest(".cluster-bubble");
    if (bubble) { applyCounty(bubble.dataset.county); return; }
    // Zoomed in, a tap on empty space dismisses the preview rather than
    // re-filtering to the county you are already inside.
    if (zoomCounty) { if (activeProp) showPreview(null); return; }
    const path = e.target.closest("path[data-county]");
    // Tapping the county shape itself works too, but only where there's
    // something to filter to - otherwise it reads as a dead tap.
    if (path && rows.some(p => p.county === path.dataset.county)) applyCounty(path.dataset.county);
  });

  canvas.addEventListener("mousemove", e => {
    if (zoomCounty) {
      if (tip) tip.classList.remove("show");
      // Phase 65: pointer over a pin lights up that property's strip card.
      const pin = e.target.closest && e.target.closest(".map-pin");
      setHoverLink(pin ? pin.dataset.pid : null);
      return;
    }
    const bubble = e.target.closest(".cluster-bubble");
    if (!bubble || !tip) { if (tip) tip.classList.remove("show"); return; }
    const county = bubble.dataset.county;
    const list = rows.filter(p => p.county === county);
    const bids = list.map(p => Number(p.bid)).filter(n => n > 0);
    const range = bids.length
      ? (bids.length === 1 ? fmtShort(bids[0]) : `${fmtShort(Math.min(...bids))} - ${fmtShort(Math.max(...bids))}`)
      : "no published amount";
    tip.innerHTML = `<b>${unitLabelOf(county)}</b><span>${list.length} ${list.length === 1 ? "property" : "properties"} - ${bids.length ? `listed amounts ${range} (bids / listed figures, not purchase prices)` : range}</span>`;
    const box = canvas.getBoundingClientRect();
    // Flip the tooltip to the left of the cursor near the right edge so it
    // can't run off the panel.
    const x = e.clientX - box.left, y = e.clientY - box.top;
    tip.style.left = (x > box.width - 220 ? Math.max(4, x - 216) : x + 14) + "px";
    tip.style.top = Math.max(4, y - 12) + "px";
    tip.classList.add("show");
  });

  canvas.addEventListener("mouseleave", () => {
    if (tip) tip.classList.remove("show");
    setHoverLink(null);
  });
}

function propById(id) {
  return rows.find(p => String(p.id) === String(id)) || null;
}

// Delegated on the panel, because the strip is rebuilt on every draw.
function bindStrip() {
  const map = workspaceEl();
  if (!map) return;
  // Escape from anywhere in the panel - a strip card, the preview, the back
  // button - is the way out of a county without reaching for the mouse.
  map.addEventListener("keydown", e => { handleEscapeToExitTopLayer(e); });
  map.addEventListener("click", e => {
    if (e.target.closest(".strip-more")) {
      stripLimit.n += STRIP_PAGE;
      renderStrip(lastStrip.list, lastStrip.placed);
      return;
    }
    const card = e.target.closest(".strip-card");
    if (!card) return;
    const p = propById(card.dataset.pid);
    if (!p) return;
    // e.detail 0: Enter / Space on the card, not a pointer.
    showPreview(activeProp && activeProp.id === p.id ? null : p, { keyboard: e.detail === 0 });
  });
  // Phase 65: pointer over a strip card lights up that property's pin (and
  // vice versa - see the canvas mousemove handler in bindMapInteraction).
  // Delegated for the same reason the click is: the strip is rebuilt on
  // every draw. Keyboard focus gets the same link so tabbing the rail
  // shows where each card sits on the map.
  const linkFrom = e => {
    const card = e.target.closest && e.target.closest(".strip-card");
    setHoverLink(card ? card.dataset.pid : null);
  };
  map.addEventListener("mouseover", e => { if (e.target.closest && e.target.closest("#exploreStrip")) linkFrom(e); });
  map.addEventListener("mouseout", e => {
    const strip = e.target.closest && e.target.closest("#exploreStrip");
    if (strip && !(e.relatedTarget && strip.contains(e.relatedTarget))) setHoverLink(null);
  });
  map.addEventListener("focusin", e => { if (e.target.closest && e.target.closest("#exploreStrip")) linkFrom(e); });
  map.addEventListener("focusout", e => { if (e.target.closest && e.target.closest("#exploreStrip")) setHoverLink(null); });
}

function bindReset() {
  const btn = $("exploreMapReset");
  if (!btn) return;
  btn.addEventListener("click", () => { if (selectedCounty) applyCounty(selectedCounty); });
}

// ---------------------------------------------------------------------------
// wiring
// ---------------------------------------------------------------------------
// Phase 67: app.js also passes its label/visual helpers over the same
// event, so the preview renders with the cards' own honest wording and the
// same photo -> satellite still -> county context -> placeholder imagery.
let previewFacts = null;
let amountShort = null;
let propertyVisual = null;
let hydrateVisuals = null;
// Map peek card: the List cards' own stamp and Watchlist button.
let cardStamp = null;
let watchBtn = null;
let isWatched = null;
let unitWordFromApp = null;

function absorb(detail) {
  const d = detail || {};
  rows = Array.isArray(d.rows) ? d.rows : [];
  ledger = d.ledger || ledger;
  openDetail = d.openDetail || openDetail;
  previewFacts = d.previewFacts || previewFacts;
  amountShort = d.amountShort || amountShort;
  propertyVisual = d.propertyVisual || propertyVisual;
  hydrateVisuals = d.hydrateVisuals || hydrateVisuals;
  cardStamp = d.cardStamp || cardStamp;
  watchBtn = d.watchBtn || watchBtn;
  isWatched = d.isWatched || isWatched;
  unitWordFromApp = d.unitWord || unitWordFromApp;
  // A re-render never re-announces the selection or moves a map: the open
  // card keeps its row (re-read from the new rows) and only its Watchlist
  // button is refreshed; a row the new filters dropped closes the card.
  // Audit F28 (2026-11-02): app.js dispatches tdw:maprendered on every List
  // render. While the Map page is hidden nothing here can be measured or
  // seen, and the strip alone cost up to 1.5 s per List action in a large
  // county - so the payload is kept and drawn when the page is next shown
  // (showPage("map") re-dispatches; the ResizeObserver above catches the
  // display flip as well). Only the open card's Watchlist button is
  // refreshed now; a row the new filters dropped is closed when drawn.
  // The basemap SVG is still fetched now (ensureMap is a one-time fetch,
  // not a draw): it used to arrive during the first hidden absorb, and the
  // first VISIBLE absorb relies on it being there to zoom to the county
  // ("Show on the Map page" from a cold start found no SVG yet and never
  // zoomed - ensureMap's own load-time draw() does not resync the county).
  const pageMap = document.getElementById("pageMap");
  if (pageMap && pageMap.hidden) {
    ensureMap();
    if (activeProp) { const still = propById(activeProp.id); if (still) { activeProp = still; refreshPeekWatch(); } }
    pendingAbsorb = d;
    return;
  }
  pendingAbsorb = null;
  // The Map page's own county select (#mapCountySelect) is the source of
  // truth for "am I filtered to one county" - the user can change it from the
  // dropdown itself or by clicking a bubble (applyCounty drives the same
  // select), and the bubbles have to reflect whichever one moved it.
  ensureMap();
  const select = $("mapCountySelect");
  selectedCounty = select && select.value !== "ALL" ? select.value : null;
  if (activeProp) {
    const still = propById(activeProp.id);
    if (still) { activeProp = still; refreshPeekWatch(); }
    // The county moved on under the open card (Brevard -> Bay from the
    // dropdown): close the card WITHOUT a draw() - zoomTo() below redraws
    // for the new county. Before the resync above ran first, showPreview(
    // null)'s draw() still saw zoomCounty = Brevard with no Brevard rows,
    // called zoomOut() -> applyCounty(selectedCounty = Brevard) which
    // TOGGLED the select to All Counties, and its second history.back()
    // raced the route: the pick landed on "#/map" / ALL (merged-work
    // review, 2026-11-02).
    else if (zoomCounty !== selectedCounty) { activeProp = null; back.pop("map-preview"); showPreviewHidden(); }
    else showPreview(null);
  }
  // The county can also change straight from the dropdown (the Filters
  // panel), not just by tapping a bubble. computeMapRows() in app.js already
  // narrows `rows` to that one county whenever mapFilter.county isn't "ALL"
  // (see its own comment), so a non-null selectedCounty always means exactly
  // one county's worth of rows here - there's no legitimate "statewide, but
  // also filtered to one county" state to preserve. Previously this only
  // re-synced when zoomCounty was ALREADY truthy, so picking a county from
  // the dropdown while still zoomed OUT left zoomCounty stuck at null:
  // draw() (and drawPins()) kept drawing one lone summary bubble instead of
  // that county's real pins, and updateSummary()/renderBubbleLegend() kept
  // showing the statewide title, "Bubble size" legend, and "not exact parcel
  // locations" note for what Google/MapTiler (which compute their own zoomed
  // state independently from selectedCounty, not from this zoomCounty) were
  // already correctly rendering as a zoomed-in, real-coordinate pin - a
  // three-basemaps-disagree bug Marc reported from the MapTiler view
  // (screenshot: "Where these are" / "1 shown across 1 county" / "Bubble
  // size..." copy sitting above a single real pin already flown in on
  // Highlands County). Comparing the two directly, with no zoomCounty
  // truthiness check, keeps all three basemaps and the shared summary text
  // in sync however the county was chosen - and still self-corrects safely
  // if a county somehow isn't in the SVG, since zoomTo() itself falls back
  // zoomCounty to null when countyViewBox() can't find a box for it.
  if (svgLoaded && zoomCounty !== selectedCounty) { zoomTo(selectedCounty); return; }
  if (svgLoaded) draw();
}

window.addEventListener("tdw:maprendered", e => absorb(e.detail));

bindMapInteraction();
bindReset();
bindStrip();
watchForVisibility();

// Pick up a render that already happened before this module finished loading
// (see the header note) - without this the map would stay empty until the
// next filter change.
if (window.__tdwMapLastRender) absorb(window.__tdwMapLastRender);
