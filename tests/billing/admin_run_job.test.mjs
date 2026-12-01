// supabase/functions/_shared/admin_run_job_core.js: the admin area's
// "Run a harvest now" may start only allow-listed jobs on main, and shows only
// a run summary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JOBS, dispatchRequest, handle, summarizeRuns, validateJob } from "../../supabase/functions/_shared/admin_run_job_core.js";

test("only allow-listed jobs, never all or a write-confirmed mode", () => {
  for (const j of Object.keys(JOBS)) assert.equal(validateJob(j), j);
  for (const j of ["all", "backup", "registry", "geocode", "storage", "", null, undefined, "laft; rm -rf"]) assert.equal(validateJob(j), null);
});

test("the dispatch request targets main of the one workflow with the job input only", () => {
  const { url, init } = dispatchRequest("laft", "tok");
  assert.equal(url, "https://api.github.com/repos/rodzmodzllc-max/taxdeed-scraper/actions/workflows/harvest-and-sync.yml/dispatches");
  assert.equal(init.method, "POST");
  assert.deepEqual(JSON.parse(init.body), { ref: "main", inputs: { job: "laft" } });
  assert.equal(init.headers.authorization, "Bearer tok");
  assert.throws(() => dispatchRequest("all", "tok"), /job_not_allowed/);
});

test("without the token nothing is requested", async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return { ok: true, status: 204 }; };
  assert.deepEqual((await handle({ action: "dispatch", job: "laft", token: "", fetchImpl })).body, { error: "not_configured" });
  assert.equal(called, false);
  const jobs = await handle({ action: "jobs", token: "", fetchImpl });
  assert.equal(jobs.body.configured, false);
});

test("a refused job never reaches GitHub; a started one reports its name", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push([url, init]); return { ok: false, status: 204 }; };
  assert.equal((await handle({ action: "dispatch", job: "all", token: "t", fetchImpl })).status, 400);
  assert.equal(calls.length, 0);
  assert.deepEqual((await handle({ action: "dispatch", job: "deeds", token: "t", fetchImpl })).body, { started: "deeds" });
  assert.equal(calls.length, 1);
});

test("runs are summarized, never passed through", () => {
  const out = summarizeRuns({ workflow_runs: [{ id: 1, event: "workflow_dispatch", status: "completed", conclusion: "success",
    created_at: "a", updated_at: "b", html_url: "https://github.com/x", display_title: "Harvest", head_commit: { author: { email: "x@y" } } }] });
  assert.deepEqual(Object.keys(out[0]).sort(), ["conclusion", "created_at", "event", "id", "status", "title", "updated_at", "url"]);
  assert.ok(!JSON.stringify(out).includes("x@y"));
});

test("the admin area offers exactly the function's jobs, with the same names", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../public/admin.js", import.meta.url), "utf8");
  const block = src.slice(src.indexOf("var RUN_JOBS = {"), src.indexOf("};", src.indexOf("var RUN_JOBS = {")) + 1);
  const admin = Function(`return (${block.replace("var RUN_JOBS = ", "")});`)();
  assert.deepEqual(admin, { ...JOBS });
});
