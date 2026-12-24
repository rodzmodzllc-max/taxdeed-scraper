// ============================================================================
// Satellite/terrain basemaps for the Map page - OPTIONAL second/third views,
// toggled against explore.js's own same-origin outline map via
// #mapStyleToggle (see index.html/tx.html's "Where these are" card head).
//
// WHY THIS EXISTS (Phase 55):
// Phase 54 rebuilt Map into its own page but kept the honest same-origin
// outline map from Phase 53 - deliberately, since only ~2% of rows are
// geocoded and a third-party tile provider would leak which parcels a
// signed-in user is browsing to that provider (see explore.js's own header
// comment). Marc watched a screen recording of the (then still pre-Phase-54)
// live site and asked for "the actual 3d map like the mockup" - a real
// satellite/terrain basemap, Google-Maps-style. That's a genuine trade-off,
// not a styling gap: it needs a third party. Asked directly, Marc chose
// "real satellite/terrain WITH A TOGGLE to our current style map" - both
// views, switchable, neither one replacing the other. See CLAUDE.md's Phase
// 55 section for the full exchange.
//
// PHASE 56: MAPBOX -> GOOGLE MAPS
// Marc then got a real Google Maps API key and, asked directly, chose to
// switch providers outright - this file briefly supported Google only.
//
// PHASE 57: BOTH PROVIDERS, USER'S CHOICE
// After seeing Google Maps working live, Marc asked to have Mapbox back too
// - "as a backup, or even just a map toggle to have all three options" - and
// sent his Mapbox token back. So the toggle became three-way: the same-
// origin outline map (default, no third party), Google, and Mapbox - each
// independent, each off/inert until its own key/token is present, neither
// one replacing the other.
//
// PHASE 60: MAPBOX -> MAPTILER
// The Mapbox token Marc provided kept getting flagged by GitHub's push-
// protection secret scanner as a "Mapbox Secret Access Token," and Mapbox's
// dashboard requires a payment method on file to create a fresh, narrowly-
// scoped replacement token - a real paywall, not just friction. Rather than
// have Marc hand over a card for a bonus third map view, this file now uses
// MapTiler instead of Mapbox: a free tier that needs no payment method at
// all (5,000 map sessions/month, confirmed via MapTiler's own pricing page),
// using MapLibre GL JS - an open-source fork of Mapbox GL JS with the same
// API - so the provider swap below is close to a 1:1 rename rather than a
// rewrite. This file now owns two provider implementations side by side
// rather than picking one; see the "GOOGLE PROVIDER" and "MAPTILER
// PROVIDER" sections below. Kept as one file rather than split into three
// because the two providers share most of their surrounding logic (county
// grouping, centroids, zoomed-vs-statewide detection, the toolbar contract)
// and a single toggle dispatch is simpler to reason about than cross-module
// wiring for what's still, at heart, one feature with two swappable
// backends.
//
// PHASE 61: SEPARATE CANVASES PER PROVIDER (bug fix)
// Phases 56/57/60 had Google and the GL-based provider (Mapbox, then
// MapTiler) share ONE DOM node (#satelliteMapCanvas), on the theory that
// "never both at once - only the active one is un-hidden" (see explore.css's
// old comment) was enough. It wasn't: each provider's ensure*Map() claims
// that shared node by wiping it with canvas.innerHTML = "" the FIRST time
// it initializes, then never touches it again (ensure*Map() early-returns
// once that provider's own loadState is "ready"). So whichever provider is
// activated SECOND wipes out the first provider's live map/markers when it
// takes the node over - and because the first provider's ensure*Map() never
// re-runs, clicking back to it just calls its render*() against a map
// object whose container div no longer has that map's content, or was
// deleted from under it. This was never caught because tests/config.js
// ships neither key (see the test file's own comment on that block), so
// the suite only ever exercises the "not configured" path for both
// providers - each stays "idle", so the fixture never triggers the actual
// hand-off. It surfaced only once Marc had BOTH a real Google key and a
// real MapTiler key live at once and clicked both buttons in one session
// (Phase 60's own header already flagged that the "both configured, tiles
// really render" path was never live-verified in the sandbox - this is
// exactly the gap that note was warning about).
// Fix: give each provider its own permanent canvas
// (#satelliteMapCanvasGoogle / #satelliteMapCanvasMaptiler) instead of
// sharing one - switching styles now only ever toggles which of the two
// (already-initialized, independent) DOM nodes is hidden, the same way the
// outline map and the satellite group have always coexisted. Neither
// provider's ensure*Map() needs to reclaim anything from the other anymore.
//
// WHY A SEPARATE MODULE, not code inside explore.js:
// Same reasoning explore.js's own header gives for being separate from
// app.js - this draws a second, independent view of the same data, so it
// takes app.js's data over the same one-way event explore.js already
// listens for (window.addEventListener("tdw:maprendered", ...) -> { rows,
// ledger, openDetail }) rather than reaching into explore.js's internals.
// The two modules don't know about each other; #mapStyleToggle's own click
// handlers (bound in this file) just show one canvas and hide the other.
//
// WHY EACH PROVIDER IS OFF BY DEFAULT AND SAFE WHEN UNCONFIGURED:
// Google needs an API key (window.TDW_CONFIG.googleMapsApiKey) and MapTiler
// needs an API key (window.TDW_CONFIG.maptilerKey) - each only Marc can
// obtain/manage, see config.js's comments. This file never injects either
// provider's loader script or fetches a single tile for a provider unless
// BOTH (a) that provider's key is non-empty AND (b) the user has actually
// clicked that provider's button at least once. Clicking a provider's
// button with no key just swaps in a plain-language setup message naming
// that provider - no different from any other empty state in this app, and
// it never touches the other provider's state.
//
// WHAT'S DELIBERATELY THE SAME AS THE OUTLINE MAP, AND WHY:
// Statewide, each provider draws one bubble per county (sized by count,
// coloured by the active ledger pill - same palette as .cluster-bubble,
// reused via CSS custom properties rather than a second hard-coded one).
// Clicking a bubble sets #mapCountySelect to that county exactly the way
// explore.js's own applyCounty() does (set .value, dispatch a bubbling
// "change") - all three maps share the same toolbar and the same filter,
// they just draw it different ways. Once a single county is selected, rows
// narrows to that county alone (computeMapRows() in app.js already does
// this - see its own comment), and the active provider switches from
// bubbles to real geocoded pins for that county and flies the camera in -
// the same statewide-bubbles / zoomed-pins split explore.js's
// draw()/drawPins() use, for the same honesty reason (a pin is a claim of a
// real coordinate; a bubble is a count).
// ============================================================================

const $ = id => document.getElementById(id);
// Phase 61: each provider gets its own permanent canvas - see this file's
// header note on why sharing one node between two map libraries was buggy.
const GOOGLE_CANVAS_ID = "satelliteMapCanvasGoogle";
const MAPTILER_CANVAS_ID = "satelliteMapCanvasMaptiler";
// Roughly centers each state in frame at a zoom that shows the whole thing
// without excess ocean/neighbor-state padding. Not derived from data (there's
// no "centroid of all counties" reason to prefer over a plain eyeballed
// state center) - just a sane initial camera, same spirit as the outline
// map's own fixed viewBox. Shared by both providers; Google and MapTiler
// each convert the [lng, lat] tuple into their own center-object shape.
const STATEWIDE_VIEW = {
  FL: { center: [-81.6, 28.1], zoom: 5.6 },
  TX: { center: [-99.3, 31.4], zoom: 5.1 },
  LA: { center: [-91.9, 31.0], zoom: 6.2 },
  MI: { center: [-86.42, 44.94], zoom: 6.0 },
  WY: { center: [-107.56, 43.0], zoom: 6.1 },
  SC: { center: [-80.95, 33.62], zoom: 6.7 },
  CO: { center: [-105.55, 39.0], zoom: 6.1 },
  WI: { center: [-89.85, 44.78], zoom: 6.1 },
  MO: { center: [-92.43, 38.3], zoom: 6.0 },
  OK: { center: [-98.72, 35.31], zoom: 6.0 },
  PA: { center: [-77.61, 41.0], zoom: 6.3 },
  MN: { center: [-93.37, 46.44], zoom: 5.7 },
  TN: { center: [-85.98, 35.83], zoom: 6.0 },
  AZ: { center: [-111.93, 34.17], zoom: 5.9 },
  AL: { center: [-86.68, 32.62], zoom: 6.0 }
};

// Same derivation as app.js/explore.js: the page's state, accepted only if
// STATEWIDE_VIEW above has a camera for it (and county-centroids.json a
// block - see loadCentroids). A state without both is not drawn over
// Florida's; the page falls back to FL only so it still loads.
const PAGE_STATE = (() => {
  const wanted = document.body.dataset.state;
  return wanted && Object.prototype.hasOwnProperty.call(STATEWIDE_VIEW, wanted) ? wanted : "FL";
})();

let rows = [];
let ledger = "all";
let openDetail = null;
let lastRender = null;   // the latest tdw:maprendered payload

let activeStyle = "outline"; // "outline" | "google" | "maptiler" - which canvas shows

function googleMapsApiKey() {
  const k = (window.TDW_CONFIG || {}).googleMapsApiKey;
  return typeof k === "string" ? k.trim() : "";
}

function maptilerKey() {
  const k = (window.TDW_CONFIG || {}).maptilerKey;
  return typeof k === "string" ? k.trim() : "";
}

// ---------------------------------------------------------------------------
// style toggle - three-way: outline (default, no third party) / google / maptiler
// ---------------------------------------------------------------------------
function bindStyleToggle() {
  const outlineBtn = $("mapStyleOutline");
  const googleBtn = $("mapStyleGoogle");
  const maptilerBtn = $("mapStyleMaptiler");
  if (!outlineBtn) return;
  outlineBtn.addEventListener("click", () => setStyle("outline"));
  if (googleBtn) googleBtn.addEventListener("click", () => setStyle("google"));
  if (maptilerBtn) maptilerBtn.addEventListener("click", () => setStyle("maptiler"));
  applyViewer();
}

// Customer basemaps (owner 2026-11-03): customers get Outline and MapTiler,
// with MapTiler opened first when its key is configured; the Google button
// is shown to admins only until the Google key's permits are changed after
// launch. app.js sets window.__tdwIsAdmin and fires tdw:viewer once it knows
// the account; until then the Google button stays hidden (fails closed).
// Visibility only - the map shows the same rows either way.
let viewerApplied = null;
function googleAllowed() { return window.__tdwIsAdmin === true; }
function applyViewer() {
  const known = typeof window.__tdwIsAdmin === "boolean";
  const admin = googleAllowed();
  const googleBtn = $("mapStyleGoogle");
  if (googleBtn) googleBtn.hidden = !admin;
  if (!admin && activeStyle === "google") setStyle(maptilerKey() ? "maptiler" : "outline");
  // Pick the customer's first basemap once, when the viewer becomes known.
  if (known && viewerApplied === null) {
    viewerApplied = admin ? "admin" : "customer";
    if (!admin && maptilerKey() && activeStyle === "outline") setStyle("maptiler");
  }
}
window.addEventListener("tdw:viewer", applyViewer);

function setStyle(style) {
  if (style === "google" && !googleAllowed()) return;
  if (style === activeStyle) return;
  activeStyle = style;
  const outlineBtn = $("mapStyleOutline");
  const googleBtn = $("mapStyleGoogle");
  const maptilerBtn = $("mapStyleMaptiler");
  const outlineCanvas = $("exploreMapCanvas");
  const googleCanvas = $(GOOGLE_CANVAS_ID);
  const maptilerCanvas = $(MAPTILER_CANVAS_ID);
  if (outlineBtn) outlineBtn.classList.toggle("on", style === "outline");
  if (googleBtn) googleBtn.classList.toggle("on", style === "google");
  if (maptilerBtn) maptilerBtn.classList.toggle("on", style === "maptiler");
  if (outlineCanvas) outlineCanvas.hidden = style !== "outline";
  // Phase 61: each provider owns its own canvas now, so switching styles is
  // just independent show/hide per node - no shared element to hand off.
  if (googleCanvas) googleCanvas.hidden = style !== "google";
  if (maptilerCanvas) maptilerCanvas.hidden = style !== "maptiler";
  // The outline map's own centroids/geometry stay correct while hidden (see
  // this file's header note on why - explore.js only measures once and
  // caches it), so nothing needs to be told to redraw on switching back to it.
  if (style === "google") {
    ensureGoogleMap();
    if (googleState.map && window.google && window.google.maps && window.google.maps.event) {
      requestAnimationFrame(() => window.google.maps.event.trigger(googleState.map, "resize"));
    }
    renderGoogle({ move: true });
  } else if (style === "maptiler") {
    ensureMaptilerMap();
    if (maptilerState.map) requestAnimationFrame(() => maptilerState.map.resize());
    renderMaptiler({ move: true });
  }
  syncImageryToggle();
  renderParcelCredit();
}

function setupMessage(canvasId, html) {
  const canvas = $(canvasId);
  if (!canvas) return;
  canvas.innerHTML = `<div class="satellite-map-setup">${html}</div>`;
}

// ---------------------------------------------------------------------------
// shared helpers - provider-agnostic, used by both renderers below
// ---------------------------------------------------------------------------
let centroids = null; // { fips, lat, lng } per county name, this state only
let centroidsPromise = null;

function loadCentroids() {
  if (centroids) return Promise.resolve(centroids);
  if (centroidsPromise) return centroidsPromise;
  centroidsPromise = fetch("county-centroids.json")
    .then(res => { if (!res.ok) throw new Error("HTTP " + res.status); return res.json(); })
    .then(data => { centroids = (data && data[PAGE_STATE]) || {}; return centroids; })
    .catch(() => { centroids = {}; return centroids; });
  return centroidsPromise;
}

function hasPin(p) {
  return typeof p.latitude === "number" && typeof p.longitude === "number" &&
         isFinite(p.latitude) && isFinite(p.longitude);
}

// Phase 62: these bubbles sit at REAL county centroids on a real geographic
// map, unlike explore.js's own radiusFor() (13-38 units), which places
// bubbles on an abstract, hand-drawn SVG shape with room deliberately built
// in between counties. Florida's actual geography doesn't have that room -
// several of its most active counties (Hillsborough/Pinellas/Pasco/Polk,
// Orange/Seminole/Osceola) sit genuinely close together on a real map, so
// the old 30-68px-diameter range (MIN_R 15 / MAX_R 34) overlapped into an
// unreadable stack of circles at statewide zoom, worst on a narrow phone
// screen - confirmed directly from Marc's own screenshot (both Google and
// MapTiler showing five-plus bubbles piled on each other around Tampa/
// Orlando). Cut roughly in half; still sqrt-scaled so area (not radius)
// tracks count, just sized for real-world density instead of a friendlier
// abstract layout.
function radiusPx(count, max) {
  const MIN_R = 8, MAX_R = 18;
  if (max <= 1) return MIN_R;
  return MIN_R + (MAX_R - MIN_R) * Math.sqrt(count / max);
}

function pinLabel(p) {
  const a = (p.address || "").trim();
  if (a && !/^parcel\b/i.test(a)) return a;
  if (p.certificate_no) return "Certificate #" + p.certificate_no;
  return "Parcel " + (p.parcel || "unknown");
}

// Same select-and-dispatch as explore.js's applyCounty(), so all three
// basemaps drive the one toolbar the same way - see that function's own
// comment for why a plain "change" event (not a direct app.js call) is the
// contract.
function selectCounty(county) {
  const select = $("mapCountySelect");
  if (!select) return;
  if (county !== "ALL" && !Array.from(select.options).some(o => o.value === county)) return;
  select.value = county;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function groupByCounty() {
  const byCounty = new Map();
  rows.forEach(p => {
    if (!byCounty.has(p.county)) byCounty.set(p.county, []);
    byCounty.get(p.county).push(p);
  });
  return byCounty;
}

// ============================================================================
// GOOGLE PROVIDER
// ============================================================================
// Google's own placeholder Map ID, meant exactly for this situation - trying
// out Advanced Markers without first creating a real Map ID in Cloud Console.
// Fine for Marc's demo key; swap for a real Map ID (Google Cloud Console ->
// Maps Management -> Map IDs) if/when this moves off the demo key. A Map ID
// is required for AdvancedMarkerElement - it isn't optional the way a
// MapTiler style URL was.
// ---------------------------------------------------------------------------
// Scale (2026-10-02): zoomed-in pins are clustered in the viewport, so a
// county with tens of thousands of geocoded rows (Detroit Land Bank, Wayne
// MI) never becomes tens of thousands of HTML markers. Only rows inside the
// current view (plus a margin) are considered; when more than
// SAT_CLUSTER_MIN of them are in view they are grouped on a CLUSTER_CELL_PX
// screen grid in Web Mercator pixel space at the current zoom - one marker per
// cell with its exact count, a click fits the map to that cell's rows. The
// view re-clusters on every pan / zoom (Google "idle", MapLibre "moveend"),
// so individual pins appear progressively. The selected property is always
// its own pin. Nothing is sampled: every in-view row is a pin or counted in a
// cluster.
// ---------------------------------------------------------------------------
const SAT_CLUSTER_MIN = 250;
const SAT_CELL_PX = 60;
const SAT_MAX_CLUSTER_ZOOM = 17;
function mercX(lng, z) { return (lng + 180) / 360 * 256 * Math.pow(2, z); }
function mercY(lat, z) {
  const s = Math.sin(lat * Math.PI / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * Math.pow(2, z);
}
// bounds: { s, w, n, e } or null (= no culling). -> [{ kind: "pin", p } | { kind: "cluster", n, lat, lng, s, w, n2, e }]
function clusterPins(list, bounds, zoom, selectedPid) {
  const pins = list.filter(hasPin);
  let inView = pins;
  if (bounds) {
    const dLat = (bounds.n - bounds.s) * 0.1, dLng = (bounds.e - bounds.w) * 0.1;
    inView = pins.filter(p => p.latitude >= bounds.s - dLat && p.latitude <= bounds.n + dLat &&
      p.longitude >= bounds.w - dLng && p.longitude <= bounds.e + dLng);
  }
  const out = [];
  const sel = selectedPid != null ? inView.find(p => String(p.id) === String(selectedPid)) : null;
  const rest = sel ? inView.filter(p => p !== sel) : inView;
  if (rest.length <= SAT_CLUSTER_MIN || zoom >= SAT_MAX_CLUSTER_ZOOM) {
    rest.forEach(p => out.push({ kind: "pin", p }));
  } else {
    const cells = new Map();
    rest.forEach(p => {
      const key = Math.floor(mercX(p.longitude, zoom) / SAT_CELL_PX) + "," + Math.floor(mercY(p.latitude, zoom) / SAT_CELL_PX);
      let c = cells.get(key);
      if (!c) { c = { members: [], sLat: 0, sLng: 0, s: 90, n: -90, w: 180, e: -180 }; cells.set(key, c); }
      c.members.push(p); c.sLat += p.latitude; c.sLng += p.longitude;
      c.s = Math.min(c.s, p.latitude); c.n = Math.max(c.n, p.latitude);
      c.w = Math.min(c.w, p.longitude); c.e = Math.max(c.e, p.longitude);
    });
    cells.forEach(c => {
      if (c.members.length === 1) { out.push({ kind: "pin", p: c.members[0] }); return; }
      out.push({ kind: "cluster", n: c.members.length, lat: c.sLat / c.members.length, lng: c.sLng / c.members.length, s: c.s, w: c.w, n2: c.n, e: c.e });
    });
  }
  if (sel) out.push({ kind: "pin", p: sel });
  return out;
}
function satPinEl(p) {
  // Map peek card (2026-10-29): the element is a 44px hit box (the touch
  // rule) anchored at its bottom centre; the teardrop inside it is the visible
  // marker, coloured by ledger, with a centre dot so it reads on imagery.
  // A wrapper rather than the teardrop itself because MapLibre writes its own
  // inline transform on the marker element, which would wipe the rotation.
  const el = document.createElement("div");
  el.className = "sat-pin";
  el.setAttribute("role", "button");
  el.setAttribute("tabindex", "0");
  el.setAttribute("aria-label", pinLabel(p) + " - view details");
  el.dataset.pid = String(p.id);
  if (p.source) el.dataset.ledger = String(p.source);
  el.innerHTML = '<span class="sat-pin-mark" aria-hidden="true"></span>';
  // Phase 67: a pin selects the property in the SHARED preview card
  // (explore.js's showPreview, via tdw:pinselect) - one selection, one card,
  // whichever basemap is showing. Phase 63: Enter / Space as well as click.
  el.addEventListener("click", e => { e.stopPropagation(); selectPin(p, false); });
  el.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectPin(p, true); }
  });
  return el;
}
function satClusterEl(c, onZoom) {
  const el = document.createElement("div");
  el.className = "sat-county-bubble sat-cluster";
  const r = Math.round(14 + 6 * Math.log10(c.n));
  el.style.width = el.style.height = (r * 2) + "px";
  el.style.fontSize = Math.max(11, Math.min(16, r * 0.6)) + "px";
  el.textContent = c.n.toLocaleString("en-US");
  el.dataset.count = String(c.n);
  el.setAttribute("role", "button");
  el.setAttribute("tabindex", "0");
  el.setAttribute("aria-label", `${c.n} properties here - activate to zoom in`);
  el.addEventListener("click", () => { markTap(); onZoom(); });
  el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onZoom(); } });
  return el;
}
function markClusterStats(canvasId, items) {
  const canvas = $(canvasId);
  if (!canvas) return;
  canvas.dataset.pinNodes = String(items.filter(i => i.kind === "pin").length);
  canvas.dataset.clusterNodes = String(items.filter(i => i.kind === "cluster").length);
}

const GOOGLE_MAP_ID = "DEMO_MAP_ID";

const googleState = {
  map: null,
  AdvancedMarkerElement: null,
  loadState: "idle", // "idle" | "loading" | "ready" | "unconfigured" | "error"
  markers: [],
  lastZoomedCounty: null
};

// Google's official loader bootstrap now lives in map-3d.js (loadGoogleMaps),
// shared with the admin Street View panel; map-3d.js is imported lazily,
// only once a key is configured and the user has clicked Google.
let m3dPromise = null;
function m3d() { return m3dPromise || (m3dPromise = import("./map-3d.js").then(m => (M3 = m))); }

async function ensureGoogleMap() {
  if (googleState.loadState === "ready" || googleState.loadState === "loading") return;
  const key = googleMapsApiKey();
  if (!key) {
    googleState.loadState = "unconfigured";
    setupMessage(
      GOOGLE_CANVAS_ID,
      `<b>Google satellite view isn't set up yet</b>` +
      `<span>Add a Google Maps API key as <code>googleMapsApiKey</code> in ` +
      `<code>config.js</code>, then reload. The Outline map still works ` +
      `fully without one.</span>`
    );
    return;
  }
  googleState.loadState = "loading";
  setupMessage(GOOGLE_CANVAS_ID, `<b>Loading Google satellite map…</b>`);
  try {
    (await m3d()).loadGoogleMaps(key);
    const { Map } = await google.maps.importLibrary("maps");
    ({ AdvancedMarkerElement: googleState.AdvancedMarkerElement } = await google.maps.importLibrary("marker"));
    const canvas = $(GOOGLE_CANVAS_ID);
    canvas.innerHTML = "";
    const view = STATEWIDE_VIEW[PAGE_STATE];
    googleState.map = new Map(canvas, {
      center: { lat: view.center[1], lng: view.center[0] },
      zoom: view.zoom,
      mapId: GOOGLE_MAP_ID,
      mapTypeId: "hybrid", // satellite imagery + labels - closest match to the reference mockup
      streetViewControl: false,
      fullscreenControl: false,
      mapTypeControl: false
    });
    googleState.map.addListener("idle", () => { if (googleState.zoomList) drawGoogleZoomed(); });
    // A tap on empty map closes the shared card, as it does on the outline
    // map. A marker tap may also reach the map's click on some versions, so
    // a tap within 400ms of a marker tap is not "empty map".
    googleState.map.addListener("click", () => { if (Date.now() - lastPinTapAt >= 400) backgroundTap(); });
    googleState.loadState = "ready";
    drawParcelOnMaps();
    if (imagery !== "satellite") googleState.map.setMapTypeId("roadmap");
    syncImageryToggle();
    renderGoogle({ move: true });
  } catch (err) {
    googleState.loadState = "error";
    setupMessage(
      GOOGLE_CANVAS_ID,
      `<b>Google satellite map couldn't load</b>` +
      `<span>Check your connection and reload. The outline map still ` +
      `works offline - switch back with the Map button above.</span>`
    );
  }
}

function clearGoogleMarkers() {
  googleState.markers.forEach(m => { m.map = null; });
  googleState.markers = [];
}

// Phase 63: renderGoogle()/renderMaptiler() both await loadCentroids() (a
// real network fetch the first time a provider is used) before adding
// markers, but ran with no way to tell a stale call from the current one.
// If a second tdw:maprendered event (a filter/ledger/county change) fires
// before the first call's post-await continuation resumes - easy the first
// time a provider loads, or on any slow connection - the second call's
// clear*Markers() doesn't touch markers the FIRST call adds after it
// resumes, so both calls' marker sets end up on the map at once, one of
// them keyed to a filter state that's no longer current. Each render call
// grabs a generation ticket and bails out after every await if a newer
// call has since started.
let googleRenderGen = 0;

async function renderGoogle(opts) {
  if (activeStyle !== "google" || googleState.loadState !== "ready" || !googleState.map) return;
  const myGen = ++googleRenderGen;
  const map = googleState.map;
  const AdvancedMarkerElement = googleState.AdvancedMarkerElement;
  const canvas = $(GOOGLE_CANVAS_ID);
  if (canvas) canvas.dataset.ledger = ledger;

  const byCounty = groupByCounty();
  const selectedCounty = ($("mapCountySelect") || {}).value || "ALL";
  const zoomed = selectedCounty !== "ALL" && byCounty.has(selectedCounty);

  clearGoogleMarkers();

  if (zoomed) {
    const list = byCounty.get(selectedCounty) || [];
    const cc = await loadCentroids();
    if (myGen !== googleRenderGen) return; // superseded by a newer render
    const center = cc[selectedCounty];
    const newCounty = googleState.lastZoomedCounty !== selectedCounty;
    const selHere = selectionIn(list);
    if (center && newCounty && !selHere) {
      map.panTo({ lat: center.lat, lng: center.lng });
      map.setZoom(10);
    }
    googleState.lastZoomedCounty = selectedCounty;
    googleState.zoomList = list;
    drawGoogleZoomed();
    // A basemap switch (or first load) with the card open brings the
    // selected pin into the part of the stage the card leaves clear.
    if (selHere && (newCounty || (opts && opts.move))) moveToSelection("google", false);
    return;
  }

  googleState.lastZoomedCounty = null;
  googleState.zoomList = null;
  clearViewOutlines("google");
  if (STATEWIDE_VIEW[PAGE_STATE]) {
    const v = STATEWIDE_VIEW[PAGE_STATE];
    const c = map.getCenter();
    if (Math.abs(c.lng() - v.center[0]) > 4 || Math.abs(c.lat() - v.center[1]) > 4) {
      map.setCenter({ lat: v.center[1], lng: v.center[0] });
      map.setZoom(v.zoom);
    }
  }

  const cc = await loadCentroids();
  if (myGen !== googleRenderGen) return; // superseded by a newer render
  const counts = Array.from(byCounty.values(), r => r.length);
  const max = counts.length ? Math.max(...counts) : 0;

  Array.from(byCounty.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .forEach(([county, list]) => {
      const center = cc[county];
      if (!center) return;
      const r = radiusPx(list.length, max);
      const el = document.createElement("div");
      el.className = "sat-county-bubble";
      el.style.width = el.style.height = (r * 2) + "px";
      el.style.fontSize = Math.max(11, Math.min(18, r * 0.62)) + "px";
      el.textContent = String(list.length);
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label",
        `${county} County, ${list.length} ${list.length === 1 ? "property" : "properties"} - activate to filter the list`);
      el.addEventListener("click", () => { markTap(); selectCounty(county); });
      el.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectCounty(county); }
      });
      const m = new AdvancedMarkerElement({ map, position: { lat: center.lat, lng: center.lng }, content: el });
      googleState.markers.push(m);
    });
}

// The zoomed-in county's pins / clusters for the CURRENT Google viewport.
function drawGoogleZoomed() {
  const map = googleState.map;
  const list = googleState.zoomList;
  if (!map || !list || activeStyle !== "google") return;
  clearGoogleMarkers();
  const b = map.getBounds && map.getBounds();
  const bounds = b ? { s: b.getSouthWest().lat(), w: b.getSouthWest().lng(), n: b.getNorthEast().lat(), e: b.getNorthEast().lng() } : null;
  const items = clusterPins(list, bounds, map.getZoom() || 10, selection.pid);
  const AdvancedMarkerElement = googleState.AdvancedMarkerElement;
  items.forEach(it => {
    const el = it.kind === "pin" ? satPinEl(it.p)
      : satClusterEl(it, () => map.fitBounds({ south: it.s, west: it.w, north: it.n2, east: it.e }, 60));
    const position = it.kind === "pin" ? { lat: it.p.latitude, lng: it.p.longitude } : { lat: it.lat, lng: it.lng };
    const isSel = it.kind === "pin" && selection.pid != null && String(it.p.id) === selection.pid;
    googleState.markers.push(new AdvancedMarkerElement({ map, position, content: el, zIndex: isSel ? 1000 : undefined }));
  });
  markClusterStats(GOOGLE_CANVAS_ID, items);
  updateViewOutlines("google", list, bounds, map.getZoom() || 10);
  markSelection("google");
}

// ============================================================================
// MAPTILER PROVIDER
// ============================================================================
// MapLibre GL JS - an open-source, API-compatible fork of Mapbox GL JS (see
// this file's header, Phase 60), loaded from unpkg by map-3d.js's
// loadMapLibre() (the one loader, shared with the property page's mini-map;
// version pinned there as MAPLIBRE_GL_VERSION).

const maptilerState = {
  gl: null,          // the maplibregl module, once loaded
  map: null,          // the maplibregl.Map instance, once created
  loadState: "idle",  // "idle" | "loading" | "ready" | "unconfigured" | "error"
  markers: [],
  lastZoomedCounty: null
};

async function ensureMaptilerMap() {
  if (maptilerState.loadState === "ready" || maptilerState.loadState === "loading") return;
  const key = maptilerKey();
  if (!key) {
    maptilerState.loadState = "unconfigured";
    setupMessage(
      MAPTILER_CANVAS_ID,
      `<b>MapTiler satellite view isn't set up yet</b>` +
      `<span>Add a free MapTiler key as <code>maptilerKey</code> in ` +
      `<code>config.js</code>, then reload. The Outline map still works ` +
      `fully without one.</span>`
    );
    return;
  }
  maptilerState.loadState = "loading";
  setupMessage(MAPTILER_CANVAS_ID, `<b>Loading MapTiler satellite map…</b>`);
  try {
    maptilerState.gl = await (await m3d()).loadMapLibre();
    const canvas = $(MAPTILER_CANVAS_ID);
    canvas.innerHTML = "";
    const view = STATEWIDE_VIEW[PAGE_STATE];
    maptilerState.map = new maptilerState.gl.Map({
      container: canvas,
      // "hybrid" = satellite imagery + labels, MapTiler's closest match to
      // Mapbox's old satellite-streets-v12 style this replaced.
      style: maptilerStyleUrl(),
      center: view.center,
      zoom: view.zoom,
      attributionControl: true
    });
    // Phase 67: zoom control bottom-right, out from under the imagery
    // toggle (top-right overlay, see #mapImageryToggle).
    maptilerState.map.addControl(new maptilerState.gl.NavigationControl({ showCompass: false }), "bottom-right");
    maptilerState.map.on("moveend", () => { if (maptilerState.zoomList) drawMaptilerZoomed(); });
    // A tap on empty map closes the shared card (see the Google note).
    maptilerState.map.on("click", e => {
      const t = e.originalEvent && e.originalEvent.target;
      if (t && t.closest && t.closest(".sat-pin,.sat-county-bubble,.sat-cluster")) return;
      if (Date.now() - lastPinTapAt < 400) return;
      backgroundTap();
    });
    // A style swap (Satellite / Streets) drops every GL layer: the parcel
    // outline and the 3D depth are added back once the new style is in.
    maptilerState.map.on("style.load", () => { if (maptilerState.loadState === "ready") restoreMaptilerOverlays(); });
    maptilerState.map.on("load", () => {
      maptilerState.loadState = "ready";
      restoreMaptilerOverlays();
      syncImageryToggle();
      renderMaptiler({ move: true });
    });
  } catch (err) {
    maptilerState.loadState = "error";
    setupMessage(
      MAPTILER_CANVAS_ID,
      `<b>MapTiler satellite map couldn't load</b>` +
      `<span>Check your connection and reload. The outline map still ` +
      `works offline - switch back with the Map button above.</span>`
    );
  }
}

function clearMaptilerMarkers() {
  maptilerState.markers.forEach(m => m.remove());
  maptilerState.markers = [];
}

// Phase 63: same stale-render race as googleRenderGen above, for MapTiler.
let maptilerRenderGen = 0;

async function renderMaptiler(opts) {
  if (activeStyle !== "maptiler" || maptilerState.loadState !== "ready" || !maptilerState.map) return;
  const myGen = ++maptilerRenderGen;
  const gl = maptilerState.gl;
  const map = maptilerState.map;
  const canvas = $(MAPTILER_CANVAS_ID);
  if (canvas) canvas.dataset.ledger = ledger;

  const byCounty = groupByCounty();
  const selectedCounty = ($("mapCountySelect") || {}).value || "ALL";
  const zoomed = selectedCounty !== "ALL" && byCounty.has(selectedCounty);

  clearMaptilerMarkers();

  if (zoomed) {
    const list = byCounty.get(selectedCounty) || [];
    const cc = await loadCentroids();
    if (myGen !== maptilerRenderGen) return; // superseded by a newer render
    const center = cc[selectedCounty];
    const newCounty = maptilerState.lastZoomedCounty !== selectedCounty;
    const selHere = selectionIn(list);
    if (center && newCounty && !selHere) {
      // padding 0: an earlier selection's card padding persists on a
      // MapLibre camera and would offset the county view.
      map.flyTo({ center: [center.lng, center.lat], zoom: 10, pitch: 0, bearing: 0, padding: ZERO_PAD, essential: true });
    }
    maptilerState.lastZoomedCounty = selectedCounty;
    maptilerState.zoomList = list;
    drawMaptilerZoomed();
    if (selHere && (newCounty || (opts && opts.move))) moveToSelection("maptiler", false);
    return;
  }

  maptilerState.lastZoomedCounty = null;
  maptilerState.zoomList = null;
  clearViewOutlines("maptiler");
  if (STATEWIDE_VIEW[PAGE_STATE]) {
    const v = STATEWIDE_VIEW[PAGE_STATE];
    const c = map.getCenter();
    if (Math.abs(c.lng - v.center[0]) > 4 || Math.abs(c.lat - v.center[1]) > 4) {
      map.jumpTo({ center: v.center, zoom: v.zoom, pitch: 0, bearing: 0, padding: ZERO_PAD });
    } else if (map.getPitch && (map.getPitch() || map.getBearing())) {
      // The statewide view stays flat (2026-11-10).
      map.easeTo({ pitch: 0, bearing: 0, padding: ZERO_PAD, duration: reducedMotion() ? 0 : 500 });
    }
  }

  const cc = await loadCentroids();
  if (myGen !== maptilerRenderGen) return; // superseded by a newer render
  const counts = Array.from(byCounty.values(), r => r.length);
  const max = counts.length ? Math.max(...counts) : 0;

  Array.from(byCounty.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .forEach(([county, list]) => {
      const center = cc[county];
      if (!center) return;
      const r = radiusPx(list.length, max);
      const el = document.createElement("div");
      el.className = "sat-county-bubble";
      el.style.width = el.style.height = (r * 2) + "px";
      el.style.fontSize = Math.max(11, Math.min(18, r * 0.62)) + "px";
      el.textContent = String(list.length);
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label",
        `${county} County, ${list.length} ${list.length === 1 ? "property" : "properties"} - activate to filter the list`);
      el.addEventListener("click", () => { markTap(); selectCounty(county); });
      el.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectCounty(county); }
      });
      const m = new gl.Marker({ element: el, anchor: "center" })
        .setLngLat([center.lng, center.lat])
        .addTo(map);
      maptilerState.markers.push(m);
    });
}

// The zoomed-in county's pins / clusters for the CURRENT MapLibre viewport.
function drawMaptilerZoomed() {
  const map = maptilerState.map;
  const gl = maptilerState.gl;
  const list = maptilerState.zoomList;
  if (!map || !gl || !list || activeStyle !== "maptiler") return;
  clearMaptilerMarkers();
  const b = map.getBounds && map.getBounds();
  const bounds = b ? { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() } : null;
  // MapLibre zoom is in 512px tiles; the Mercator helpers use 256px tiles.
  const items = clusterPins(list, bounds, (map.getZoom() || 10) + 1, selection.pid);
  items.forEach(it => {
    const el = it.kind === "pin" ? satPinEl(it.p)
      : satClusterEl(it, () => { if (map.setPadding) map.setPadding(ZERO_PAD); map.fitBounds([[it.w, it.s], [it.e, it.n2]], { padding: 60, maxZoom: 18 }); });
    const m = new gl.Marker({ element: el, anchor: it.kind === "pin" ? "bottom" : "center" })
      .setLngLat(it.kind === "pin" ? [it.p.longitude, it.p.latitude] : [it.lng, it.lat])
      .addTo(map);
    maptilerState.markers.push(m);
  });
  markClusterStats(MAPTILER_CANVAS_ID, items);
  markSelection("maptiler");
  // MapLibre zoom is in 512px tiles: +1 for the 256px threshold.
  updateViewOutlines("maptiler", list, bounds, (map.getZoom() || 10) + 1);
}

// ============================================================================
// PHASE 67: ONE SELECTION ACROSS ALL THREE BASEMAPS
// ============================================================================
// explore.js owns the selected property (activeProp) and the shared peek
// card. A pin tapped here asks it to select (tdw:pinselect); it answers every
// selection change with tdw:mapselection { pid, lat, lng, focus, inset }.
// Two separate jobs here:
//   markSelection() - marks the matching marker (.sel). Runs on every redraw
//     (every pan / zoom re-clusters), so it must never move the camera.
//   moveToSelection() - moves the camera of the ACTIVE basemap, only on a
//     selection change (or a basemap switch / first load with the card open):
//     the pin lands in the middle of the part of the stage the card leaves
//     clear (`inset`). Zoom rule (2026-10-29): a pin tapped at zoom 12 or
//     closer only pans; from the county or statewide view it goes to 15, not
//     straight to 16; `focus` (re-selecting the open property) asks for at
//     least SELECT_ZOOM. No camera move for a property without coordinates.
// ============================================================================
const SELECT_ZOOM = 16;
const ZERO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
let selection = { pid: null, lat: null, lng: null, inset: null };
let lastPinTapAt = 0;
function markTap() { lastPinTapAt = Date.now(); }
function backgroundTap() { window.dispatchEvent(new CustomEvent("tdw:mapbackgroundtap")); }

function selectPin(p, keyboard) {
  markTap();
  window.dispatchEvent(new CustomEvent("tdw:pinselect", { detail: { pid: String(p.id), keyboard: !!keyboard } }));
}
function selectionIn(list) {
  if (selection.pid == null || selection.lat == null || selection.lng == null || !list) return false;
  return list.some(p => String(p.id) === selection.pid);
}
function selectionZoom(z, focus) {
  return focus ? Math.max(z, SELECT_ZOOM) : (z < 12 ? 15 : z);
}

function markSelection(provider) {
  const pid = selection.pid;
  const canvas = $(provider === "google" ? GOOGLE_CANVAS_ID : MAPTILER_CANVAS_ID);
  if (!canvas) return;
  canvas.querySelectorAll(".sat-pin.sel").forEach(el => el.classList.remove("sel"));
  if (pid != null) {
    const el = canvas.querySelector(`.sat-pin[data-pid="${CSS.escape(pid)}"]`);
    if (el) el.classList.add("sel");
  }
}

function moveToSelection(provider, focus) {
  if (selection.pid == null || activeStyle !== provider || selection.lat == null || selection.lng == null) return;
  const inset = Object.assign({}, ZERO_PAD, selection.inset || {});
  if (provider === "google" && googleState.map && googleState.loadState === "ready") {
    const map = googleState.map;
    const z = map.getZoom() || 10;
    const target = selectionZoom(z, focus);
    if (target !== z) map.setZoom(target);
    map.panTo({ lat: selection.lat, lng: selection.lng });
    // Google has no camera padding: once the move settles, shift the view by
    // half the covered side so the pin sits mid-way in the clear area.
    // panBy(+x) moves the view east (the pin appears left of centre);
    // panBy(0,+y) moves it south (the pin appears above centre).
    const dx = (inset.left - inset.right) / 2, dy = (inset.bottom - inset.top) / 2;
    if ((dx || dy) && window.google && google.maps && google.maps.event) {
      let done = false;
      const go = () => { if (done) return; done = true; map.panBy(-dx, dy); };
      google.maps.event.addListenerOnce(map, "idle", go);
      setTimeout(go, 700);
    }
  } else if (provider === "maptiler" && maptilerState.map && maptilerState.loadState === "ready") {
    maptilerFrame(parcelFor(selection.pid), focus);
  }
}

window.addEventListener("tdw:mapselection", e => {
  const d = e.detail || {};
  const prevPid = selection.pid;
  selection = { pid: d.pid == null ? null : String(d.pid), lat: d.lat, lng: d.lng, inset: d.inset || null };
  // A property inside a cluster must become its own pin: redraw the zoomed view.
  if (googleState.zoomList && activeStyle === "google") drawGoogleZoomed();
  if (maptilerState.zoomList && activeStyle === "maptiler") drawMaptilerZoomed();
  markSelection("google");
  markSelection("maptiler");
  if (selection.pid !== prevPid) clearParcel();
  if (selection.pid == null) { flattenMaptiler(); return; }
  // MapTiler moves once the outline is known (framed on it); Google and the
  // outline map move at once, as before.
  if (activeStyle !== "maptiler") moveToSelection(activeStyle, !!d.focus);
  loadParcel(selection.pid, !!d.focus);
});
if (window.__tdwMapSelection) {
  const d = window.__tdwMapSelection;
  selection = { pid: d.pid == null ? null : String(d.pid), lat: d.lat, lng: d.lng, inset: d.inset || null };
}

// ============================================================================
// PARCEL OUTLINE + 3D CAMERA (2026-11-10)
// ============================================================================
// When a property is selected, its parcel outline - only one the server
// returned through get_property_boundary and parcel-boundary.js validated -
// is drawn on MapTiler as flat GL fill / halo / line layers (map-3d.js) and
// on Google as a Data-layer outline. On MapTiler the camera then eases to a
// 55 degree pitch, bearing -18, framed on the parcel's bounding box in the
// part of the stage the peek card leaves clear; without an outline it tilts
// over the point at the usual selection zoom. Clearing the selection removes
// the outline and eases back to flat. The statewide view is always flat.
// The parcel itself is never extruded: no source publishes its height.
//
// The outline comes from app.js's own boundary reader (the same cache and
// retry rules the cards and the peek picture use): the tdw:maprendered
// payload's `boundaryFor`, else window.__tdwBoundaryFor. Without either,
// nothing is fetched and only the camera tilt happens.
// ============================================================================
let M3 = null;                 // map-3d.js, once imported
const parcelCache = new Map(); // pid -> validated boundary | null (none / refused)
let parcelGen = 0;
let drawnParcel = { pid: null, boundary: null, ledger: null };
function reducedMotion() { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches); }
function rowById(pid) { return rows.find(p => String(p.id) === String(pid)) || null; }
function boundaryFetcher() {
  if (lastRender && typeof lastRender.boundaryFor === "function") return lastRender.boundaryFor;
  return typeof window.__tdwBoundaryFor === "function" ? window.__tdwBoundaryFor : null;
}
function parcelFor(pid) {
  return pid != null && drawnParcel.pid === String(pid) ? drawnParcel.boundary : null;
}
function clearParcel() {
  parcelGen++;
  drawnParcel = { pid: null, boundary: null, ledger: null };
  if (maptilerState.map && M3) M3.removeParcelLayers(maptilerState.map);
  if (googleState.map && googleState.map.data) googleState.map.data.forEach(f => googleState.map.data.remove(f));
  renderParcelCredit();
}
async function loadParcel(pid, focus) {
  const gen = ++parcelGen;
  const row = rowById(pid);
  const fetcher = boundaryFetcher();
  let boundary = parcelCache.has(pid) ? parcelCache.get(pid) : undefined;
  if (boundary === undefined && fetcher && row) {
    let res = null;
    try { res = await fetcher(pid, row); } catch { res = null; }
    boundary = res && res.status === "available" && res.boundary ? res.boundary : null;
    // A read error is not kept, so a later selection asks again.
    if (!res || res.status !== "error") parcelCache.set(pid, boundary);
  }
  if (gen !== parcelGen || selection.pid !== pid) return;
  drawnParcel = { pid, boundary: boundary || null, ledger: row ? row.source : null };
  drawParcelOnMaps();
  if (activeStyle === "maptiler") moveToSelection("maptiler", focus);
  else if (activeStyle === "google" && boundary) googleFrame(boundary);
}
// Google: frame the parcel itself (2026-11-11). The selection zoom (16) left
// the outline a few pixels wide; fitBounds takes the peek card's covered
// side as padding. Capped at zoom 20: past it the imagery runs out.
function googleFrame(boundary) {
  const map = googleState.map;
  const b = boundary && boundary.bbox;
  if (!map || googleState.loadState !== "ready" || !b || !(window.google && google.maps)) return;
  const inset = Object.assign({}, ZERO_PAD, selection.inset || {});
  const pad = { top: (inset.top || 0) + 56, right: (inset.right || 0) + 56, bottom: (inset.bottom || 0) + 56, left: (inset.left || 0) + 56 };
  try {
    map.fitBounds({ west: b.minX, south: b.minY, east: b.maxX, north: b.maxY }, pad);
    google.maps.event.addListenerOnce(map, "idle", () => { if ((map.getZoom() || 0) > 20) map.setZoom(20); });
  } catch { /* the outline is drawn either way */ }
}
function drawParcelOnMaps() {
  const b = drawnParcel.boundary;
  if (maptilerState.map && maptilerState.loadState === "ready" && M3) {
    if (b) M3.addParcelLayers(maptilerState.map, b, { ledger: drawnParcel.ledger });
    else M3.removeParcelLayers(maptilerState.map);
  }
  if (googleState.map && googleState.map.data && googleState.loadState === "ready") {
    const data = googleState.map.data;
    data.forEach(f => data.remove(f));
    if (b && M3) {
      const color = M3.ledgerColor(drawnParcel.ledger);
      data.addGeoJson(M3.boundaryFeatureCollection(b, drawnParcel.ledger));
      data.setStyle({ fillColor: color, fillOpacity: M3.PARCEL_FILL_OPACITY, strokeColor: color, strokeWeight: 2.5, clickable: false });
    }
  }
  renderParcelCredit();
}
// The outline's credit (source, licence, change notice, freshness,
// disclaimer, metadata) whenever a basemap draws it: one line on the stage,
// the full credit one tap away - the same pattern as the List cards. With
// the in-view outlines (2026-12-24) every source drawn is credited once:
// the selected parcel's first, then the others in the order drawn.
function creditedBoundaries() {
  if (activeStyle !== "maptiler" && activeStyle !== "google") return [];
  const out = [];
  if (drawnParcel.boundary) out.push(drawnParcel.boundary);
  viewOutlines[activeStyle].drawn.forEach(en => out.push(en.boundary));
  const seen = new Set();
  return out.filter(b => {
    const key = b && b.attribution ? String(b.attribution.credit || "") : "";
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function renderParcelCredit() {
  const stage = document.querySelector("#mapStage .explore-map-stage");
  let el = $("mapParcelCredit");
  const list = M3 ? creditedBoundaries() : [];
  const html = list.map(b => M3.boundaryCreditHtml(b.attribution)).filter(Boolean).join("");
  if (!html) { if (el) el.remove(); return; }
  if (!el && stage) {
    el = document.createElement("details");
    el.id = "mapParcelCredit";
    el.className = "map-parcel-credit";
    stage.appendChild(el);
  }
  if (!el) return;
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const head = list.length === 1 ? "Parcel outline: " : "Parcel outlines: ";
  el.innerHTML = `<summary>${head}${list.map(b => esc(b.attribution.credit)).join(" · ")}</summary>${html}`;
}

// ============================================================================
// OUTLINES OF THE PROPERTIES IN VIEW (2026-12-24, owner: "outlines on all
// properties")
// ============================================================================
// On a zoomed-in county, Google and MapTiler also draw the outline of every
// property in view that has one stored (app.js's outline ids, `hasBoundary`
// on the tdw:maprendered payload): thin, in the property's ledger colour,
// under the selected parcel's own outline. Rules (map-3d.js
// pickViewOutlines): the property's own point must be in the viewport; the
// nearest VIEW_OUTLINE_CAP to the middle of the view; from
// VIEW_OUTLINE_MIN_ZOOM. Each outline comes through the same boundary reader
// (and cache) as the selected one, at most VIEW_OUTLINE_IN_FLIGHT reads at a
// time; a property without an outline keeps its pin only, as before. The
// statewide view draws none.
// ============================================================================
const VIEW_OUTLINE_IN_FLIGHT = 4;
const viewOutlines = {
  google: { gen: 0, drawn: [] },
  maptiler: { gen: 0, drawn: [] }
};
function outlineIdsKnown() {
  return !!(lastRender && typeof lastRender.hasBoundary === "function");
}
function clearViewOutlines(provider) {
  const v = viewOutlines[provider];
  v.gen++;
  const had = v.drawn.length > 0;
  v.drawn = [];
  paintViewOutlines(provider);
  if (had) renderParcelCredit();
}
function paintViewOutlines(provider) {
  const v = viewOutlines[provider];
  if (provider === "maptiler") {
    const map = maptilerState.map;
    if (!map || maptilerState.loadState !== "ready" || !M3) return;
    if (v.drawn.length) M3.setViewParcelLayers(map, v.drawn);
    else M3.removeViewParcelLayers(map);
    return;
  }
  const map = googleState.map;
  if (!map || googleState.loadState !== "ready" || !(window.google && google.maps && google.maps.Data)) return;
  if (!googleState.viewData) {
    if (!v.drawn.length) return;
    googleState.viewData = new google.maps.Data({ map });
    googleState.viewData.setStyle(f => ({ fillColor: f.getProperty("color"), fillOpacity: M3 ? M3.VIEW_PARCEL_FILL_OPACITY : 0.1,
      strokeColor: f.getProperty("color"), strokeWeight: 1.6, clickable: false, zIndex: 1 }));
  }
  const data = googleState.viewData;
  data.forEach(f => data.remove(f));
  if (v.drawn.length && M3) data.addGeoJson(M3.viewOutlineFeatureCollection(v.drawn));
}
// list: the zoomed county's rows; bounds { s, w, n, e }; zoom in 256px tiles.
async function updateViewOutlines(provider, list, bounds, zoom) {
  const v = viewOutlines[provider];
  if (!M3) { try { await m3d(); } catch { return; } }
  const fetcher = boundaryFetcher();
  if (!fetcher || !outlineIdsKnown() || !bounds || !(zoom >= M3.VIEW_OUTLINE_MIN_ZOOM)) { clearViewOutlines(provider); return; }
  const gen = ++v.gen;
  const picks = M3.pickViewOutlines(list, bounds, { hasOutline: id => !!lastRender.hasBoundary(id), exclude: selection.pid });
  const settle = () => {
    if (gen !== v.gen || activeStyle !== provider) return false;
    v.drawn = picks.map(p => ({ p, boundary: parcelCache.get(String(p.id)) })).filter(en => en.boundary)
      .map(en => ({ pid: String(en.p.id), boundary: en.boundary, ledger: en.p.source }));
    paintViewOutlines(provider);
    renderParcelCredit();
    return true;
  };
  if (!settle()) return;
  const todo = picks.filter(p => !parcelCache.has(String(p.id)));
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      if (gen !== v.gen) return;
      const p = todo[next++];
      const pid = String(p.id);
      if (parcelCache.has(pid)) continue;
      let res = null;
      try { res = await fetcher(pid, p); } catch { res = null; }
      // A read error is not kept, so a later view asks again.
      if (res && res.status !== "error") parcelCache.set(pid, res.status === "available" && res.boundary ? res.boundary : null);
    }
  };
  if (!todo.length) return;
  await Promise.all(Array.from({ length: Math.min(VIEW_OUTLINE_IN_FLIGHT, todo.length) }, worker));
  settle();
}
function maptilerFrame(boundary, focus) {
  const map = maptilerState.map;
  if (!map || !M3 || selection.pid == null || selection.lat == null || selection.lng == null) return;
  const inset = Object.assign({}, ZERO_PAD, selection.inset || {});
  const c = map.getContainer ? map.getContainer() : null;
  // The stage's top overlays (Satellite/Streets, 3D, the parcel credit) cover
  // the band above the peek sheet on a phone: frame the parcel below them.
  if (c && c.getBoundingClientRect) {
    const top = c.getBoundingClientRect().top;
    let low = 0;
    ["mapImageryToggle", "mapDepthToggle", "mapParcelCredit"].forEach(id => {
      const el = $(id);
      if (!el || el.hidden || !el.offsetParent) return;
      const r = el.getBoundingClientRect();
      if (r.height) low = Math.max(low, r.bottom - top + 8);
    });
    if (low > (inset.top || 0)) inset.top = Math.round(low);
  }
  let cam;
  if (boundary && boundary.bbox) {
    cam = M3.cameraForBbox(boundary.bbox, { width: (c && c.clientWidth) || 800, height: (c && c.clientHeight) || 600, padding: inset });
  } else {
    cam = { center: [selection.lng, selection.lat], zoom: selectionZoom(map.getZoom(), focus), pitch: M3.SELECT_PITCH, bearing: M3.SELECT_BEARING, padding: inset };
  }
  cam.essential = true;
  // Only when asked: an explicit `duration: undefined` would replace
  // MapLibre's own default rather than fall back to it.
  if (reducedMotion()) cam.duration = 0;
  map.easeTo(cam);
}
function flattenMaptiler() {
  const map = maptilerState.map;
  if (!map || maptilerState.loadState !== "ready" || !map.getPitch) return;
  if (!map.getPitch() && !map.getBearing()) return;
  const cam = { pitch: 0, bearing: 0, padding: ZERO_PAD, essential: true };
  if (reducedMotion()) cam.duration = 0;
  map.easeTo(cam);
}

// ---------------------------------------------------------------------------
// 3D toggle (MapTiler only): MapTiler terrain plus an extrusion of the style's
// own building layer where it has one. The parcel stays flat. The choice is
// kept for the session.
// ---------------------------------------------------------------------------
const DEPTH_KEY = "tdw_map_depth_v1";
let depthOn = (() => { try { return sessionStorage.getItem(DEPTH_KEY) === "1"; } catch { return false; } })();
let depthResult = { terrain: false, buildings: false };
function ensureDepthToggle() {
  let wrap = $("mapDepthToggle");
  if (wrap) return wrap;
  const stage = document.querySelector("#mapStage .explore-map-stage");
  if (!stage) return null;
  wrap = document.createElement("div");
  wrap.id = "mapDepthToggle";
  wrap.className = "map-depth-toggle";
  wrap.hidden = true;
  wrap.innerHTML = '<button type="button" id="mapDepthBtn" aria-pressed="false" title="Show terrain and buildings in 3D">3D</button>' +
    '<span class="map-depth-caption" id="mapDepthCaption" hidden></span>';
  stage.appendChild(wrap);
  wrap.querySelector("button").addEventListener("click", () => setDepth(!depthOn));
  syncDepthToggle();
  return wrap;
}
function syncDepthToggle() {
  const wrap = $("mapDepthToggle");
  if (!wrap) return;
  wrap.hidden = !(activeStyle === "maptiler" && maptilerState.loadState === "ready");
  const btn = $("mapDepthBtn"), cap = $("mapDepthCaption");
  if (btn) { btn.setAttribute("aria-pressed", depthOn ? "true" : "false"); btn.classList.toggle("on", depthOn); }
  const text = depthOn && M3 ? M3.depthCaption(depthResult) : "";
  if (cap) { cap.textContent = text; cap.hidden = !text; }
  // Below 1024px the caption is hidden (explore.css) to free the band above
  // the peek sheet; its text rides on the button instead.
  if (btn) {
    btn.title = text || "Show terrain and buildings in 3D";
    if (text) btn.setAttribute("aria-describedby", "mapDepthCaption"); else btn.removeAttribute("aria-describedby");
  }
}
function setDepth(on) {
  depthOn = !!on;
  try { sessionStorage.setItem(DEPTH_KEY, depthOn ? "1" : "0"); } catch { /* private mode: this page only */ }
  const map = maptilerState.map;
  if (map && M3 && maptilerState.loadState === "ready") {
    depthResult = M3.applyDepth(map, depthOn, { key: maptilerKey() });
    // A zoomed-in county gets a gentle tilt so the relief reads; the
    // statewide view stays flat.
    if (depthOn && maptilerState.zoomList && !map.getPitch()) map.easeTo({ pitch: 45, duration: reducedMotion() ? 0 : 600, essential: true });
    else if (!depthOn && selection.pid == null) flattenMaptiler();
  }
  syncDepthToggle();
}
async function restoreMaptilerOverlays() {
  if (!M3) { try { M3 = await m3d(); } catch { return; } }
  const map = maptilerState.map;
  if (!map) return;
  depthResult = depthOn ? M3.applyDepth(map, true, { key: maptilerKey() }) : { terrain: false, buildings: false };
  // A style swap drops every source: the in-view outlines go back first, so
  // the selected parcel's layers land on top of them.
  paintViewOutlines("maptiler");
  drawParcelOnMaps();
  syncDepthToggle();
}

// ---------------------------------------------------------------------------
// Phase 67: imagery toggle (Satellite / Streets) for the two third-party
// basemaps. Google flips mapTypeId between "hybrid" and "roadmap"; MapTiler
// swaps the style URL between its hybrid and streets-v2 styles (HTML markers
// survive a setStyle). Hidden on the outline map, which has no imagery.
// Parcel/GIS layers: neither provider publishes US parcel boundaries, and
// the backend holds no parcel geometry, so there is no parcel toggle - see
// CLAUDE.md's Phase 67 audit.
// ---------------------------------------------------------------------------
let imagery = "satellite";
function maptilerStyleUrl() {
  const key = maptilerKey();
  return `https://api.maptiler.com/maps/${imagery === "satellite" ? "hybrid" : "streets-v2"}/style.json?key=${encodeURIComponent(key)}`;
}
function syncImageryToggle() {
  const wrap = $("mapImageryToggle");
  if (!wrap) return;
  const provider = activeStyle === "google" ? googleState : activeStyle === "maptiler" ? maptilerState : null;
  wrap.hidden = !(provider && provider.loadState === "ready");
  wrap.querySelectorAll("[data-imagery]").forEach(b => b.classList.toggle("on", b.dataset.imagery === imagery));
  syncDepthToggle();
}
function setImagery(next) {
  if (next === imagery) return;
  imagery = next;
  if (googleState.map && googleState.loadState === "ready") googleState.map.setMapTypeId(imagery === "satellite" ? "hybrid" : "roadmap");
  if (maptilerState.map && maptilerState.loadState === "ready") maptilerState.map.setStyle(maptilerStyleUrl());
  syncImageryToggle();
}
function bindImageryToggle() {
  const wrap = $("mapImageryToggle");
  if (!wrap) return;
  wrap.querySelectorAll("[data-imagery]").forEach(b => b.addEventListener("click", () => setImagery(b.dataset.imagery)));
}

// ---------------------------------------------------------------------------
// wiring - same contract explore.js uses, listened to independently (see
// this file's header for why the two modules don't reach into each other)
// ---------------------------------------------------------------------------
function absorb(detail) {
  const d = detail || {};
  rows = Array.isArray(d.rows) ? d.rows : [];
  ledger = d.ledger || ledger;
  openDetail = d.openDetail || openDetail;
  lastRender = d;
  renderGoogle();
  renderMaptiler();
}

window.addEventListener("tdw:maprendered", e => absorb(e.detail));
if (window.__tdwMapLastRender) absorb(window.__tdwMapLastRender);

bindStyleToggle();
bindImageryToggle();
ensureDepthToggle();
