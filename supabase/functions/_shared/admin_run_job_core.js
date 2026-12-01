// supabase/functions/_shared/admin_run_job_core.js
//
// The decision half of the admin-run-job function (owner, 2026-11-30: "need a
// refresh button for sources"): which harvest jobs an administrator may start
// from the admin area, and the exact GitHub request that starts one. Pure and
// node-testable (tests/billing/admin_run_job.test.mjs); index.ts only adds
// the admin check and the network calls.
//
// Only manual-dispatch jobs of .github/workflows/harvest-and-sync.yml that
// READ public county sources and sync them are offered. Never "all" (it would
// also start the backup and every other job at once), never "texas" outside
// its own entry, never a mode that writes without its own confirmation
// (registry apply, geocode apply, storage apply) - those stay in GitHub.

export const REPO = "rodzmodzllc-max/taxdeed-scraper";
export const WORKFLOW = "harvest-and-sync.yml";
export const REF = "main";

// job input value -> what the admin area calls it.
export const JOBS = Object.freeze({
  laft: "Available (Lands Available / LAFT lists)",
  deeds: "Auctions (Florida tax deed sales)",
  certificates: "Liens & certificates (Florida)",
  texas: "Texas (vendor and county lists)",
  expansion: "Other states (MI, WY, SC, CO, WI, MO, OK, PA, MN, TN, AZ)",
  outcomes: "Auction results",
  publication: "Publication gate (re-check what customers see)",
});

export function validateJob(job) {
  return typeof job === "string" && Object.prototype.hasOwnProperty.call(JOBS, job) ? job : null;
}

export function dispatchRequest(job, token) {
  const j = validateJob(job);
  if (!j) throw new Error("job_not_allowed");
  return {
    url: `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`,
    init: {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28", "user-agent": "taxacq-admin" },
      body: JSON.stringify({ ref: REF, inputs: { job: j } }),
    },
  };
}

export function runsRequest(token) {
  return {
    url: `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=8`,
    init: { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28", "user-agent": "taxacq-admin" } },
  };
}

// Only what the admin area shows - never the token, never the full payload.
export function summarizeRuns(json) {
  const runs = (json && Array.isArray(json.workflow_runs)) ? json.workflow_runs : [];
  return runs.slice(0, 8).map(r => ({
    id: r.id, event: r.event, status: r.status, conclusion: r.conclusion,
    created_at: r.created_at, updated_at: r.updated_at, url: r.html_url,
    title: r.display_title || r.name || "",
  }));
}

// action: "jobs" | "runs" | "dispatch". The token is a server secret.
export async function handle({ action, job, token, fetchImpl }) {
  if (action === "jobs") return { status: 200, body: { jobs: JOBS, configured: !!token } };
  if (!token) return { status: 503, body: { error: "not_configured" } };
  if (action === "runs") {
    const { url, init } = runsRequest(token);
    const r = await fetchImpl(url, init);
    if (!r.ok) return { status: 502, body: { error: "github_" + r.status } };
    return { status: 200, body: { runs: summarizeRuns(await r.json()) } };
  }
  if (action === "dispatch") {
    if (!validateJob(job)) return { status: 400, body: { error: "job_not_allowed" } };
    const { url, init } = dispatchRequest(job, token);
    const r = await fetchImpl(url, init);
    if (r.status !== 204 && !r.ok) return { status: 502, body: { error: "github_" + r.status } };
    return { status: 200, body: { started: job } };
  }
  return { status: 400, body: { error: "unknown_action" } };
}
