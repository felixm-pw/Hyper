// Settings → Emoji → import from 7TV: paste a link to an emote, an emote set
// or a user, pick what you want, and it's added to your pack.

import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { errorText } from "@/utils/errorText";
import type { EmojiPackApi } from "@/platform/contracts";
import type { Packs, SevenTvEmote, SevenTvPreview } from "@/types";
import { openUrl } from "@/platform";
import Icon from "@/components/icons/Icon";

/** Where the 7TV chip takes you: their emote browser, in your own browser. */
const BROWSE_URL = "https://7tv.app/emotes";

export const kb = (bytes: number) =>
  bytes <= 0 ? "0 KB" : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export default function SevenTvImport(props: { source: EmojiPackApi; onImported: (packs: Packs) => void }) {
  const [link, setLink] = createSignal("");
  const [looking, setLooking] = createSignal(false);
  const [preview, setPreview] = createSignal<SevenTvPreview | null>(null);
  const [chosen, setChosen] = createSignal<Set<string>>(new Set());
  const [progress, setProgress] = createSignal<{ done: number; total: number } | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [result, setResult] = createSignal<string | null>(null);

  const importable = createMemo(() => preview()?.emotes.filter((e) => !e.alreadyAdded) ?? []);
  const selected = createMemo(() => importable().filter((e) => chosen().has(e.id)));
  const importing = () => progress() !== null;

  async function lookup(value = link()) {
    const text = value.trim();
    if (!text || looking() || importing()) return;
    setLooking(true);
    setError(null);
    setResult(null);
    try {
      const p = await props.source.sevenTvPreview(text);
      setPreview(p);
      setChosen(new Set(p.emotes.filter((e) => !e.alreadyAdded).map((e) => e.id)));
    } catch (e) {
      setPreview(null);
      setError(errorText(e));
    } finally {
      setLooking(false);
    }
  }

  function toggle(e: SevenTvEmote) {
    if (e.alreadyAdded || importing()) return;
    const next = new Set(chosen());
    next.has(e.id) ? next.delete(e.id) : next.add(e.id);
    setChosen(next);
  }
  const selectAll = (on: boolean) => setChosen(new Set(on ? importable().map((e) => e.id) : []));

  async function runImport() {
    const emotes = selected();
    if (!emotes.length || importing()) return;
    setError(null);
    setProgress({ done: 0, total: emotes.length });
    try {
      const r = await props.source.sevenTvImport(emotes, (done, total) => setProgress({ done, total }));
      props.onImported(r.packs);
      let msg = `Added ${r.added} emoji to your pack.`;
      if (r.failed.length) {
        const list = r.failed.slice(0, 5).map((c) => `:${c}:`).join(", ");
        msg += ` ${r.failed.length} couldn't be imported (${list}${r.failed.length > 5 ? ", …" : ""}).`;
      }
      setResult(msg);
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setProgress(null);
    }
  }

  function close() {
    setPreview(null);
    setLink("");
  }

  // Esc closes the preview (not the whole settings page), and does nothing
  // mid-import so the progress stays on screen. Capture phase, so it's seen
  // before the page-level Esc handler.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || (!preview() && !importing())) return;
    e.stopImmediatePropagation();
    if (!importing()) close();
  };
  window.addEventListener("keydown", onKey, true);
  onCleanup(() => window.removeEventListener("keydown", onKey, true));

  return (
    <div class="seventv">
      <form
        class="seventv-bar"
        onSubmit={(e) => {
          e.preventDefault();
          lookup();
        }}
      >
        <button
          type="button"
          class="seventv-mark"
          title="Browse emotes on 7tv.app"
          onClick={() => openUrl(BROWSE_URL).catch(() => window.open(BROWSE_URL))}
        >
          7TV
        </button>
        <input
          value={link()}
          placeholder="Paste a 7TV link: an emote, an emote set or a user"
          spellcheck={false}
          disabled={importing()}
          onInput={(e) => setLink(e.currentTarget.value)}
          onPaste={(e) => {
            const text = e.clipboardData?.getData("text") ?? "";
            if (/7tv\.(app|io)/i.test(text)) queueMicrotask(() => lookup(text));
          }}
        />
        <button type="submit" disabled={!link().trim() || looking() || importing()}>
          {looking() ? "Looking…" : "Look up"}
        </button>
      </form>

      <Show when={error()}>
        <p class="error seventv-note">{error()}</p>
      </Show>
      <Show when={result()}>
        <p class="seventv-note seventv-done">
          <Icon name="check" /> {result()}
        </p>
      </Show>

      <Show when={preview()}>
        {(p) => (
          <div class="seventv-panel">
            <header class="seventv-head">
              <span class="seventv-title">
                <strong>{p().title}</strong>
                <span class="muted">
                  {p().kind === "set" ? `Emote set · ${p().emotes.length} emotes` : "Emote"}
                  {p().by ? ` · by ${p().by}` : ""}
                </span>
              </span>
              <Show when={p().kind === "set" && importable().length > 1 && !importing()}>
                <button class="link" onClick={() => selectAll(true)}>Select all</button>
                <button class="link" onClick={() => selectAll(false)}>Select none</button>
              </Show>
              <button class="icon small" title="Close (Esc)" disabled={importing()} onClick={close}>
                <Icon name="close" />
              </button>
            </header>

            <div class="seventv-grid" classList={{ single: p().emotes.length === 1 }}>
              <For each={p().emotes}>
                {(e) => (
                  <button
                    class="seventv-tile"
                    classList={{ chosen: chosen().has(e.id) && !e.alreadyAdded, added: e.alreadyAdded }}
                    title={
                      e.alreadyAdded
                        ? `:${e.shortcode}: is already in your pack`
                        : `:${e.shortcode}:${e.animated ? " · animated" : ""}${e.overlay ? " · overlay emote (imports as a normal emoji)" : ""}`
                    }
                    aria-pressed={chosen().has(e.id)}
                    disabled={e.alreadyAdded || importing()}
                    onClick={() => toggle(e)}
                  >
                    <img src={e.previewUrl} alt="" loading="lazy" draggable={false} />
                    <span class="seventv-code">:{e.shortcode}:</span>
                    <Show when={e.alreadyAdded}>
                      <span class="seventv-badge">Added</span>
                    </Show>
                    <Show when={!e.alreadyAdded && e.overlay}>
                      <span class="seventv-badge">Overlay</span>
                    </Show>
                    <span class="seventv-check" aria-hidden="true"><Icon name="check" /></span>
                  </button>
                )}
              </For>
            </div>

            <footer class="seventv-foot">
              <Show
                when={progress()}
                fallback={
                  <span class="muted">
                    <Show when={importable().length} fallback="Everything here is already in your pack.">
                      {selected().length} selected · {kb(selected().reduce((n, e) => n + e.size, 0))}
                      <Show when={selected().length > 150}> · big imports take a minute</Show>
                    </Show>
                  </span>
                }
              >
                {(pr) => (
                  <span class="seventv-progress">
                    <span class="seventv-progress-bar">
                      <span style={{ transform: `scaleX(${pr().total ? pr().done / pr().total : 0})` }} />
                    </span>
                    <span class="muted">
                      {pr().done < pr().total ? `Uploading ${pr().done} / ${pr().total}…` : "Saving your pack…"}
                    </span>
                  </span>
                )}
              </Show>
              <button class="primary" disabled={!selected().length || importing()} onClick={runImport}>
                {importing()
                  ? "Importing…"
                  : selected().length === 1
                    ? `Add :${selected()[0].shortcode}:`
                    : `Add ${selected().length} emoji`}
              </button>
            </footer>
          </div>
        )}
      </Show>
    </div>
  );
}
