// supabase/functions/_shared/verify_email.js
//
// "Verify your e-mail" for new password accounts (owner, 2026-12-30: "add a
// verify your email step so we can ensure no fake sign ups", switched on).
//
// How it works: self-signup asks Supabase Auth for a sign-up link with
// auth.admin.generateLink({ type: "signup" }) - this creates the account
// UNCONFIRMED and returns the link WITHOUT Supabase sending anything (its own
// sender allows only a few e-mails an hour, the reason self-signup exists).
// We send the link ourselves through Resend from info@taxacq.com. Opening it
// confirms the address and signs the person in (supabase-js reads the session
// off the URL). Until then Supabase Auth itself refuses a password sign-in
// ("Email not confirmed"), so a mistyped or invented address never gets in.
// "Send the link again" uses a magic link (type "magiclink") for an account
// still waiting for confirmation; opening it confirms the address too.
//
// Switch: app_settings key "email_verification", value {"mode": "on"}.
// Missing row or any other mode = off = the old behaviour (account created
// already confirmed, nothing sent).
//
// Pure JS so node --test can check it (tests/billing/verify_email.test.mjs).

export const VERIFY_EMAIL = Object.freeze({
  from: "TAXACQ <info@taxacq.com>",
  replyTo: "info@taxacq.com",
  subject: "Confirm your e-mail for TAXACQ",
  address: "6175 NW 167th Ave, Hialeah, FL 33015",
});

// The page the link returns to: the caller's own allowlisted origin plus the
// state page it signed up on ("/", "/tx.html", ...). Anything else -> "/".
export function verifyRedirect(origin, page) {
  const p = typeof page === "string" && /^\/([a-z]{2}\.html)?$/.test(page) ? page : "/";
  return `${origin}${p}`;
}

export function verifyModeOn(settingValue) {
  return !!settingValue && typeof settingValue === "object" && settingValue.mode === "on";
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// link: the action_link Supabase returned (https only, else refused).
export function renderVerifyEmail(link, firstName, cfg = VERIFY_EMAIL) {
  if (typeof link !== "string" || !/^https:\/\/[^\s"'<>]+$/.test(link)) throw new Error("bad_link");
  const name = typeof firstName === "string" && firstName.trim() ? firstName.trim().slice(0, 60) : "";
  const hi = name ? `Hi ${name},` : "Hi,";
  const text = [
    hi,
    "",
    "Please confirm your e-mail to finish creating your TAXACQ account. Open this link:",
    "",
    link,
    "",
    "The link signs you in. It works once and expires after a while; if it has expired, sign in with your e-mail and password and choose \"Send the link again\".",
    "",
    "If you did not create a TAXACQ account, ignore this e-mail and nothing happens.",
    "",
    "TAXACQ",
    cfg.address,
  ].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1d2a24;max-width:520px">
<p>${esc(hi)}</p>
<p>Please confirm your e-mail to finish creating your TAXACQ account.</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#1f4d3a;color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;display:inline-block">Confirm my e-mail</a></p>
<p style="font-size:13px;color:#55625b">The button signs you in. It works once and expires after a while; if it has expired, sign in with your e-mail and password and choose "Send the link again".</p>
<p style="font-size:13px;color:#55625b">If you did not create a TAXACQ account, ignore this e-mail and nothing happens.</p>
<p style="font-size:12px;color:#7a857f">TAXACQ · ${esc(cfg.address)}</p></div>`;
  return { subject: cfg.subject, text, html };
}

// The link Supabase handed back, from generateLink's { data } -> string | "".
export function actionLinkOf(data) {
  const l = data && data.properties && data.properties.action_link;
  return typeof l === "string" && l.startsWith("https://") ? l : "";
}
