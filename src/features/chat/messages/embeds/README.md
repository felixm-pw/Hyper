# Enhanced embeds

When a message links to a supported site, a card for it is shown under the
message: a big rounded button that opens the link.

```
embeds/
  types.ts        EmbedProvider: what a site provides
  registry.ts     the list of providers + finding their links in a message
  cache.ts        loaded data, shared and kept (memory + localStorage, per-provider TTL)
  Embeds.tsx      the cards under a message: placeholder, the button, errors
  embeds.css      the shared card, then each provider's styles
  providers/
    github.tsx    GitHub repositories
    youtube.tsx   YouTube videos (watch, youtu.be, Shorts, live)
```

## Adding a site

1. Create `providers/<site>.tsx` exporting `defineProvider<Data>({ ... })`:
   - `id`: stable id, also the card's CSS class (`embed-<id>`).
   - `match(url)`: return a key for links you handle (e.g. `owner/repo`), else `null`.
   - `load(key)`: fetch the data; throw to fall back to the plain link.
     Return plain JSON (it's stored in localStorage).
   - `ttlMs`: how long loaded data is reused.
   - `Card`: the card's contents (the host already draws the button around it).
   - `accent(data)` (optional): colour for the card's tint and glow.
2. Add it to `providers` in `registry.ts`.
3. Add its styles to `embeds.css`, prefixed for the site.
4. Allow the site's API and image hosts in the CSP in `src-tauri/tauri.conf.json`
   (`connect-src` for `fetch`, `img-src` for pictures).

Loading a card contacts that site from this computer, which is why embeds can
be switched off in Settings → Appearance.
