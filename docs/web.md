# Hyper Web

Hyper Web is a static client in development. Review the [release checklist](web-follow-ups.md) before inviting people to use it with private accounts.

## Run locally

Use Node 24 and npm from the repository root. The web build requires no Rust toolchain.

```sh
npm ci
npm run dev:web
```

Open http://localhost:1421/. The desktop development server uses port 1420. Production-only features such as the service worker require a production build.

```sh
npm run build:web
npm run preview:web
```

Open http://localhost:4173/. Use localhost or HTTPS for Web Crypto, Web Locks, microphone access and service workers. The application expects the root path of a dedicated origin.

## Browser sign-in on Windows

On HTTP localhost Hyper uses Matrix SSO if the homeserver advertises it. On HTTPS Hyper tries OAuth with PKCE first and falls back to advertised Matrix SSO if dynamic client registration fails. Some providers restrict registration to public domains or approved clients.

For local OAuth testing, use a trusted localhost certificate. If you already have one, place its PEM certificate and key in the paths below. Otherwise, with [mkcert](https://github.com/FiloSottile/mkcert) installed, the following PowerShell commands create a local development CA, install it in your trust store and issue a localhost certificate. Only install a local CA on a machine you control. Keep the CA key and server key private.

```powershell
mkcert -install
New-Item -ItemType Directory -Force "$HOME/.hyper-certs"
mkcert -cert-file "$HOME/.hyper-certs/localhost.pem" -key-file "$HOME/.hyper-certs/localhost-key.pem" localhost
npm run dev:web:https
```

Open https://localhost:1422/ in a browser that trusts the certificate. This origin has separate browser storage from http://localhost:1421/. The production Pages site already uses HTTPS.

## Cloudflare Pages

| Setting | Value |
| --- | --- |
| Framework preset | None |
| Production branch | `master` |
| Root directory | Repository root |
| Build command | `npm run build:web` |
| Output directory | `dist-web` |
| Environment variable | `NODE_VERSION=24` |

Alternatively, upload the contents of `dist-web/` directly. Keep `index.html`, `_headers`, `sw.js`, `icon.png`, `icon-square.png`, `manifest.webmanifest` and `assets/` at the origin root. No database or server-side Matrix proxy is needed. Phone notifications need the Pages Function in `functions/` and one secret (see below); a direct upload of `dist-web/` leaves them out, and everything else still works. Check current free-tier limits when deploying. Users still need a Matrix homeserver. Calls require a compatible LiveKit service.

Use a dedicated HTTPS origin with no injected analytics or other third-party scripts. Keep the origin stable because storage, notification permissions and OAuth redirects are origin-specific. `assets/404.html` makes a missing asset return 404. Without it, Pages answers with the home page, which could be cached under the asset's name if it is requested while a deployment is rolling out. Assets are cached for an hour, so a bad answer can't stick. The service worker keeps them for longer.

Verify the deployed response headers with `curl -I https://YOUR-HOST/`. Check that the WASM response uses `application/wasm`. Vite preview does not apply Pages' `_headers` automatically.

The service worker caches an explicit build file list. It skips URLs with query strings, authenticated requests and Matrix endpoints. Online reloads check the home page for a new release. If a previous version remains active, close all Hyper tabs and reopen the site so the new worker can activate. Offline startup does not guarantee access to every conversation or offline sending.

## Data and permissions

- The browser connects directly to the selected homeserver, identity provider and calling service. These services must allow browser access. The homeserver still stores account data and room history according to Matrix rules.
- The SDK writes sync data through an IndexedDB worker. Rust crypto runs in WASM with its own password-protected store. Hyper wraps session credentials with a non-exportable AES-GCM key in IndexedDB. Scripts executing on the same origin could still use that key. Drafts, preferences and unencrypted room data can be readable in the browser profile.
- One active tab owns the session. Close it before switching tabs. Keep a recovery key outside the browser. Storage eviction or clearing site data can remove local keys. Sign out before leaving a shared computer. If offline during sign-out, check and revoke the device from another trusted session.
- Interact with the page to enable audio. Enable system notifications in Settings and grant browser permission. Browser throttling can delay background alerts. There is no push delivery after the app closes.
- Chat text renders as plain text. Enhanced link previews are opt-in on web and may contact other sites.

## Automated checks

With the production preview running, install Python Playwright and Chromium on PATH. The smoke tests simulate a homeserver and exercise the actual SDK. The first test also applies the production content security policy to the document.

```sh
python tests/e2e/web_smoke.py
ENCRYPTED=1 AVATARS=1 EMOJIS=1 python tests/e2e/web_smoke.py
SEARCH=1 APPEARANCE=1 RELIABILITY=1 python tests/e2e/web_smoke.py
python tests/e2e/web_shell.py
python tests/e2e/web_login.py
```

With Playwright Firefox installed, run `FIREFOX=1 python tests/e2e/web_smoke.py` and repeat with `ENCRYPTED=1`. The shell test currently runs in Chromium.

To check that Settings updates when verification completes before the backup key arrives, run `npm run dev:web` and then `VERIFY_STATUS=1 python tests/e2e/web_smoke.py`. This mode simulates crypto state changes on the development client.

## Microphone troubleshooting

Use HTTPS or localhost. Hyper requests microphone access when you start or answer a call or join a voice channel. If permission was already granted or blocked, the browser may skip the prompt. Use the site controls beside the address bar to allow microphone access, then reload. Check the selected microphone in **Settings → Voice & video** and confirm the input meter responds. On Windows, also check **Settings → Privacy & security → Microphone** and allow desktop apps to access the microphone.

With `npm run dev:web` running, `python tests/e2e/web_microphone.py` tests capture, permission denial, cancellation and track publication with synthetic Chromium audio and simulated signaling. A real call also requires a compatible MatrixRTC service and a successful LiveKit connection.

## Testing on a phone

`npm run phone` builds the web version and serves it over HTTPS on port 443 to your local network, printing the addresses to open. It needs `openssl` (Git for Windows includes it) and makes a certificate in `~/.hyper-certs`, which the phone warns about once because nobody has signed it. The phone has to be on the same network, and the firewall has to let Node.js in.

On a touch screen at most 760px wide, Hyper shows one screen at a time (`src/app/phone.ts` and `phone.css`), without calls or Listen Together. With the dev server, add `?phone` to the address to try that layout with a mouse.

Opened from an iPhone's Home Screen, the page runs behind the clock, so a chat's blurred colours reach the top of the screen. An iPhone settles this when the icon is added: icons from before this need adding again, which starts with a new sign-in.

## Phone notifications

A phone can show new messages while Hyper is closed. The path is: Matrix server → our relay → Apple's, Google's or Mozilla's push service → the phone.

- `functions/_matrix/push/v1/notify.js` is the address Matrix servers call; Cloudflare Pages deploys it with the site. The work is in `relay/push.js`. It stores nothing and only contacts the known push services.
- `src/platform/web/push.ts` signs the phone up and saves its push address on the person's Matrix account. `scripts/worker.js` shows the notification.
- Matrix servers are asked for `event_id_only`, so the relay sees which chat and when, never names or text. The phone fills in the chat's name itself.
- While a phone is signed up, channels that are muted through their server get a `hyper.quiet.` push rule on the account, because Matrix servers don't know that Hyper mutes servers by default. Turning it off on the last phone removes them.

Setup, once:

1. Run `npm run push-key`. It prints a secret; don't commit or share it.
2. In Cloudflare, open the Pages project → Settings → Variables and Secrets. Add a **secret** named `PUSH_KEY` with that line as its value, for Production and also Preview if you want to test on a branch.
3. Deploy again. `https://YOUR-HOST/_matrix/push/v1/notify` should answer with `{"key":"…"}`.

On an iPhone (iOS 16.4 or later) Hyper must first be added to the Home Screen and opened from there. It doesn't work through `npm run phone`: browsers want a trusted certificate, and Matrix servers can't reach your network.
