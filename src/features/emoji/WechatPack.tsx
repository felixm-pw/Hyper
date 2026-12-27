import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import type { EmojiPackApi } from "@/platform/contracts";
import type { PackImage, Packs, SavedSticker } from "@/types";
import { errorText } from "@/utils/errorText";
import { fetchBytes } from "@/features/stickers/sources";
import { inspect } from "@/features/stickers/preview";
import { PackHeading, Tile } from "./PackEditor";
import icons from "./wechat.json";
import logo from "./wechat.svg";

// The manifest pins filenames, English shortcode aliases and SHA-256 digests.
// Fetch only on request. The personal Matrix pack owns the resulting media.
const base = "https://raw.githubusercontent.com/Nauxscript/wechat-stickers-data/6964590cebdd32361b2a4dd6553696286d9d1860/icons/";

export default function WechatPack(props: {
  images: PackImage[];
  source: EmojiPackApi;
  /** Applies an edit and shows its error, if any. */
  edit: (change: Promise<Packs>) => Promise<boolean>;
  busy: (active: boolean) => void;
}) {
  const images = createMemo(() => props.images.filter(i => i.source?.startsWith("wechat:")));
  const missing = createMemo(() => {
    const present = new Set(images().map(i => i.source));
    return icons.filter(([, name]) => !present.has("wechat:" + name));
  });
  const [open, setOpen] = createSignal(false);
  createEffect(() => { if (!images().length) setOpen(false); });
  const [status, setStatus] = createSignal("");
  const [error, setError] = createSignal("");
  const controller = new AbortController();
  onCleanup(() => controller.abort());

  async function removePack() {
    props.busy(true);
    try {
      return await props.edit(props.source.removeWechat());
    } finally {
      props.busy(false);
    }
  }

  async function add() {
    if (status()) return;
    props.busy(true);
    setError("");
    setStatus("Downloading…");
    try {
      const pending = missing();
      const ready: SavedSticker[] = [];
      let index = 0, done = 0, failure = "";
      const signal = controller.signal;
      async function worker() {
        while (index < pending.length && !signal.aborted) {
          const [path, name, hash] = pending[index++];
          try {
            const bytes = await fetchBytes(base + encodeURIComponent(path), signal, 128 * 1024);
            const item = await inspect(new Blob([bytes]), "wc_" + name);
            if (item.source !== "sticker:" + hash) throw Error("Unexpected WeChat image.");
            signal.throwIfAborted();
            const mxc = await props.source.uploadSticker(item);
            ready.push({ mxc, shortcode: item.shortcode, info: item.info, source: "wechat:" + name });
          } catch (e) {
            failure = errorText(e);
          }
          setStatus(`${++done} / ${pending.length}`);
        }
      }
      await Promise.all(Array.from({ length: 3 }, worker));
      signal.throwIfAborted();
      if (ready.length) {
        setStatus("Saving…");
        await props.edit(props.source.saveStickers(ready));
      }
      if (failure) setError(`Some emoji couldn’t be added. ${images().length ? "Open the pack to add the rest." : "Press the pack to try again."} ${failure}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      props.busy(false);
      setStatus("");
    }
  }

  return (
    <section class="settings-section">
      <h3>Custom Packs</h3>
      <div class="emoji-grid" inert={open() && !!status()}>
        <Show when={open()} fallback={
          <div class="pack-covers">
            <button classList={{ off: !images().length, working: !!status() }}
              aria-label={images().length ? "Edit pack WeChat" : "Add pack WeChat"}
              title={images().length ? "WeChat" : `Add ${icons.length} WeChat emoji`}
              onClick={() => images().length ? setOpen(true) : add()}>
              <img src={logo} alt="" draggable={false} />
              <strong>WeChat</strong>
              <small role="status">{status() || (images().length ? `${images().length} emoji` : "Not added")}</small>
            </button>
          </div>
        }>
          <button class="link pack-back" onClick={() => setOpen(false)}>‹ All packs</button>
          <PackHeading name="WeChat" count={images().length} noun="emoji" remove={removePack} />
          <Show when={missing().length}>
            <button class="link pack-back" onClick={add}>{status() || `Add ${missing().length} missing emoji`}</button>
          </Show>
          <For each={images()}>{image =>
            <Tile image={image}
              onRename={to => props.edit(props.source.rename(image.shortcode, to))}
              onRemove={() => props.edit(props.source.remove(image.shortcode))} />
          }</For>
        </Show>
      </div>
      <Show when={error()}><p class="error seventv-note">{error()}</p></Show>
    </section>
  );
}
