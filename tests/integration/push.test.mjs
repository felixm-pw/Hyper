import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { onRequest } from "../../functions/_matrix/push/v1/notify.js";
import { target } from "../../relay/push.js";

const PUSH_KEY = execFileSync(process.execPath, ["scripts/push-key.mjs"], { encoding: "utf8" }).trim();
const b64 = (b) => Buffer.from(b).toString("base64url");
const utf8 = (s) => new TextEncoder().encode(s);
const site = "https://hyper.example";
const url = site + "/_matrix/push/v1/notify";

async function phone(endpoint = "https://web.push.apple.com/abc") {
  const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const p256dh = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { keys, p256dh, auth, device: { app_id: "hyper.web.push", pushkey: b64(p256dh), data: { format: "event_id_only", endpoint, auth: b64(auth) } } };
}
const ask = (body, env = { PUSH_KEY }, init = {}) =>
  onRequest({ env, request: new Request(url, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), ...init }) });
const note = (devices, more = {}) => ({ notification: { event_id: "$e", room_id: "!r:x", devices, ...more } });

/** Answer the push service's side, and return what it was sent. */
async function during(status, fn) {
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (to, init) => (sent.push({ to: String(to), ...init }), new Response(null, { status }));
  try { return [await fn(), sent]; } finally { globalThis.fetch = real; }
}

async function hkdf(salt, input, info, n) {
  const k = await crypto.subtle.importKey("raw", input, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, n * 8));
}
/** What the phone does with it (RFC 8291, from the receiving end). */
async function decrypt(body, p) {
  const salt = body.slice(0, 16), sender = body.slice(21, 21 + body[20]), sealed = body.slice(21 + body[20]);
  const theirs = await crypto.subtle.importKey("raw", sender, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, p.keys.privateKey, 256);
  const input = await hkdf(p.auth, shared, Buffer.concat([utf8("WebPush: info\0"), p.p256dh, sender]), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, input, utf8("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
  const iv = await hkdf(salt, input, utf8("Content-Encoding: nonce\0"), 12);
  const text = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, sealed));
  assert.equal(text.at(-1), 2);
  return new TextDecoder().decode(text.slice(0, -1));
}

test("relay sends a phone just the chat, encrypted and signed", async () => {
  const p = await phone();
  const [answer, [sent]] = await during(201, () => ask(note([p.device], { sender_display_name: "Secret", content: { body: "secret" } })));
  assert.deepEqual(await answer.json(), { rejected: [] });
  assert.equal(sent.to, "https://web.push.apple.com/abc");
  assert.equal(await decrypt(sent.body, p), '{"room":"!r:x"}');

  const [, jwt, k] = sent.headers.authorization.match(/^vapid t=(.+), k=(.+)$/);
  assert.equal(k, (await (await ask(undefined, undefined, { method: "GET", body: undefined })).json()).key);
  const [head, claims, signature] = jwt.split(".");
  const key = await crypto.subtle.importKey("raw", Buffer.from(k, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(signature, "base64url"), utf8(head + "." + claims)));
  const { aud, sub, exp } = JSON.parse(Buffer.from(claims, "base64url"));
  assert.deepEqual([aud, sub], ["https://web.push.apple.com", site]);
  assert.ok(exp > Date.now() / 1000 && exp < Date.now() / 1000 + 86400);
});

test("relay only contacts the known push services", async () => {
  for (const good of ["https://web.push.apple.com/x", "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x"])
    assert.ok(target((await phone(good)).device), good);
  for (const bad of ["http://web.push.apple.com/x", "https://push.apple.com.evil.test/x", "https://evilpush.apple.com.test/", "https://notpush.apple.com/", "https://127.0.0.1/", "https://web.push.apple.com:8443/", "https://a:b@web.push.apple.com/", "nonsense"]) {
    const p = await phone(bad);
    const [answer, sent] = await during(201, () => ask(note([p.device])));
    assert.deepEqual(await answer.json(), { rejected: [p.device.pushkey] }, bad);
    assert.equal(sent.length, 0, bad);
  }
});

test("relay drops phones that are gone and asks for a retry when a service is down", async () => {
  const p = await phone();
  for (const status of [404, 410]) assert.deepEqual(await (await during(status, () => ask(note([p.device]))))[0].json(), { rejected: [p.device.pushkey] });
  for (const status of [429, 503]) assert.equal((await during(status, () => ask(note([p.device]))))[0].status, 502);
});

test("relay ignores read updates, bad requests and a missing key", async () => {
  const p = await phone();
  const [answer, sent] = await during(201, () => ask({ notification: { counts: { unread: 0 }, devices: [p.device] } }));
  assert.deepEqual(await answer.json(), { rejected: [] });
  assert.equal(sent.length, 0);
  for (const bad of ["{", "{}", "null", JSON.stringify(note(Array(11).fill(p.device))), "x".repeat(40_000)]) assert.equal((await ask(bad)).status, 400);
  assert.equal((await ask(note([]), {})).status, 503);
  assert.equal((await ask(note([]), { PUSH_KEY: "nope" })).status, 503);
});
