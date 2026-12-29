// Makes the secret the notification relay needs: `npm run push-key`. Paste the
// line it prints into Cloudflare as PUSH_KEY (docs/web.md). Keep it private,
// and don't make another later: phones would have to sign up again.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
console.log(JSON.stringify({ kty, crv, x, y, d }));
