// Fixture config for the CI regression test only - not the real deploy
// config. Values are fake; the test always runs against vendor/supabase-stub.js
// (see tests/vendor/supabase-stub.js), which never makes a real network call,
// so these strings just need to be non-empty to satisfy app.js's startup check.
// supportEmail is deliberately blank here so the suite exercises the
// "no support address configured" path; run_test.mjs also loads a page
// with ?support=1 to cover the configured path via the stub.
// oauthDetect: false - the fixture project does not exist, so the app's question to
// Supabase ("which sign-in providers are on?") is off; ?oauthdetect=1 turns it on
// for the test that answers it with a routed response.
// defaultPageTier (2026-11-22): production lands everyone on Guided; the suite
// pins Full record, the view most checks were written against.
window.TDW_CONFIG = { supabaseUrl: "https://fake-project.supabase.co", supabasePublishableKey: "sb_publishable_fake", supportEmail: "", naipLiveImagery: false, defaultPageTier: "pro",
  oauthDetect: new URLSearchParams(location.search).get("oauthdetect") === "1" };
// The unconfirmed-Available gate (app.js) compares last_seen_at with today;
// the fixture's rows carry historical dates, so it is off here except under
// ?unconfirmed=1, where the stub re-dates every Available row.
try {
  window.TDW_CONFIG.unconfirmedAvailableGate = new URLSearchParams(location.search).get("unconfirmed") === "1";
} catch (e) { window.TDW_CONFIG.unconfirmedAvailableGate = false; }
// Same for the lien-certificate half (2026-11-11): on under ?unconfirmedliens=1 or ?unconfirmed=1.
try {
  window.TDW_CONFIG.unconfirmedLienGate = ["unconfirmedliens", "unconfirmed"].some(k => new URLSearchParams(location.search).get(k) === "1");
} catch (e) { window.TDW_CONFIG.unconfirmedLienGate = false; }
// And the auction half (2026-12-14): on under ?unconfirmedauctions=1 only - the
// fixture's auction rows carry no last_seen_at, so ?unconfirmed=1 leaves it off.
try {
  window.TDW_CONFIG.unconfirmedAuctionGate = new URLSearchParams(location.search).get("unconfirmedauctions") === "1";
} catch (e) { window.TDW_CONFIG.unconfirmedAuctionGate = false; }
// ?oauth=google,apple,azure turns the "Continue with ..." buttons on for the
// sign-in tests (fixture only; the stub's signInWithOAuth never navigates).
try {
  const o = new URLSearchParams(location.search).get("oauth");
  if (o) window.TDW_CONFIG.oauthProviders = o.split(",");
} catch (e) { /* no location */ }
