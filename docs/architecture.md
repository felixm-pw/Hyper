# Hyper architecture

Hyper shares one SolidJS frontend across two runtimes. The default entry in `src/platform/index.ts` selects Tauri. In web mode Vite resolves `@/platform` to `src/platform/web/index.ts`. Both adapters implement `src/platform/contracts/`. See the [web guide](web.md) for deployment and browser tests.

## Finding frontend code

Use `@/` for imports from `src/` and relative imports for nearby files. TypeScript and Vite share the alias through `tsconfig.json`.

- `app/` contains the entry point and application shell.
- `features/` groups UI and logic by domain. In `chat/`, start with `Chat.tsx` for room selection and state that survives view changes. `Conversation.tsx` connects the timeline and composer. `timeline/createTimeline.ts` handles subscriptions, cached history, patches and pagination.
- `components/` holds reusable controls, overlays and icons. Keep feature-specific components with their feature.
- `styles/global.css` defines cascade order. Check the shared tokens, themes, animations and accessibility rules before adding a style. Use `motion/` for shared easing, timing, reduced motion and animation lifecycle helpers.
- `dev/` contains the playground, fixtures and previews. Run the playground at `http://localhost:1420/#playground` with Vite running.

## Adding a desktop operation

1. Put shared data types in `src/types/` and declare the operation in `src/platform/contracts/`.
2. Implement the adapter in `src/platform/desktop/`. Keep Tauri imports here. UI code imports from `@/platform`, which selects the runtime in one place.
3. For a new Rust command, add the handler to the relevant module under `src-tauri/src/commands/` and register it in `lib.rs`. Keep Matrix logic in `matrix/`, media handling in `media/`, persistence in `storage/` and OS integrations in `system/`.
4. Verify the payload and event names on both sides. The platform tests check imports and command registration. They cannot validate runtime payloads.

## Checks

Run from the repository root after installing dependencies and the Tauri prerequisites.

```sh
npm run test:platform
npm run build
cargo test --lib --manifest-path src-tauri/Cargo.toml --locked
```

For UI checks, install Python Playwright and Chromium, then run `npm run dev` in a separate terminal. The chat test uses a simulated desktop bridge and Matrix data.

```sh
python tests/e2e/chat_smoke.py
HYPER_TEST_ROWS=2000 python tests/e2e/chat_smoke.py
python tests/performance/composer.py
```
