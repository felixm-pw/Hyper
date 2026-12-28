<div align="center">

<img src="app-icon.svg" width="96" alt="Hyper"/>

# Hyper

Hyper is a lightweight Matrix client for Windows, Linux and the web, with encrypted chat, servers, voice calls, screen sharing and webcam video.

[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20Linux%20%7C%20Web-7c6cf2?style=flat-square)](#installation)
[![Matrix](https://img.shields.io/badge/Matrix-E2EE-7c6cf2?style=flat-square&logo=matrix&logoColor=white)](https://matrix.org)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-7c6cf2?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![SolidJS](https://img.shields.io/badge/SolidJS-7c6cf2?style=flat-square&logo=solid&logoColor=white)](https://www.solidjs.com)

<br>

<a href="https://hyper-client.com/"><img src="assets/use-web.svg" width="320" alt="Use the web version now"/></a>

<sub>Open Hyper in your browser and sign in with your Matrix account. No installation required.</sub>

</div>

## Features

<table width="100%">
  <tr>
    <td width="33%" valign="top" align="center">
      <br>
      <p align="center"><img src="https://api.iconify.design/lucide/message-circle.svg?color=%237c6cf2" width="20" height="20">&nbsp; <b>Chat</b></p>
      <p align="center">DMs and group chats with replies, edits, reactions, typing indicators, read receipts and link previews.</p>
      <br>
    </td>
    <td width="33%" valign="top" align="center">
      <br>
      <p align="center"><img src="https://api.iconify.design/lucide/shield-check.svg?color=%237c6cf2" width="20" height="20">&nbsp; <b>Encrypted</b></p>
      <p align="center">End-to-end encryption, device verification and key backup with a Security Key, all in the app.</p>
      <br>
    </td>
    <td width="33%" valign="top" align="center">
      <br>
      <p align="center"><img src="https://api.iconify.design/lucide/layout-grid.svg?color=%237c6cf2" width="20" height="20">&nbsp; <b>Servers</b></p>
      <p align="center">Matrix spaces as servers, with text and voice channels, a lobby of every channel, and invites.</p>
      <br>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top" align="center">
      <br>
      <p align="center"><img src="https://api.iconify.design/lucide/phone.svg?color=%237c6cf2" width="20" height="20">&nbsp; <b>Voice calls</b></p>
      <p align="center">Calls in DMs and voice channels, with AI noise removal, mute, deafen and per-person volume. Works with Element Call.</p>
      <br>
    </td>
    <td width="33%" valign="top" align="center">
      <br>
      <p align="center"><img src="https://api.iconify.design/lucide/monitor-up.svg?color=%237c6cf2" width="20" height="20">&nbsp; <b>Screen &amp; camera</b></p>
      <p align="center">Screen sharing at up to 1440p and 60 fps, webcam video at up to 1080p, and a spotlight view.</p>
      <br>
    </td>
    <td width="33%" valign="top" align="center">
      <br>
      <p align="center"><img src="https://api.iconify.design/lucide/music.svg?color=%237c6cf2" width="20" height="20">&nbsp; <b>Listen together</b></p>
      <p align="center">A shared YouTube queue that plays in sync for everyone in a chat. Paste a song or a whole playlist.</p>
      <br>
    </td>
  </tr>
</table>

<details>
<summary><b>Everything else</b></summary>

- Files, images and voice notes, with drag and drop and upload size checks (including matrix.org's Free and Premium limits)
- Custom emoji with 7TV import, and optional WeChat, MSN Messenger and Yahoo Messenger packs
- [Sticker imports](docs/stickers.md) from SignalStickers, images and ZIPs, with a searchable chat picker
- Markdown, and code blocks with colours and line numbers. Pasted code becomes a block by itself (Ctrl+Shift+V pastes it as it is)
- [Noise suppression and a voice gate](docs/voice.md) for your microphone, all on your computer
- `/roll` (or `/roll 20`, `/roll 5-20`) and `/flip`, with animated dice and coins in Hyper and plain text in other Matrix apps
- A media browser for each chat's images, links, videos, voice notes and files
- A Notifications page to accept or decline invites
- Per-chat notification modes: all messages, mentions only, or muted
- Hide a DM until someone sends a new message
- Remembers where you were in each server and chat
- Ringtones and sounds, accent colours, and customisable chat layouts
- [How Listen Together works](docs/listen-together.md), and its limits
- Reduced motion

</details>

<img src="assets/divider.svg" alt="" width="100%"/>

## Table of Contents

- [Installation](#installation)
- [Building from source](#building-from-source)
  - [Requirements](#requirements)
  - [Run in dev](#run-in-dev)
  - [Build](#build)
- [Hosting Hyper Web](#hosting-hyper-web)
- [Credits](#credits)

<img src="assets/divider.svg" alt="" width="100%"/>

## Installation

Open [hyper-client.com](https://hyper-client.com/) in a current browser such as Chrome or Firefox, or download the desktop app below.

| Platform | Get started |
|---|---|
| Web | [Launch Hyper](https://hyper-client.com/) |
| Windows 10 / 11 | `Hyper_<version>_x64-setup.exe` |
| Debian, Ubuntu | `Hyper_<version>_amd64.deb`, install with `sudo apt install ./Hyper_<version>_amd64.deb` |
| Other Linux | `Hyper_<version>_amd64.AppImage`, make it executable and run it |

Desktop updates keep you signed in. On the web, Hyper keeps your session, drafts and preferences in your browser and connects directly to your Matrix homeserver. Save your recovery key somewhere safe before clearing site data.

> [!NOTE]
> The Windows installer isn't code-signed yet, so SmartScreen shows "Windows protected your PC". Click **More info**, then **Run anyway**.

<img src="assets/divider.svg" alt="" width="100%"/>

## Building from source

See the [architecture guide](docs/architecture.md) for the source layout and test commands.

For the static browser client, see [Hyper Web and Cloudflare Pages](docs/web.md) and the [release checklist](docs/web-follow-ups.md).

### Requirements

**Web**

Install Node.js 24 with npm. You can skip the desktop dependencies and go straight to [Run in dev](#run-in-dev).

**Windows**

- Microsoft C++ Build Tools ("Desktop development with C++")
- Rust (stable, MSVC toolchain) via rustup
- Node.js 20+
- WebView2 (built into Windows 11)

**Debian 12+ / Ubuntu 22.04+**

```sh
sudo apt install build-essential curl wget file pkg-config libssl-dev libdbus-1-dev \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev
```

Plus Rust via rustup and Node.js 20+.

> [!IMPORTANT]
> On Linux, logins are kept in the Secret Service (GNOME Keyring or KWallet), so one must be running. Without it you're signed out every time Hyper restarts.

### Run in dev

From the repository root, run `npm ci` once to install dependencies.

**Web**

Run `npm run dev:web` and open [http://localhost:1421/](http://localhost:1421/). The page updates as you edit the source.

For OAuth testing, [set up a trusted local certificate](docs/web.md#browser-sign-in-on-windows), then run `npm run dev:web:https` and open [https://localhost:1422/](https://localhost:1422/).

**Windows and Linux**

```sh
npm run tauri dev
```

### Build

**Web**

```sh
npm run build:web
npm run preview:web
```

The build writes the static site to `dist-web/`. Open [http://localhost:4173/](http://localhost:4173/) to test the production build, including the service worker. The local preview does not apply Cloudflare Pages headers.

**Windows and Linux**

```sh
npm run tauri build
```

Output goes to `src-tauri/target/release/bundle/`: `nsis/` on Windows, `deb/` and `appimage/` on Linux. Build on the platform you're targeting.

> [!TIP]
> The first build compiles matrix-sdk and takes several minutes. Later builds take a minute or two.

<img src="assets/divider.svg" alt="" width="100%"/>

## Hosting Hyper Web

Hyper runs as a static site on Cloudflare Pages. The browser handles encryption and connects to Matrix directly. Users need a Matrix homeserver, and calls require a compatible LiveKit service.

1. In Cloudflare **Workers & Pages**, create a **Pages** project and connect your GitHub repository.
2. Use the following build settings.

   | Setting | Value |
   |---|---|
   | Production branch | `master` |
   | Framework preset | None |
   | Root directory | Leave blank for the repository root |
   | Build command | `npm run build:web` |
   | Build output directory | `dist-web` |
   | Environment variable | `NODE_VERSION=24` |

3. Select **Save and Deploy** and open the HTTPS address Cloudflare provides. If you plan to use a custom domain, configure it before signing in. Each domain has separate browser storage.

You can also upload the contents of `dist-web/` to the root of a dedicated HTTPS site. On other hosts, apply the rules in `_headers` through your server configuration and serve `.wasm` files as `application/wasm`. Avoid injecting third-party scripts into the client.

See the [deployment guide](docs/web.md#cloudflare-pages) for header checks, browser permissions and storage details.

<img src="assets/divider.svg" alt="" width="100%"/>

## Credits

- [matrix-rust-sdk](https://github.com/matrix-org/matrix-rust-sdk) (Apache-2.0): sync, encryption, storage
- [Tauri](https://tauri.app) (MIT / Apache-2.0) and [SolidJS](https://www.solidjs.com) (MIT)
- [LiveKit](https://livekit.io) (Apache-2.0): calls
- [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) (MIT / Apache-2.0), packaged by [WorkAdventure](https://github.com/workadventure/noise-suppression) (MIT): noise suppression
- [highlight.js](https://highlightjs.org) (BSD-3-Clause): colours in code blocks
- [Remix Icon](https://remixicon.com) (Apache-2.0): icons
- [old-emoji-archive](https://github.com/felixm-pw/old-emoji-archive): WeChat, MSN Messenger and Yahoo Messenger emoji and logos, credited there
- Quicksand by Andrew Paglinawan (SIL OFL 1.1): welcome screen font
