// supabase/functions/_shared/push_core.js
//
// Push notifications (migration 054). Standard Web Push with nothing but
// WebCrypto: VAPID (RFC 8292) says who is sending, aes128gcm (RFC 8291 / 8188)
// encrypts the text for one device, so the browser's push service cannot read
// it. Pure JS with injected I/O: node --test runs it
// (tests/billing/push_alerts.test.mjs) and push-alerts/index.ts only wires it.
//
// Who gets a push, when, and the counts in it are decided by the database
// (claim_push_alerts), never by a request. A lock screen is public: the text
// holds counts and places, never an address, a name or an e-mail.

const enc = new TextEncoder();
const SUBJECT = "https://taxacq.com";              // VAPID "sub": who runs the sender
const TIMEOUT_MS = 10000;
export const FALLBACK_PATH = "/#/alerts";

export const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export function unb64url(text) {
  const s = atob(String(text).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

// The browsers' own push services, and nothing else: the sender can never be
// pointed at another server. The same list as push_endpoint_ok() (054).
const ENDPOINT = /^https:\/\/(fcm\.googleapis\.com|([a-z0-9-]+\.)+push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)\/[A-Za-z0-9._~:/?@!$&()*+,;=%-]+$/;
export function endpointOk(text) { return typeof text === "string" && text.length <= 1000 && ENDPOINT.test(text); }

// ---- keys ----
export async function newKeyPair(subtle = crypto.subtle) {
  const k = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { public_key: b64url(await subtle.exportKey("raw", k.publicKey)), private_key: (await subtle.exportKey("jwk", k.privateKey)).d };
}
function jwk(publicKey, d) {
  const raw = unb64url(publicKey);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error("bad_public_key");
  return { kty: "EC", crv: "P-256", x: b64url(raw.slice(1, 33)), y: b64url(raw.slice(33)), ...(d ? { d } : {}), ext: true };
}

// The stored pair, or a new one. Two first calls at once: the database keeps
// one pair and hands the same one to both.
export async function ensureKeys(db) {
  const have = await db.keys();
  if (have) return have;
  const made = await newKeyPair();
  return await db.storeKeys(made.public_key, made.private_key);
}

// ---- "who is sending" (RFC 8292) ----
export async function vapidHeader(endpoint, keys, nowMs = Date.now()) {
  const part = (o) => b64url(enc.encode(JSON.stringify(o)));
  const body = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: SUBJECT })}`;
  const key = await crypto.subtle.importKey("jwk", jwk(keys.public_key, keys.private_key), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(body));
  return `vapid t=${body}.${b64url(sig)}, k=${keys.public_key}`;
}

// ---- the text, for one device only (RFC 8291) ----
// `fixed` (the salt and the sender's one-time pair) is for the RFC's test vector.
export async function encryptFor(device, plaintext, fixed = null) {
  const ecdh = { name: "ECDH", namedCurve: "P-256" };
  const theirRaw = unb64url(device.p256dh), secret = unb64url(device.auth);
  if (secret.length !== 16) throw new Error("bad_auth_secret");
  const theirs = await crypto.subtle.importKey("raw", theirRaw, ecdh, false, []);
  let mine, mineRaw;
  if (fixed) {
    mine = await crypto.subtle.importKey("jwk", jwk(fixed.public_key, fixed.private_key), ecdh, false, ["deriveBits"]);
    mineRaw = unb64url(fixed.public_key);
  } else {
    const pair = await crypto.subtle.generateKey(ecdh, true, ["deriveBits"]);
    mine = pair.privateKey;
    mineRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  }
  const salt = fixed ? unb64url(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (ikm, saltBytes, info, bytes) => {
    const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: saltBytes, info }, k, bytes * 8));
  };
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine, 256));
  const ikm = await hkdf(shared, secret, concat(enc.encode("WebPush: info\0"), theirRaw, mineRaw), 32);
  const key = await hkdf(ikm, salt, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, enc.encode("Content-Encoding: nonce\0"), 12);
  const data = typeof plaintext === "string" ? enc.encode(plaintext) : plaintext;
  if (data.length > 3000) throw new Error("too_long");
  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(data, new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0, mineRaw.length]), mineRaw, sealed);   // record size 4096
}

// ---- the words ----
const clean = (v) => String(v ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
export function placeText(p) {
  const county = clean(p.county), state = clean(p.state);
  if (!county) return state;
  const unit = /\b(county|parish|city)$/i.test(county) ? "" : state === "LA" ? " Parish" : " County";
  return `${county}${unit}${state ? `, ${state}` : ""}`;
}
export function pushMessage(row) {
  const m = Number(row.matches) || 0, c = Number(row.changes) || 0;
  const places = Array.isArray(row.places) ? row.places : [], count = Number(row.place_count) || places.length;
  const where = count === 1 && places[0] ? ` in ${placeText(places[0])}` : count > 1 ? ` in ${count.toLocaleString("en-US")} ${places.every((p) => p.state === "LA") ? "parishes" : "counties"}` : "";
  const n = (v) => v.toLocaleString("en-US");
  const news = m ? `${n(m)} new listing${m === 1 ? "" : "s"}` : "";
  const changed = c ? `${n(c)} change${c === 1 ? "" : "s"} on your watchlist` : "";
  const states = [...new Set(places.map((p) => p.state))];
  const page = states.length === 1 && count <= places.length && /^[A-Z]{2}$/.test(states[0]) && states[0] !== "FL" ? states[0].toLowerCase() : "";
  return { title: "TAXACQ", body: news && changed ? `${news} and ${changed}${where}` : `${news || changed || "You have new alerts"}${where}`,
    tag: `alerts-${row.batch_id}`, url: `/${page}#/alerts` };
}

// One device. "gone": its service says the address no longer exists.
export async function sendPush(fetchFn, device, message, keys, { sendUntil, nowMs = Date.now() }) {
  if (!endpointOk(device.endpoint)) return "gone";
  const ttl = Math.floor((sendUntil - nowMs) / 1000);
  if (!(ttl > 0)) return "refused";                   // the quiet hours began meanwhile
  const auth = await vapidHeader(device.endpoint, keys, nowMs);   // a broken key pair stops the run: it is no fault of the device
  let body;
  try { body = await encryptFor(device, JSON.stringify(message)); }
  catch { return "gone"; }                            // values no browser gave us: nothing can ever be sent to it
  try {
    const res = await fetchFn(device.endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), body,
      headers: { Authorization: auth, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl), Urgency: "normal" } });
    if (res.status >= 200 && res.status < 300) return "sent";
    return res.status === 404 || res.status === 410 ? "gone" : "refused";
  } catch { return "maybe"; }                         // no answer: it may have arrived
}

const mode = (v) => (v === "on" || v === "test" ? v : "off");
// One processing call. Returns counts only.
// db: { mode, keys, storeKeys, preview, claim(limit), finish(batch, outcome, goneIds) }
export async function runPushAlerts({ dryRun = false, db, fetchFn, limit = 50, now = () => Date.now() }) {
  if (dryRun) { const p = (await db.preview()) || {}; return { ...p, mode: "dry_run", sending: mode(p.sending) }; }
  // The pair is made on the first call, also while push is off: the app needs the public key before anybody can turn it on.
  const keys = await ensureKeys(db);
  const sending = mode(await db.mode());
  const counts = { mode: "send", sending, claimed: 0, sent: 0, failed: 0, unknown: 0, devices: 0, removed: 0 };
  if (sending === "off") return counts;
  const rows = (await db.claim(limit)) || [];
  counts.claimed = rows.length;
  for (const r of rows) {
    const devices = Array.isArray(r.devices) ? r.devices : [];
    const message = pushMessage(r), sendUntil = Date.parse(r.send_until);
    const got = await Promise.all(devices.map((d) => sendPush(fetchFn, d, message, keys, { sendUntil, nowMs: now() })));
    const gone = devices.filter((_, i) => got[i] === "gone").map((d) => d.id);
    const outcome = got.includes("sent") ? "sent" : got.includes("maybe") ? "unknown" : "failed";
    counts.devices += got.filter((x) => x === "sent").length;
    counts.removed += gone.length;
    counts[outcome]++;
    await db.finish(r.batch_id, outcome, gone);
  }
  return counts;
}
