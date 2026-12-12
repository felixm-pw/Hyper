<div align="center">

<img src="app-icon.svg" width="96" alt="Hyper"/>

# Hyper

Hyper is a lightweight Matrix client for Windows and Linux, with encrypted chat, servers, voice calls, screen sharing and webcam video.

[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20Linux-7c6cf2?style=flat-square)](#installation)
[![Matrix](https://img.shields.io/badge/Matrix-E2EE-7c6cf2?style=flat-square&logo=matrix&logoColor=white)](https://matrix.org)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-7c6cf2?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![SolidJS](https://img.shields.io/badge/SolidJS-7c6cf2?style=flat-square&logo=solid&logoColor=white)](https://www.solidjs.com)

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
      <p align="center">Calls in DMs and voice channels, with mute, deafen and per-person volume. Works with Element Call.</p>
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
      <p align="center"><img src="https://api.iconify.design/lucide/smile.svg?color=%237c6cf2" width="20" height="20">&nbsp; <b>Make it yours</b></p>
      <p align="center">Custom emoji with 7TV import, ringtones and sounds, accent colours, and settings that sync.</p>
      <br>
    </td>
  </tr>
</table>

<details>
<summary><b>Everything else</b></summary>

- Files, images and voice notes, with drag and drop and upload size checks (including matrix.org's Free and Premium limits)
- A media browser for each chat's images, links, videos, voice notes and files
- A Notifications page to accept or decline invites
- Per-chat notification modes: all messages, mentions only, or muted
- Hide a DM until someone sends a new message
- Remembers where you were in each server and chat
- Reduced motion

</details>

<img src="assets/divider.svg" alt="" width="100%"/>

## Table of Contents

- [Installation](#installation)
- [Building from source](#building-from-source)
  - [Requirements](#requirements)
  - [Run in dev](#run-in-dev)
  - [Build](#build)
- [Credits](#credits)

<img src="assets/divider.svg" alt="" width="100%"/>

## Installation

Download the installer for your platform and run it:

| Platform | File |
|---|---|
| Windows 10 / 11 | `Hyper_<version>_x64-setup.exe` |
| Debian, Ubuntu | `Hyper_<version>_amd64.deb`, install with `sudo apt install ./Hyper_<version>_amd64.deb` |
| Other Linux | `Hyper_<version>_amd64.AppImage`, make it executable and run it |

Installing a new version over an old one keeps you signed in.

> [!NOTE]
> The Windows installer isn't code-signed yet, so SmartScreen shows "Windows protected your PC". Click **More info**, then **Run anyway**.

<img src="assets/divider.svg" alt="" width="100%"/>

## Building from source

See the [architecture guide](docs/architecture.md) for the source layout and test commands.

For the static browser client, see [Hyper Web and Cloudflare Pages](docs/web.md) and the [release checklist](docs/web-follow-ups.md).

### Requirements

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

```sh
npm install
npm run tauri dev
```

### Build

```sh
npm run tauri build
```

Output goes to `src-tauri/target/release/bundle/`: `nsis/` on Windows, `deb/` and `appimage/` on Linux. Build on the platform you're targeting.

> [!TIP]
> The first build compiles matrix-sdk and takes several minutes. Later builds take a minute or two.

<img src="assets/divider.svg" alt="" width="100%"/>

## Credits

- [matrix-rust-sdk](https://github.com/matrix-org/matrix-rust-sdk) (Apache-2.0): sync, encryption, storage
- [Tauri](https://tauri.app) (MIT / Apache-2.0) and [SolidJS](https://www.solidjs.com) (MIT)
- [LiveKit](https://livekit.io) (Apache-2.0): calls
- [Remix Icon](https://remixicon.com) (Apache-2.0): icons
- Quicksand by Andrew Paglinawan (SIL OFL 1.1): welcome screen font

<br>

<div align="center">

<sub>Built with&nbsp;<sub><img src="https://api.iconify.design/ph/heart-fill.svg?color=%237c6cf2" width="14" height="14" alt="love"></sub>&nbsp;by <a href="https://x.com/felixm_pw">@felixm_pw</a></sub>

</div>
