# Hyper Web release checklist

## Before public use

- [ ] Conduct a dedicated web chat security review. Cover untrusted event content, room names, filenames, emoji, replies, edits, malicious links, Unicode impersonation, HTML injection, clipboard behavior and attachment MIME handling. Keep formatted HTML disabled until a sanitizer and regression tests are in place.
- [ ] Review homeserver discovery, OAuth issuer and redirect validation, token refresh, SSO callback state, URL and log redaction, device revocation and failed sign-out. Check account isolation after crashes, expired sessions and interrupted writes.
- [ ] Review CSP and worker scope on Pages, cached responses, release integrity and dependency updates. Confirm there is no private data in static caches. Review third-party requests and notification previews for metadata leaks.
- [ ] Test two real accounts on separate devices. Verify ciphertext and decryption, encrypted attachments, SAS match and mismatch, key backup, recovery after browser data loss, and unverified devices. Test with disposable accounts before using private conversations.
- [ ] Run both smoke modes in Firefox and Chromium, then check Chrome, Edge, Safari, iOS and Android with real storage, audio and notification permissions. Check private browsing, storage eviction and Web Lock release.
- [ ] Test the deployed Pages headers, WASM, worker updates and rollback. Exercise password, SSO and delegated OAuth on supported homeservers with CORS enabled.
- [ ] Validate real MatrixRTC and LiveKit calls, incoming rings, key rotation, screen sharing, disconnects and device changes. Confirm compatible transport discovery across homeservers.

## Performance and reliability

- [ ] Profile frame times and typing latency during sync bursts and long histories on low-end hardware. Measure memory growth and background CPU. Investigate incremental row construction and timeline virtualization.
- [ ] Limit concurrent downloads, enforce decoded media and file size budgets, and bound the in-memory blob cache without breaking visible messages. Support retry after transient failures.
- [ ] Reduce the initial JS and worker bundles. Track static file sizes and Pages build limits in CI.
- [ ] Test quota exhaustion, blocked IndexedDB, multiple tabs, network changes, stale drafts and offline logout. Consider passphrase locking and separate browser account profiles.

## Feature parity and later decisions

- [ ] Add recovery key rotation, server deletion and 7TV import. These remain desktop-only. Extend room emoji packs, rich formatting, nested spaces, hierarchy pagination and voice channel handling.
- [ ] Decide whether to sync browser preferences and notification modes to Matrix. They currently stay local. Add management for imported sounds.
- [ ] Evaluate closed-browser push notifications separately. Document the infrastructure cost and privacy tradeoffs before introducing a gateway.
