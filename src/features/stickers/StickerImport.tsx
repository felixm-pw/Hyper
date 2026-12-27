import { signalId, stickerGroups } from "./groups";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import { openUrl } from "@/platform";
import type { EmojiPackApi } from "@/platform/contracts";
import type { PackImage, Packs, SavedSticker } from "@/types";
import { errorText } from "@/utils/errorText";
import { localFiles } from "./sources";
import { prepare, type Preview } from "./preview";
import { kb } from "@/features/emoji/SevenTvImport";

/** Where the Signal chip takes you: the gallery, in your own browser. */
const BROWSE_URL = "https://signalstickers.org/";

export default function StickerImport(props: {
  source: EmojiPackApi;
  images: PackImage[];
  onImported: (packs: Packs) => void;
  onBusy: (busy: boolean) => void;
  /** Hands out the file importer, so images can be dropped anywhere on the section. */
  onReady: (importFiles: (files: File[]) => void) => void;
}) {
  const [link, setLink] = createSignal("");
  const [packName, setPackName] = createSignal("");
  const [title, setTitle] = createSignal("");
  const [items, setItems] = createSignal<Preview[]>([]);
  const [selected, setSelected] = createSignal(new Set<string>());
  const [status, setStatus] = createSignal("");
  const [phase, setPhase] = createSignal<"preview" | "save">();
  const busy = () => !!phase();
  const [error, setError] = createSignal("");
  const [result, setResult] = createSignal("");
  const [progress, setProgress] = createSignal(0);
  const [origin, setOrigin] = createSignal<string>();
  const digest = (source: string) => source.replace(/^signal:[a-f0-9]{32}:/, "");
  const existing = createMemo(() => new Set(props.images
    .filter(i => !origin() || signalId(i.source) === origin())
    .map(i => i.source && digest(i.source))));
  const media = createMemo(() => new Map(props.images.map(i => [i.source && digest(i.source), i.mxc])));
  const available = () => items().filter(i => !existing().has(i.source));
  const chosen = () => available().filter(i => selected().has(i.source));
  let controller: AbortController | undefined;
  let files!: HTMLInputElement;
  const staged = new Map<string, string>();

  function reset() {
    controller?.abort();
    items().forEach(i => URL.revokeObjectURL(i.url));
    staged.clear();
    setItems([]);
    setStatus("");
    setError("");
    setResult("");
  }
  onCleanup(reset);

  // Esc closes the preview or cancels a lookup, not the whole settings page.
  // Capture phase, so it's seen before the page-level Esc handler.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || (!items().length && !busy())) return;
    e.stopImmediatePropagation();
    if (phase() !== "save") reset();
  };
  window.addEventListener("keydown", onKey, true);
  onCleanup(() => window.removeEventListener("keydown", onKey, true));

  async function preview(input: string | File[]) {
    if (busy()) return;
    reset();
    const { signal } = controller = new AbortController();
    setStatus("Opening pack…");
    setPhase("preview");
    try {
      const pack = typeof input !== "string" ? await localFiles(input, signal)
        : await (await import("./signal")).signalPack(input.includes("://") ? input : "https://" + input, signal);
      const results = await prepare(pack, signal, setStatus);
      signal.throwIfAborted();
      setOrigin(pack.signalId);
      setTitle(pack.title);
      const name = pack.title === "Local files" ? "My stickers" : pack.title;
      const saved = pack.signalId && props.images.find(i => signalId(i.source) === pack.signalId)?.stickerPack;
      setPackName(saved || name.replace(/\.(zip|png|apng|gif|webp|jpe?g)$/i, "").trim().slice(0, 64));
      setLink("");
      setItems(results.map(i => ({ ...i, url: URL.createObjectURL(i.file) })));
      setSelected(new Set(available().map(i => i.source)));
      const skipped = pack.items.length - results.length;
      setStatus(skipped ? `Skipped ${skipped} duplicate or unavailable image${skipped === 1 ? "" : "s"}.` : "");
    } catch (e) {
      setStatus("");
      if (!signal.aborted) setError(e instanceof TypeError
        ? "Could not open the link. Try a full Signal share link, or add the images yourself." : errorText(e));
    } finally {
      setPhase(undefined);
    }
  }

  async function save() {
    const list = chosen();
    if (!list.length || !packName().trim() || busy()) return;
    setPhase("save");
    setProgress(0);
    setStatus("");
    props.onBusy(true);
    setError("");
    const ready: SavedSticker[] = [];
    const signal = controller!.signal;
    try {
      for (const item of list) {
        signal.throwIfAborted();
        const mxc = media().get(item.source) ?? staged.get(item.source) ?? await props.source.uploadSticker(item);
        staged.set(item.source, mxc);
        ready.push({ stickerPack: packName().trim(), shortcode: item.shortcode, info: item.info, source: origin() ? `signal:${origin()}:${item.source}` : item.source, mxc });
        setProgress(ready.length);
      }
      signal.throwIfAborted();
      const packs = await props.source.saveStickers(ready);
      props.onImported(packs);
      reset();
      setResult(`Added ${ready.length} sticker${ready.length === 1 ? "" : "s"} to your collection.`);
    } catch (e) {
      setError(errorText(e));
      setStatus("");
    } finally {
      setPhase(undefined);
      props.onBusy(false);
    }
  }

  props.onReady(files => void preview(files));

  return (
    <div class="sticker-import">
      <div class="emoji-pack-head">
        <span class="muted emoji-count">
          {stickerGroups(props.images).length} pack{stickerGroups(props.images).length === 1 ? "" : "s"}
        </span>
        <button class="primary emoji-add" disabled={busy()} onClick={() => files.click()}>
          <Icon name="imageAdd" /> Add stickers
        </button>
        <input type="file" hidden multiple ref={files} accept=".zip,.gif,.png,.apng,.webp,.jpg,.jpeg"
          onChange={e => {
            const selected = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = "";
            if (selected.length) void preview(selected);
          }} />
      </div>
      <form class="seventv-bar" onSubmit={e => { e.preventDefault(); void preview(link().trim()); }}>
        <button type="button" class="seventv-mark" title="Browse packs on signalstickers.org"
          onClick={() => openUrl(BROWSE_URL).catch(() => window.open(BROWSE_URL))}>SIGNAL</button>
        <input aria-label="Sticker pack link" placeholder="Paste a SignalStickers or signal.art pack link"
          spellcheck={false} autocomplete="off" value={link()} disabled={busy()}
          onInput={e => setLink(e.currentTarget.value)}
          onPaste={e => {
            const text = e.clipboardData?.getData("text").trim() ?? "";
            if (/^(https:\/\/)?((www\.)?signalstickers\.org\/pack|signal\.art\/addstickers)\//i.test(text)) {
              queueMicrotask(() => void preview(text));
            }
          }} />
        <button type="submit" disabled={!link().trim() || busy()}>{phase() === "preview" ? "Looking…" : "Look up"}</button>
      </form>
      <Show when={status()}>
        <div role="status" class="loading-note seventv-note">
          <Show when={busy()}><span class="sync-spinner" /></Show>{status()}
          <Show when={phase() === "preview"}>
            <button class="link" onClick={() => controller?.abort()}>Cancel</button>
          </Show>
        </div>
      </Show>
      <Show when={error()}><p class="error seventv-note">{error()}</p></Show>
      <Show when={result()}>
        <p role="status" class="seventv-note seventv-done"><Icon name="check" /> {result()}</p>
      </Show>
      <Show when={items().length}>
        <div class="seventv-panel">
          <header class="seventv-head">
            <span class="seventv-title">
              <strong>{title()}</strong>
              <span class="muted">{origin() ? "Signal pack" : "Your images"} · {items().length} sticker{items().length === 1 ? "" : "s"}</span>
            </span>
            <Show when={available().length > 1 && !busy()}>
              <button class="link" onClick={() => setSelected(new Set(available().map(i => i.source)))}>Select all</button>
              <button class="link" onClick={() => setSelected(new Set<string>())}>Select none</button>
            </Show>
            <button class="icon small" title="Close (Esc)" aria-label="Close preview" disabled={busy()} onClick={reset}><Icon name="close" /></button>
          </header>
          <label class="pack-name">Pack name
            <input list="existing-packs" maxlength={64} value={packName()} disabled={busy()}
              onInput={e => setPackName(e.currentTarget.value)} placeholder="Choose or create a pack" />
            <datalist id="existing-packs">
              <For each={stickerGroups(props.images)}>{group => <option value={group.name} />}</For>
            </datalist>
          </label>
          <div class="seventv-grid">
            <For each={items()}>{item => {
              const added = () => existing().has(item.source);
              const active = () => selected().has(item.source) && !added();
              return <button class="seventv-tile" classList={{ chosen: active(), added: added() }}
                aria-pressed={active()} title={item.shortcode} disabled={busy() || added()}
                onClick={() => {
                  const next = new Set(selected());
                  if (active()) next.delete(item.source);
                  else next.add(item.source);
                  setSelected(next);
                }}>
                <img src={item.url} alt="" loading="lazy" draggable={false} />
                <span class="seventv-code">{item.shortcode}</span>
                <Show when={added()}><span class="seventv-badge">Added</span></Show>
                <span class="seventv-check" aria-hidden="true"><Icon name="check" /></span>
              </button>;
            }}</For>
          </div>
          <footer class="seventv-foot">
            <Show when={phase() === "save"} fallback={
              <span class="muted">
                <Show when={available().length} fallback="Everything here is already in your collection.">
                  {chosen().length} selected · {kb(chosen().reduce((n, i) => n + i.info.size, 0))}
                </Show>
              </span>
            }>
              <span class="seventv-progress">
                <span class="seventv-progress-bar">
                  <span style={{ transform: `scaleX(${chosen().length ? progress() / chosen().length : 0})` }} />
                </span>
                <span class="muted">
                  {progress() < chosen().length ? `Uploading ${progress()} / ${chosen().length}…` : "Saving your pack…"}
                </span>
              </span>
            </Show>
            <button class="primary" disabled={busy() || !packName().trim() || !chosen().length} onClick={save}>
              {phase() === "save" ? "Importing…" : `Add ${chosen().length} sticker${chosen().length === 1 ? "" : "s"}`}
            </button>
          </footer>
        </div>
      </Show>
    </div>
  );
}
