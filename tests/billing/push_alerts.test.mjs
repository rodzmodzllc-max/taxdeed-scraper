// node --test tests/billing/push_alerts.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { b64url, unb64url, encryptFor, endpointOk, ensureKeys, newKeyPair, placeText, pushMessage, runPushAlerts, sendPush,
  vapidHeader } from "../../supabase/functions/_shared/push_core.js";

// RFC 8291, section 5 and appendix A.
const RFC = {
  text: "When I grow up, I want to be a watermelon",
  as: { public_key: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
    private_key: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", salt: "DGv6ra1nlYgDCS1FRnbzlw" },
  ua: { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

test("the encryption gives the RFC 8291 example, byte for byte", async () => {
  assert.equal(b64url(await encryptFor(RFC.ua, RFC.text, RFC.as)), RFC.body);
});

// A browser's side: its own key pair and secret, and the decryption.
async function browser(endpoint = "https://fcm.googleapis.com/fcm/send/abc", id = "d1") {
  const k = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (ikm, salt, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info },
    await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const e = (s) => Buffer.from(s);
  const open = async (body) => {
    const b = Buffer.from(body), salt = b.subarray(0, 16), mine = b.subarray(21, 86);
    const sender = await crypto.subtle.importKey("raw", mine, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: sender }, k.privateKey, 256));
    const ikm = await hkdf(shared, auth, Buffer.concat([e("WebPush: info\0"), pub, mine]), 32);
    const key = await crypto.subtle.importKey("raw", await hkdf(ikm, salt, e("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
    const out = Buffer.from(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hkdf(ikm, salt, e("Content-Encoding: nonce\0"), 12) }, key, b.subarray(86)));
    assert.equal(out.at(-1), 2);
    return out.subarray(0, -1).toString("utf8");
  };
  return { device: { id, endpoint, p256dh: b64url(pub), auth: b64url(auth) }, open };
}

test("the signature names the push service and verifies with the public key", async () => {
  const keys = await newKeyPair();
  assert.match(keys.public_key, /^B[A-Za-z0-9_-]{86}$/); assert.match(keys.private_key, /^[A-Za-z0-9_-]{43}$/);
  const now = Date.UTC(2026, 11, 7, 15);
  const h = await vapidHeader("https://web.push.apple.com/QGuQyavXutnMH9n2?x=1", keys, now);
  const [, head, body, sig, k] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
  assert.equal(k, keys.public_key);
  assert.deepEqual(JSON.parse(Buffer.from(unb64url(head))), { typ: "JWT", alg: "ES256" });
  const claims = JSON.parse(Buffer.from(unb64url(body)));
  assert.equal(claims.aud, "https://web.push.apple.com"); assert.equal(claims.sub, "https://taxacq.com");
  assert.ok(claims.exp > now / 1000 && claims.exp <= now / 1000 + 86400);
  const pub = await crypto.subtle.importKey("raw", unb64url(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64url(sig), Buffer.from(`${head}.${body}`)));
});

// The same list is put to push_endpoint_ok() by tests/python/test_migration_054_push_alerts.py.
const { good: GOOD, bad: BAD } = JSON.parse(fs.readFileSync(new URL("./fixtures/push_endpoints.json", import.meta.url), "utf8"));
test("only the browsers' own push services are accepted, here and in the database", () => {
  for (const u of GOOD) assert.ok(endpointOk(u), u);
  for (const u of BAD) assert.ok(!endpointOk(u), u);
  assert.ok(!endpointOk(null));
});

test("the text: counts and places, never an address, a name or an e-mail", () => {
  const row = { batch_id: "b", matches: 3, changes: 0, place_count: 1, places: [{ state: "FL", county: "Polk" }], address: "12 TEST ST", email: "a@example.com" };
  assert.deepEqual(pushMessage(row), { title: "TAXACQ", body: "3 new listings in Polk County, FL", tag: "alerts-b", url: "/#/alerts" });
  assert.equal(pushMessage({ ...row, matches: 1, changes: 2 }).body, "1 new listing and 2 changes on your watchlist in Polk County, FL");
  assert.equal(pushMessage({ ...row, matches: 0, changes: 1, places: [{ state: "LA", county: "East Baton Rouge" }] }).body, "1 change on your watchlist in East Baton Rouge Parish, LA");
  assert.equal(pushMessage({ ...row, place_count: 4, places: [{ state: "TX", county: "Bexar" }, { state: "FL", county: "Bay" }, { state: "TX", county: "Harris" }, { state: "TX", county: "Travis" }] }).body, "3 new listings in 4 counties");
  assert.equal(pushMessage({ ...row, places: [{ state: "TX", county: "Bexar" }] }).url, "/tx#/alerts");
  assert.equal(placeText({ state: "MO", county: "St. Louis City" }), "St. Louis City, MO");
  assert.equal(placeText({ state: "FL", county: "A\nB" }), "A B County, FL");
});

const answer = (status) => async () => ({ status });
test("one device: what the push service's answer means", async () => {
  const keys = await newKeyPair(), { device, open } = await browser();
  const now = Date.UTC(2026, 11, 7, 18), o = { sendUntil: now + 3600e3, nowMs: now };
  const calls = [];
  const spy = async (u, q) => { calls.push([u, q]); return { status: 201 }; };
  assert.equal(await sendPush(spy, device, { body: "Hello" }, keys, o), "sent");
  const [url, q] = calls[0];
  assert.equal(url, device.endpoint); assert.equal(q.redirect, "manual"); assert.equal(q.headers.TTL, "3600"); assert.equal(q.headers["Content-Encoding"], "aes128gcm");
  assert.deepEqual(JSON.parse(await open(q.body)), { body: "Hello" });
  for (const [status, want] of [[200, "sent"], [404, "gone"], [410, "gone"], [400, "refused"], [403, "refused"], [429, "refused"], [500, "refused"], [302, "refused"]]) {
    assert.equal(await sendPush(answer(status), device, {}, keys, o), want, String(status));
  }
  assert.equal(await sendPush(async () => { throw new Error("timeout"); }, device, {}, keys, o), "maybe");
  const never = async () => { throw new Error("must not be called"); };
  assert.equal(await sendPush(never, { ...device, endpoint: "https://169.254.169.254/x" }, {}, keys, o), "gone");
  assert.equal(await sendPush(never, { ...device, p256dh: "AAAA" }, {}, keys, o), "gone");
  assert.equal(await sendPush(never, device, {}, keys, { sendUntil: now, nowMs: now }), "refused");        // 9 PM
  assert.equal(await sendPush(never, device, {}, keys, { sendUntil: NaN, nowMs: now }), "refused");
  await assert.rejects(sendPush(never, device, {}, { public_key: "AAAA", private_key: "x" }, o));          // a broken key pair never removes a device
});

function fakeDb(rows, mode = "on", keys = null) {
  const log = [];
  const db = { log, stored: keys, mode: async () => mode, keys: async () => db.stored,
    storeKeys: async (p, s) => { log.push("store"); db.stored = db.stored || { public_key: p, private_key: s }; return db.stored; },
    preview: async () => { log.push("preview"); return { sending: mode, quiet_hours: false, key: !!db.stored, people: 1, alerts: 2 }; },
    claim: async () => { log.push("claim"); return rows; }, finish: async (...a) => { log.push(a); return true; } };
  return db;
}

test("a dry run writes nothing; the first real run makes one key pair, also while push is off", async () => {
  const never = async () => { throw new Error("must not send"); };
  let db = fakeDb([], "off");
  assert.deepEqual(await runPushAlerts({ dryRun: true, db, fetchFn: never }), { mode: "dry_run", sending: "off", quiet_hours: false, key: false, people: 1, alerts: 2 });
  assert.deepEqual(db.log, ["preview"]);
  for (const m of ["off", null, "ON", true]) {
    db = fakeDb([{}], m);
    const c = await runPushAlerts({ db, fetchFn: never });
    assert.equal(c.sending, "off"); assert.equal(c.claimed, 0); assert.deepEqual(db.log, ["store"]);
  }
  await runPushAlerts({ db, fetchFn: never });
  assert.deepEqual(db.log, ["store"], "made once");
  // Two first calls at once: both read "no pair", both use the one the database kept.
  const race = fakeDb([]); race.keys = async () => null;
  const [a, b] = await Promise.all([ensureKeys(race), ensureKeys(race)]);
  assert.deepEqual(a, b);
});

test("one grouped push a person, to each of their devices; the outcome and the dead addresses are recorded", async () => {
  const one = await browser("https://fcm.googleapis.com/fcm/send/1", "d1"), two = await browser("https://web.push.apple.com/2", "d2");
  const row = (o = {}) => ({ batch_id: "b", send_until: "2026-12-08T02:00:00Z", matches: 3, changes: 0, place_count: 1, places: [{ state: "FL", county: "Polk" }], devices: [one.device, two.device], ...o });
  const run = async (status, rows = [row()]) => {
    const db = fakeDb(rows), bodies = {};
    const fetchFn = async (u, q) => { bodies[u.endsWith("1") ? 1 : 2] = q.body; const s = status[u.endsWith("1") ? 0 : 1]; if (!s) throw new Error("net"); return { status: s }; };
    const counts = await runPushAlerts({ db, fetchFn, now: () => Date.UTC(2026, 11, 7, 18) });
    return { counts, last: db.log.at(-1), bodies };
  };
  const ok = await run([201, 410]);
  assert.deepEqual(ok.last, ["b", "sent", ["d2"]]);
  assert.deepEqual(ok.counts, { mode: "send", sending: "on", claimed: 1, sent: 1, failed: 0, unknown: 0, devices: 1, removed: 1 });
  assert.equal(JSON.parse(await one.open(ok.bodies[1])).body, "3 new listings in Polk County, FL");
  assert.equal(JSON.parse(await two.open(ok.bodies[2])).body, "3 new listings in Polk County, FL");
  assert.deepEqual((await run([500, 429])).last, ["b", "failed", []]);         // refused: its alerts are free again
  assert.deepEqual((await run([500, 0])).last, ["b", "unknown", []]);          // may have arrived: never sent again
  assert.deepEqual((await run([404, 410])).last, ["b", "failed", ["d1", "d2"]]);
});

test("the function reads no request body, only the two variables Supabase provides, and logs counts", () => {
  const ts = fs.readFileSync(new URL("../../supabase/functions/push-alerts/index.ts", import.meta.url), "utf8");
  assert.deepEqual([...ts.matchAll(/Deno\.env\.get\("(\w+)"\)/g)].map((m) => m[1]).sort(), ["SUPABASE_URL"]);   // and the key, through _shared/service_key.js
  assert.ok(!/req\.(json|formData|text|arrayBuffer)\(/.test(ts));
  assert.deepEqual([...ts.matchAll(/q\.(?:get|has)\("(\w+)"\)/g)].map((m) => m[1]).sort(), ["action", "dry_run"]);
});
