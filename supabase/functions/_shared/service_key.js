// supabase/functions/_shared/service_key.js
//
// The server key the Edge Functions use, in one place. Supabase gives every
// function SUPABASE_SECRET_KEYS, a JSON object of the project's secret keys by
// name (the first one is called "default"). SUPABASE_SERVICE_ROLE_KEY is the
// older variable and only the fallback. Pure JS with the environment reader
// injected, so node --test runs it (tests/billing/service_key.test.mjs).
// Never log what this returns.

const text = (v) => (typeof v === "string" ? v.trim() : "");

// getEnv(name) -> string | undefined, e.g. (n) => Deno.env.get(n).
// -> the key, or "" when none is set.
export function serviceKey(getEnv) {
  let keys = null;
  try { keys = JSON.parse(getEnv("SUPABASE_SECRET_KEYS") || "null"); } catch { keys = null; }
  if (keys && typeof keys === "object" && !Array.isArray(keys)) {
    const found = text(keys.default) || Object.values(keys).map(text).find(Boolean);
    if (found) return found;
  }
  return text(getEnv("SUPABASE_SERVICE_ROLE_KEY"));
}
