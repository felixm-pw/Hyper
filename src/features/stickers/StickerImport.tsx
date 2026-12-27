import { signalId, stickerGroups } from "./groups";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import { openUrl } from "@/platform";
import type { EmojiPackApi } from "@/platform/contracts";
import type { PackImage, Packs, SavedSticker } from "@/types";
import { errorText } from "@/utils/errorText";
import { githubFolder, localFiles } from "./sources";
import { prepare, type Preview } from "./preview";

const wechat = "https://github.com/Nauxscript/wechat-stickers-data/tree/main/icons";

export default function StickerImport(props: {
  source: EmojiPackApi;
  images: PackImage[];
  onImported: (packs: Packs) => void;
  onBusy: (busy: boolean) => void;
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
  const [dragging, setDragging] = createSignal(false);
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
  }
  onCleanup(reset);

  async function preview(input: string | File[]) {
    if (busy()) return;
    reset();
    const { signal } = controller = new AbortController();
    setStatus("Opening pack…");
    setPhase("preview");
    try {
      const pack = typeof input !== "string" ? await localFiles(input, signal)
        : input.startsWith("https://github.com/") ? await githubFolder(input, signal)
        : await (await import("./signal")).signalPack(input, signal);
      const results = await prepare(pack, signal, setStatus);
      signal.throwIfAborted();
      setOrigin(pack.signalId);
      setTitle(pack.title);
      const name = input === wechat ? "WeChat" : pack.title === "Local files" ? "My stickers" : pack.title;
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
        ? "Could not open the link. Try a full Signal share link, a public GitHub folder or a local ZIP." : errorText(e));
    } finally {
      setPhase(undefined);
    }
  }

  async function save() {
    const list = chosen();
    if (!list.length || !packName().trim() || busy()) return;
    setPhase("save");
    props.onBusy(true);
    setError("");
    const ready: SavedSticker[] = [];
    const signal = controller!.signal;
    try {
      for (const item of list) {
        signal.throwIfAborted();
        setStatus(`Uploading ${ready.length + 1} of ${list.length}…`);
        const mxc = media().get(item.source) ?? staged.get(item.source) ?? await props.source.uploadSticker(item);
        staged.set(item.source, mxc);
        ready.push({ stickerPack: packName().trim(), shortcode: item.shortcode, info: item.info, source: origin() ? `signal:${origin()}:${item.source}` : item.source, mxc });
      }
      signal.throwIfAborted();
      setStatus("Saving your pack…");
      const packs = await props.source.saveStickers(ready);
      props.onImported(packs);
      reset();
      setStatus(`Imported ${ready.length} sticker${ready.length === 1 ? "" : "s"}.`);
    } catch (e) {
      setError(errorText(e));
      setStatus("");
    } finally {
      setPhase(undefined);
      props.onBusy(false);
    }
  }

  return (
    <div class="sticker-import" classList={{ dragging: dragging() }}
      onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={e => {
        e.preventDefault();
        e.stopPropagation();
        setDragging(false);
        if (e.dataTransfer?.files.length) void preview([...e.dataTransfer.files]);
      }}>
      <div class="sticker-actions">
        <button class="primary emoji-add" disabled={busy()} onClick={() => files.click()}>
          <Icon name="imageAdd" /> Add images or ZIP
        </button>
        <input type="file" hidden multiple ref={files} accept=".zip,.gif,.png,.apng,.webp,.jpg,.jpeg"
          onChange={e => {
            const selected = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = "";
            if (selected.length) void preview(selected);
          }} />
        <button class="link" onClick={() => openUrl("https://signalstickers.org/")}>Browse SignalStickers</button>
        <button class="link" disabled={busy()} onClick={() => preview(wechat)}>Preview WeChat defaults</button>
      </div>
      <form class="seventv-bar" onSubmit={e => { e.preventDefault(); void preview(link().trim()); }}>
        <input aria-label="Sticker pack link" placeholder="SignalStickers, signal.art or GitHub folder link"
          spellcheck={false} autocomplete="off" value={link()} disabled={busy()} onInput={e => setLink(e.currentTarget.value)} />
        <button disabled={!link().trim() || busy()}>Preview</button>
      </form>
      <p class="muted seventv-note">Drop saved WeChat images or a ZIP here. WeChat defaults come from the Nauxscript community collection.</p>
      <p class="muted seventv-note">Only import stickers you have permission to share. Selected images are uploaded to your Matrix homeserver as reusable, unencrypted media.</p>
      <Show when={status()}>
        <div role="status" class="loading-note seventv-note">
          <Show when={busy()}><span class="sync-spinner" /></Show>{status()}
          <Show when={phase() === "preview"}>
            <button class="link" onClick={() => controller?.abort()}>Cancel</button>
          </Show>
        </div>
      </Show>
      <Show when={error()}><p class="error seventv-note">{error()}</p></Show>
      <Show when={items().length}>
        <div class="seventv-panel">
          <div class="seventv-head">
            <div class="seventv-title">
              <strong>{title()}</strong>
              <span class="muted">{chosen().length} selected · {items().length - available().length} already added</span>
            </div>
            <button class="link" disabled={busy()} onClick={() => setSelected(new Set(available().map(i => i.source)))}>All</button>
            <button class="link" disabled={busy()} onClick={() => setSelected(new Set<string>())}>None</button>
            <button class="icon small" aria-label="Close preview" disabled={busy()} onClick={reset}><Icon name="close" /></button>
          </div>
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
                <img src={item.url} alt="" loading="lazy" />
                <span class="seventv-code">{item.shortcode}</span>
                <Show when={added()}><span class="seventv-badge">Added</span></Show>
                <span class="seventv-check" aria-hidden="true"><Icon name="check" /></span>
              </button>;
            }}</For>
          </div>
          <div class="sticker-confirm">
            <button class="primary" disabled={busy() || !packName().trim() || !chosen().length} onClick={save}>Import selected ({chosen().length})</button>
          </div>
        </div>
      </Show>
    </div>
  );
}
