// The one key helper of the Edge Functions: node --test tests/billing/service_key.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { serviceKey } from "../../supabase/functions/_shared/service_key.js";

const env = (o) => (n) => o[n];
const OLD = { SUPABASE_SERVICE_ROLE_KEY: "fake-old" };
const keys = (v) => ({ ...OLD, SUPABASE_SECRET_KEYS: typeof v === "string" ? v : JSON.stringify(v) });

test("the secret named default is used first", () => {
  assert.equal(serviceKey(env(keys({ other: "fake-other", default: "fake-default" }))), "fake-default");
});

test("without a default, the first secret is used", () => {
  assert.equal(serviceKey(env(keys({ jobs: "fake-jobs", other: "fake-other" }))), "fake-jobs");
  assert.equal(serviceKey(env(keys({ default: " ", empty: "", n: 5, jobs: "fake-jobs" }))), "fake-jobs");
});

test("missing, malformed or empty falls back to the older variable", () => {
  assert.equal(serviceKey(env(OLD)), "fake-old");
  for (const bad of ["", "{", "null", "5", '"text"', "[]", '["fake-a"]', "{}", '{"default":null}']) {
    assert.equal(serviceKey(env(keys(bad))), "fake-old", bad);
  }
});

test("nothing set gives an empty string, never undefined", () => {
  assert.equal(serviceKey(env({})), "");
});

test("every function takes the key from the helper, never from the variable itself", () => {
  const root = new URL("../../supabase/functions/", import.meta.url);
  const files = readdirSync(root).filter((d) => d !== "_shared").map((d) => `${d}/index.ts`).filter((f) => existsSync(new URL(f, root)));
  files.push(...readdirSync(new URL("_shared/", root)).filter((f) => f.endsWith(".ts")).map((f) => `_shared/${f}`));
  let users = 0;
  for (const f of files) {
    const src = readFileSync(new URL(f, root), "utf8");
    assert.doesNotMatch(src, /env\.get\(\s*["']SUPABASE_(SERVICE_ROLE_KEY|SECRET_KEYS|ANON_KEY)/, f);
    if (/createClient\(/.test(src)) { users++; assert.match(src, /serviceKey\(\(n\) => Deno\.env\.get\(n\)\)/, f); }
  }
  assert.ok(users >= 10, String(users));
});
