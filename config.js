// Both values are safe to expose publicly. The publishable key only permits
// what the row-level security policies allow, and every table requires a
// signed-in user.
//
// This replaces the old long-lived legacy "anon" JWT with the new
// sb_publishable_... key format - functionally identical from the app's
// point of view (same createClient() call, same RLS enforcement), but
// independently revocable without needing to rotate a shared JWT signing
// secret. Get this value from: Supabase Dashboard -> Project Settings ->
// API Keys -> Publishable key.
//
// IMPORTANT: after you deploy this file, go to Settings -> API Keys ->
// "Legacy anon, service_role API keys" tab and revoke the old legacy anon
// key AND the old legacy service_role key - that's the whole point of this
// migration, closing out the leaked-key rotation from earlier. Don't revoke
// them before deploying, or the live site breaks until the new config.js
// is live.
window.TDW_CONFIG = {
  supabaseUrl: "https://cqnnnvpbocafuvpzfbzu.supabase.co",
  supabasePublishableKey: "sb_publishable_rk5440vza8jwE04v0Rn08w_vltFMEyQ",

  // Support destination for "Contact support" / "Report a data problem" /
  // "Report a source problem" / account or billing / deletion requests
  // (SaaS hardening, 2026-09-29). It becomes a public mailto: link, so it is
  // a shared address, not a personal one. Set 2026-11-02 (launch) to the
  // mailbox the approval and sign-up alert e-mails already use
  // (supabase/functions/_shared/approval_notify_core.js). See
  // docs/production-configuration.md section 4.
  supportEmail: "info@taxacq.com",

  // Sign in with Google / Apple / Microsoft (2026-10-10). Empty on purpose:
  // a "Continue with ..." button appears only for a provider listed here, and
  // a provider must first be enabled in Supabase -> Authentication ->
  // Sign In / Providers (its client id and secret live there, never here),
  // or the button leads to a raw error page. Supabase's ids: "google",
  // "apple", "azure" (Microsoft). Example once all three are enabled:
  //   oauthProviders: ["google", "apple", "azure"],
  // New accounts still wait for approval. See docs/social-sign-in.md.
  // 2026-11-30: Google is enabled in Supabase (auth/v1/settings external.google
  // = true, read that day). app.js asks Supabase which providers are on and
  // follows its answer; this list is the fallback when that request fails (an
  // in-app browser, a content blocker, a slow phone connection). It was empty,
  // so a failed request left the sign-in page without the Google button.
  oauthProviders: ["google"],

  // Tester preview (2026-10-05, owner's decision): every approved account,
  // not only admins, also sees rows from sources still awaiting publication
  // review (Detroit, St. Louis, Oklahoma County, Fayette PA, Ramsey MN,
  // Horry / Georgetown SC), each labelled "Source review". BLOCKED sources
  // are never shown and the Detroit customer subset still applies. Set this
  // back to "enforced" (or delete the line) before selling to customers, so
  // customers see approved sources only.
  publicationMode: "preview",

  // Acquisition-path gate (2026-10-10, docs/acquisition-gate.md). "off": the
  // source publication decision alone decides what a customer sees (today's
  // behaviour). "enforce": a non-admin sees an Available record only when
  // its acquisition route is VERIFIED - the source is customer-published,
  // the record was read in the last 14 days, its list is not a dated one,
  // and the county's acquisition process was verified from the source's
  // own page or document within 180 days and names a way to act.
  // Administrators always see every record, labelled. Staged OFF: the
  // read-only dry run (docs/review/acquisition-gate-dryrun-2026-10-10.md)
  // shows what enforcing would withhold; switching it on is the owner's
  // decision. Nothing else changes: no row is deleted or closed.
  // 2026-10-25: kept "off" by the owner during testing - testers see every
  // record; hiding by acquisition path and by tier comes once everything is
  // verified and customers are onboarded.
  availableGate: "off",

  // The look a visitor lands in when they have not picked one in the Look
  // menu (2026-11-04, owner: "Merge by default"). A choice made in the menu
  // or a ?look= link still wins. "classic" or "merged".
  defaultLook: "merged",

  // Paid beta (2026-10-05). Switched OFF until the owner completes the
  // production steps in docs/commercial-layer.md (Stripe account, monthly
  // price, webhook, Edge Function secrets, migration 027). While off, nobody
  // is offered a checkout and sign-up keeps the existing approval flow.
  // Paying customers never get the tester preview above: they always see the
  // paid-beta sources only (commercial-scope.json + migration 027's policy).
  // No secret belongs here - Stripe keys live only in the Edge Function
  // secrets. planName / priceDisplay are display text that must match the
  // Stripe price; leave them blank until that price exists.
  billing: {
    enabled: false,
    planName: "",
    priceDisplay: "",
    checkoutFunction: "billing-checkout",
    portalFunction: "billing-portal"
  },

  // Saved-search e-mails (2026-12-07, docs/customer-monitoring.md section 5). "off": the
  // app says e-mail alerts are not available yet, and offers none. Set "on"
  // ONLY after the sender is switched on (the SAVED_SEARCH_EMAIL variables),
  // so the page never promises an e-mail nobody sends. Switch this off first
  // when the sender is switched off.
  savedSearchEmail: "off",

  // Business details shown on the legal pages (terms.html, privacy.html,
  // acceptable-use.html, source-disclaimer.html). Blank on purpose: each page
  // shows "not configured" until these are filled in, so an incomplete
  // document never reads as complete. contactEmail falls back to
  // supportEmail.
  legal: {
    operatorName: "",
    governingLaw: "",
    effectiveDate: "",
    contactEmail: ""
  },

  // Optional, independent of each other. Power the Map page's Google and
  // MapTiler satellite toggle buttons (satellite-map.js) - each a real
  // satellite/terrain basemap, as an alternative to the app's own
  // same-origin outline map, which stays the default and needs no key.
  // Leave either blank and that button still shows, but clicking it just
  // explains it isn't set up yet - nothing breaks either way, and the two
  // are unrelated: one can be configured without the other.
  //
  // Phase 55 shipped Mapbox only. Phase 56 replaced it with Google Maps
  // only, at Marc's request. Phase 57 restored Mapbox alongside Google after
  // Marc asked to have both, "as a backup, or even just a map toggle to have
  // all three options." Phase 60 replaced Mapbox with MapTiler (see
  // satellite-map.js's own header and CLAUDE.md's Phase 60 section) - the
  // Mapbox token kept tripping GitHub's push-protection scanner, and Mapbox
  // now requires a payment method on file just to create a properly-scoped
  // replacement token. MapTiler's free tier needs no card at all.
  //
  // Both are browser (client-side) keys - meant to be shipped in code, same
  // category as the Supabase publishable key above - but unlike that key
  // neither is scoped by row-level security, so each is only as safe as its
  // own provider-side restrictions:
  //   - googleMapsApiKey: in Google Cloud Console (APIs & Services ->
  //     Credentials), restrict to HTTP referrers limited to this site's
  //     domain(s) and to the Maps JavaScript API only.
  //   - maptilerKey: in MapTiler Cloud (cloud.maptiler.com/account/keys/),
  //     restrict via "Allowed HTTP Origins" to this site's domain(s).
  // Without those restrictions, anyone who reads this file's source (which
  // is public, since it ships to every browser) could use either key
  // elsewhere on Marc's billing. Worth doing in each provider's own console
  // even though it doesn't change anything in this repo.
  //
  // satellite-map.js's Google path uses Google's "DEMO_MAP_ID" placeholder
  // Map ID, which Google provides specifically for testing without creating
  // a real one - fine for a demo key; swap in a real Map ID later if this
  // key is upgraded off the demo/free tier.
  //
  // googleMapsApiKey: a Google Maps Demo Key, added by Marc 2026-09-17 after
  // the original key committed here in Phase 56 was found exposed in this
  // public repo, treated as compromised, and blanked pending rotation (see
  // CLAUDE.md's Phase 56 section). The Demo Key route needed Google Cloud's
  // account-wide 2-Step Verification requirement satisfied first (see
  // CLAUDE.md's Phase 61 section) - once Marc enabled 2SV, this key was
  // obtained and added here. It's testing/prototyping-only per Google's own
  // docs (daily quota, pauses rather than charges if exceeded) and not yet
  // domain-restricted - both worth revisiting before any heavier production
  // use.
  googleMapsApiKey: "AIzaSyCw-tvRxNh5ahP3VbqBAOQMGeJJ6befaqc",
  // maptilerKey: created in MapTiler Cloud, named "taxdeed-scraper-site,"
  // restricted via "Allowed HTTP Origins" to rodz-taxdeeds.pages.dev only -
  // added by Marc himself, from his own machine, for the same reason the
  // Google key above had to be (this sandbox's own safety guardrails won't
  // let a session commit a live API key into git history, verified-safe or
  // not - see CLAUDE.md's Phase 60 section for the full story).
  maptilerKey: "WFuGKBBIcpvuVLPLpnca"
};
