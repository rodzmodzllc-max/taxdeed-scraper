import test from "node:test";
import assert from "node:assert/strict";
import { handle, parseVisit, corsHeaders } from "../../supabase/functions/_shared/ref_visit_core.js";

test("a ref visit keeps only the ref and the page path", () => {
  assert.deepEqual(parseVisit(JSON.stringify({ ref: "FB-FLland", page: "/guides/fl/bay?x=1#y", ip: "1.2.3.4", ua: "x" })),
    { ref: "fb-flland", page: "/guides/fl/bay" });
  assert.deepEqual(parseVisit('{"ref":"facebook-dec26_dyk1"}'), { ref: "facebook-dec26_dyk1", page: "/" });
});

test("anything that is not a short code and a site path is refused", () => {
  for (const b of ['{"ref":""}', '{"ref":"a b"}', '{"ref":"ok","page":"https://evil.example/"}',
                   '{"ref":"ok","page":"/<script>"}', "not json", "", '{"ref":"' + "a".repeat(41) + '"}']) {
    assert.equal(parseVisit(b), null, b);
  }
});

test("only POST from the site's own origins stores a row", () => {
  const body = '{"ref":"fb-x","page":"/"}';
  assert.deepEqual(handle("POST", "https://taxacq.com", body), { status: 204, store: { ref: "fb-x", page: "/" } });
  assert.deepEqual(handle("POST", "", body), { status: 204, store: { ref: "fb-x", page: "/" } });
  assert.equal(handle("POST", "https://evil.example", body).store, null);
  assert.equal(handle("GET", "https://taxacq.com", "").status, 405);
  assert.equal(handle("OPTIONS", "https://taxacq.com", "").status, 204);
  assert.equal(corsHeaders("https://evil.example")["Access-Control-Allow-Origin"], undefined);
});
