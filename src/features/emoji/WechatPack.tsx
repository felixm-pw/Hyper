import { createMemo, createSignal, onCleanup, Show } from "solid-js";
import type { EmojiPackApi } from "@/platform/contracts";
import type { PackImage, Packs, SavedSticker } from "@/types";
import { errorText } from "@/utils/errorText";
import { fetchBytes } from "@/features/stickers/sources";
import { inspect } from "@/features/stickers/preview";
import icons from "./wechat.json";

// The manifest pins filenames, English shortcode aliases and SHA-256 digests.
// Fetch only on request. The personal Matrix pack owns the resulting media.
const base = "https://raw.githubusercontent.com/Nauxscript/wechat-stickers-data/6964590cebdd32361b2a4dd6553696286d9d1860/icons/";

export default function WechatPack(props: {
  images: PackImage[];
  source: EmojiPackApi;
  changed: (packs: Packs) => void;
  busy: (active: boolean) => void;
}) {
  const missing = createMemo(() => {
    const present = new Set(props.images.map(i => i.source));
    return icons.filter(([, name]) => !present.has("wechat:" + name));
  });
  const count = () => icons.length - missing().length;
  const [status, setStatus] = createSignal("");
  const [error, setError] = createSignal("");
  const [confirm, setConfirm] = createSignal(false);
  const controller = new AbortController();
  onCleanup(() => controller.abort());

  async function run(remove: boolean) {
    if (status()) return;
    setConfirm(false);
    props.busy(true);
    setError("");
    setStatus(remove ? "Removing…" : "Downloading…");
    try {
      if (remove) return props.changed(await props.source.removeWechat());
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
          setStatus(`Adding ${++done} of ${pending.length}…`);
        }
      }
      await Promise.all(Array.from({ length: 3 }, worker));
      signal.throwIfAborted();
      if (ready.length) {
        setStatus("Saving pack…");
        props.changed(await props.source.saveStickers(ready));
      }
      if (failure) setError(`Some emoji couldn’t be added. Retry to finish. ${failure}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      props.busy(false);
      setStatus("");
    }
  }

  return (
    <section class="settings-section">
      <h3>WeChat emoji</h3>
      <div class="emoji-pack-head">
        <span class="muted emoji-count" role="status">{status() || (count() ? `${count()} of ${icons.length} added` : `${icons.length} default emoji`)}</span>
        <Show when={count() && !status()}>
          <button class="link" onClick={() => confirm() ? run(true) : setConfirm(true)}>{confirm() ? "Confirm removal" : "Remove pack"}</button>
          <Show when={confirm()}><button class="link" onClick={() => setConfirm(false)}>Cancel</button></Show>
        </Show>
        <Show when={missing().length && !confirm()}>
          <button class="primary emoji-add" disabled={!!status()} onClick={() => run(false)}>{count() ? "Retry missing emoji" : "Download WeChat pack"}</button>
        </Show>
      </div>
      <p class="muted seventv-note">From Nauxscript’s community collection. Added to your Matrix account and shown below Custom in the picker.</p>
      <Show when={error()}><p class="error">{error()}</p></Show>
    </section>
  );
}
