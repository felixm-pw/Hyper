# Stickers in Hyper

Open **Settings → Emoji & Stickers → Stickers**. Preview a pack, name it, choose what to keep and click **Import selected**. Open a pack cover to manage its stickers. Click a sticker name to rename it or choose **All packs** to return to the collection. Click the remove button on a sticker twice to remove just that sticker. Choose **Delete pack** beside a pack name and confirm to remove all its stickers.

In chat, open the smiley beside the composer, switch to **Stickers**, open a pack, search by name and click a sticker to send it immediately. This keeps any text draft intact. A sticker sends as a Matrix `m.sticker` message and can reply to a message. Sticker-only entries stay out of emoji reactions and autocomplete.

Signal imports use the original pack ID, so even packs with identical titles stay separate. For other imports, reuse a name to add to an existing category. Hyper saves the display name in `net.hyperchat.sticker_pack`.

For older imports Hyper infers a title from numbered names such as `Happy_Duck_1`. Unrecognised stickers appear under **My stickers**. Import the original Signal link again to restore the exact pack membership of ungrouped images. Hyper reuses matching Matrix media. Other Matrix clients can display the stickers even if they ignore Hyper’s grouping.

## WeChat as inline emoji

Under **Emoji & Stickers → Emoji**, choose **Download WeChat pack**. The 109 community icons appear between Custom and Standard in the composer and reaction picker. Type `:wc_smile:` to use one inline. The button downloads [a pinned collection](https://github.com/Nauxscript/wechat-stickers-data/tree/6964590cebdd32361b2a4dd6553696286d9d1860/icons), verifies each image against its SHA-256 digest and uploads it to your Matrix account as an emoticon. Keep Settings open until it finishes. You can retry missing icons or remove the pack separately from your custom emoji and stickers.

## Import options

| Source | How to use it | Trade-offs |
| --- | --- | --- |
| [SignalStickers](https://signalstickers.org/) | Paste a pack page from the gallery or the complete `https://signal.art/addstickers/#pack_id=…&pack_key=…` share link. | A gallery page with just an ID requires a lookup in the public directory. Full share links skip that lookup and work with unlisted packs. Both require access to Signal's sticker servers. |
| WeChat defaults | Choose **Preview WeChat defaults** to load the [community collection](https://github.com/Nauxscript/wechat-stickers-data/tree/main/icons). | These are the classic icons, supplied by a third party. Hyper has no connection to your WeChat account. |
| Other community collections | Paste the address of a public GitHub folder, such as `https://github.com/owner/repo/tree/main/stickers`. | Reads images directly in that folder. For nested collections or GitHub rate limits, download a ZIP and import it locally. |
| WeChat favourites or artist downloads | Choose or drop images or a ZIP containing the images. | Works with ordinary image exports. We couldn't verify a stable public WeChat sticker store API, so store links, account sync and proprietary database files are unsupported. |

Hyper accepts PNG, APNG, WebP, GIF and JPEG. Animated originals are kept. Each preview can include up to 200 images, 4 MiB per image, 2048 × 2048 pixels and 48 MiB total. ZIPs must fit within 48 MiB and contain at most 2,000 entries. Identical files are detected by content. Different images with the same name get a numbered suffix.

## Privacy and hosting

- Only import images you have permission to reuse. Remote previews contact their respective providers. Local file previews stay on your device.
- Hyper authenticates and decrypts Signal files locally. It never sends the share key to Matrix or the download servers. Avoid sharing private pack links in logs or screenshots.
- **Imported images become reusable, unencrypted Matrix media.** The personal pack is saved in `im.ponies.user_emotes` account data with `usage: ["sticker"]`. This syncs across compatible clients. Encrypted rooms protect the message event, but the reusable image itself is still stored unencrypted. Removing a sticker from your pack doesn't erase past messages or homeserver uploads.
- The web app stays static. No API keys, Cloudflare Functions, or third-party proxy are required. If a browser blocks cross-origin requests, try the desktop app or use local files. Desktop downloads Signal files through a native command restricted to the directory and Signal CDNs.

## Verification

With the web production build running under `npm run preview:web`, run the following tests with Python Playwright, Chromium and Python's `cryptography` package installed.

```sh
STICKERS=1 python3 tests/e2e/web_smoke.py
STICKERS=1 EMOJIS=1 ENCRYPTED=1 python3 tests/e2e/web_smoke.py
```

The smoke tests use fixtures for Matrix, Signal and GitHub. For a live check, preview a current SignalStickers gallery link and a full share link, then try the WeChat collection. Import a single permitted sticker, reopen the picker, send it and view it from a second Matrix client.
