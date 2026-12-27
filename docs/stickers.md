# Stickers in Hyper

Open **Settings → Emoji & Stickers → Stickers**. Paste a Signal pack link and choose **Look up**, or choose **Add stickers** to upload your own. Then name the pack, choose what to keep and click **Add stickers** in the preview. Open a pack cover to manage its stickers. Click the pack name above its stickers to rename the pack. Click a sticker name to rename it or choose **All packs** to return to the collection. Click the remove button on a sticker twice to remove just that sticker. Choose **Delete pack** beside a pack name and confirm to remove all its stickers.

In chat, open the smiley beside the composer, switch to **Stickers**, open a pack, search by name and click a sticker to send it immediately. This keeps any text draft intact. A sticker sends as a Matrix `m.sticker` message and can reply to a message. Sticker-only entries stay out of emoji reactions and autocomplete.

Signal imports use the original pack ID, so even packs with identical titles stay separate. For other imports, reuse a name to add to an existing category. Hyper saves the display name in `net.hyperchat.sticker_pack`.

For older imports Hyper infers a title from numbered names such as `Happy_Duck_1`. Unrecognised stickers appear under **My stickers**. Import the original Signal link again to restore the exact pack membership of ungrouped images. Hyper reuses matching Matrix media. Other Matrix clients can display the stickers even if they ignore Hyper’s grouping.

## Custom Packs: WeChat, MSN Messenger and Yahoo Messenger

Under **Emoji & Stickers → Emoji**, press a cover in **Custom Packs**. It stays grey until the pack is added. Each pack gets its own section between Custom and Standard in the composer and reaction picker. Keep Settings open until it finishes. Once added, press the cover to open the pack. There you can rename or remove single emoji, choose **Add missing emoji** to bring back removed or failed ones, or choose **Delete pack**. Your custom emoji and stickers stay.

| Pack | Emoji | Type | Downloaded from |
| --- | --- | --- | --- |
| WeChat | 109 | `:wc_smile:` | [Our fork](https://github.com/felixm-pw/wechat-stickers-data/tree/6964590cebdd32361b2a4dd6553696286d9d1860/icons) of [Nauxscript/wechat-stickers-data](https://github.com/Nauxscript/wechat-stickers-data) |
| MSN Messenger | 80, 11 of them animated | `:msn_smile:` | [Our fork](https://github.com/felixm-pw/msn-emoticons/tree/4f987790de5e222c8219d9f35ce5a63520b95e80/original) of [bernzrdo/msn-emoticons](https://github.com/bernzrdo/msn-emoticons) (`original`) |
| Yahoo Messenger | 119, 111 of them animated | `:ym_happy:` | [Our fork](https://github.com/felixm-pw/ym_emo_fb/tree/beb432ed4aea5c3e46054943cf46012a541e0ea1/images) of [chinhodado/ym_emo_fb](https://github.com/chinhodado/ym_emo_fb) |

None of the repositories states a licence. The forks keep the packs available if the originals disappear, so don't delete, rename or make them private. Each collection is pinned to one commit. Hyper verifies each image against its SHA-256 digest and uploads it to your Matrix account as an emoticon.

To add another pack, list its files, names and digests in a JSON file like `src/features/emoji/msn.json`, then add it to `PACKS` in `CustomPacks.tsx`, `PACK_NAMES` in `packNames.ts` and `CUSTOM_PACKS` in `src-tauri/src/matrix/emoji.rs`.

## Import options

| Source | How to use it | Trade-offs |
| --- | --- | --- |
| [SignalStickers](https://signalstickers.org/) | Paste a pack page from the gallery or the complete `https://signal.art/addstickers/#pack_id=…&pack_key=…` share link. | A gallery page with just an ID requires a lookup in the public directory. Full share links skip that lookup and work with unlisted packs. Both require access to Signal's sticker servers. |
| Your own images | Choose **Add stickers**, or drop images or a ZIP containing the images. | Works with ordinary image exports from other apps. Proprietary database files are unsupported. |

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

The smoke tests use fixtures for Matrix and Signal. For a live check, look up a current SignalStickers gallery link and a full share link. Import a single permitted sticker, reopen the picker, send it and view it from a second Matrix client.
