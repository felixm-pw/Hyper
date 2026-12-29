// The notification relay (a Matrix "push gateway"). A person's Matrix server
// tells it that something new arrived; it passes that on to Apple's, Google's
// or Mozilla's push service, which wakes the phone.
//
// It keeps nothing. Where to send comes with every request: the phone saved it
// on its own Matrix account (src/platform/web/push.ts). Matrix servers are
// asked for "event_id_only", so no names or message text arrive here, and what
// is passed on is encrypted for that phone.
//
// One secret, PUSH_KEY (see scripts/push-key.mjs), proves to the push services
// that a notification comes from Hyper.

/** Only these are ever contacted, so nobody can point the relay elsewhere. */
const SERVICES = [
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^(fcm\.googleapis|jmt17\.google)\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
];
const MAX_BODY = 32_000;
const MAX_DEVICES = 10;

const utf8 = new TextEncoder();
const unbase64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const base64 = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });

/** The secret, and the public half phones subscribe with. */
function readKey(secret) {
  const { kty, crv, x, y, d } = JSON.parse(secret);
  const jwk = { kty, crv, x, y, d };
  return { jwk, publicKey: base64(join(new Uint8Array([4]), unbase64(x), unbase64(y))) };
}

/** Where a phone's notifications go, or null if it isn't a real push address. */
export function target(device) {
  try {
    const url = new URL(device.data.endpoint);
    const p256dh = unbase64(device.pushkey);
    const auth = unbase64(device.data.auth);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    if (!SERVICES.some((s) => s.test(url.hostname))) return null;
    if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) return null;
    return { url, p256dh, auth };
  } catch {
    return null;
  }
}

async function hkdf(salt, input, info, length) {
  const key = await crypto.subtle.importKey("raw", input, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** Encrypt for one phone (RFC 8291, aes128gcm). */
export async function encrypt(text, { p256dh, auth }) {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const theirs = await crypto.subtle.importKey("raw", p256dh, curve, false, []);
  const ours = await crypto.subtle.generateKey(curve, true, ["deriveBits"]);
  const ourPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ours.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, ours.privateKey, 256));
  const input = await hkdf(auth, shared, join(utf8.encode("WebPush: info\0"), p256dh, ourPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw", await hkdf(salt, input, utf8.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"],
  );
  const iv = await hkdf(salt, input, utf8.encode("Content-Encoding: nonce\0"), 12);
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(utf8.encode(text), new Uint8Array([2])));
  // salt, record size (4096), our public key, then the message
  return join(salt, new Uint8Array([0, 0, 16, 0, ourPublic.length]), ourPublic, new Uint8Array(sealed));
}

/** Proof that this comes from Hyper (RFC 8292). */
async function authorization({ jwk, publicKey }, url, site) {
  const part = (o) => base64(utf8.encode(JSON.stringify(o)));
  const claims =
    part({ typ: "JWT", alg: "ES256" }) + "." +
    part({ aud: url.origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site });
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8.encode(claims));
  return `vapid t=${claims}.${base64(new Uint8Array(signature))}, k=${publicKey}`;
}

/** "sent", "gone" (that phone no longer wants them) or "retry". */
async function send(to, message, urgent, key, site) {
  try {
    const response = await fetch(to.url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: await authorization(key, to.url, site),
        "content-type": "application/octet-stream",
        "content-encoding": "aes128gcm",
        ttl: "86400",
        urgency: urgent ? "high" : "normal",
      },
      body: await encrypt(message, to),
    });
    if (response.status === 404 || response.status === 410) return "gone";
    if (response.status === 429 || response.status >= 500) return "retry";
    // Anything else won't get better by trying again (a changed key, say).
    // The phone signs up afresh the next time Hyper opens there.
    if (!response.ok) console.error("push service refused", to.url.hostname, response.status);
    return "sent";
  } catch {
    return "retry";
  }
}

export async function handle(request, env) {
  if (!["GET", "POST"].includes(request.method)) return json({ errcode: "M_UNRECOGNIZED", error: "Not allowed" }, 405);
  if (!env.PUSH_KEY) return json({ errcode: "M_UNKNOWN", error: "Notifications aren't set up here" }, 503);
  let key;
  try {
    key = readKey(env.PUSH_KEY);
  } catch {
    console.error("PUSH_KEY isn't a key made by scripts/push-key.mjs");
    return json({ errcode: "M_UNKNOWN", error: "Notifications aren't set up here" }, 503);
  }
  if (request.method === "GET") return json({ key: key.publicKey });

  let notification;
  try {
    if (Number(request.headers.get("content-length")) > MAX_BODY) throw 0;
    const text = await request.text();
    if (text.length > MAX_BODY) throw 0;
    notification = JSON.parse(text).notification;
    if (!Array.isArray(notification.devices) || notification.devices.length > MAX_DEVICES) throw 0;
  } catch {
    return json({ errcode: "M_BAD_JSON", error: "Not a notification" }, 400);
  }
  // Without an event it's only "you've read things elsewhere". Phones must show
  // something for every push, so that isn't passed on.
  if (typeof notification.event_id !== "string" || typeof notification.room_id !== "string") return json({ rejected: [] });

  const message = JSON.stringify({ room: notification.room_id.slice(0, 255) });
  const results = await Promise.all(
    notification.devices.map(async (device) => {
      const to = target(device);
      const result = to ? await send(to, message, notification.prio !== "low", key, new URL(request.url).origin) : "gone";
      return { pushkey: device?.pushkey, result };
    }),
  );
  // Asks the Matrix server to try again later. With several phones that could
  // repeat one, but servers send for one phone at a time.
  if (results.some((r) => r.result === "retry")) return json({ errcode: "M_UNKNOWN", error: "Try again later" }, 502);
  return json({ rejected: results.filter((r) => r.result === "gone" && typeof r.pushkey === "string").map((r) => r.pushkey) });
}
