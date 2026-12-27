import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import type { EmojiPackApi } from "@/platform/contracts";
import type { PackId, PackImage, Packs, SavedSticker } from "@/types";
import { errorText } from "@/utils/errorText";
import { fetchBytes } from "@/features/stickers/sources";
import { inspect } from "@/features/stickers/preview";
import { PackHeading, Tile } from "./PackEditor";
import { PACK_NAMES, packOf } from "./packNames";
import msn from "./msn.json";
import msnLogo from "./msn.png"; // Public domain redraw by Sebastian Wallroth, Wikimedia Commons
import wechat from "./wechat.json";
import wechatLogo from "./wechat.svg";
import yahoo from "./yahoo.json";
import yahooLogo from "./yahoo.png"; // From KDE's Kopete

// The manifests pin filenames, English shortcode aliases and SHA-256 digests.
// Fetch only on request. The personal Matrix pack owns the resulting media.
type Pack = { id: PackId; logo: string; prefix: string; base: string; icons: string[][] };
const PACKS: Pack[] = [
  {
    id: "wechat", logo: wechatLogo, prefix: "wc_", icons: wechat,
    base: "https://raw.githubusercontent.com/felixm-pw/wechat-stickers-data/6964590cebdd32361b2a4dd6553696286d9d1860/icons/",
  },
  {
    id: "msn", logo: msnLogo, prefix: "msn_", icons: msn,
    base: "https://raw.githubusercontent.com/felixm-pw/msn-emoticons/4f987790de5e222c8219d9f35ce5a63520b95e80/original/",
  },
  {
    id: "yahoo", logo: yahooLogo, prefix: "ym_", icons: yahoo,
    base: "https://raw.githubusercontent.com/felixm-pw/ym_emo_fb/beb432ed4aea5c3e46054943cf46012a541e0ea1/images/",
  },
];

export default function CustomPacks(props: {
  images: PackImage[];
  source: EmojiPackApi;
  /** Applies an edit and shows its error, if any. */
  edit: (change: Promise<Packs>) => Promise<boolean>;
  busy: (active: boolean) => void;
}) {
  const imagesOf = (pack: Pack) => props.images.filter(i => packOf(i.source) === pack.id);
  const missingFrom = (pack: Pack) => {
    const present = new Set(imagesOf(pack).map(i => i.source));
    return pack.icons.filter(([, name]) => !present.has(`${pack.id}:${name}`));
  };
  const [open, setOpen] = createSignal<Pack>();
  createEffect(() => { const pack = open(); if (pack && !imagesOf(pack).length) setOpen(undefined); });
  /** The pack being added: one at a time. */
  const [adding, setAdding] = createSignal<Pack>();
  const [status, setStatus] = createSignal("");
  const [error, setError] = createSignal("");
  const controller = new AbortController();
  onCleanup(() => controller.abort());

  async function removePack(pack: Pack) {
    props.busy(true);
    try {
      return await props.edit(props.source.removeCustomPack(pack.id));
    } finally {
      props.busy(false);
    }
  }

  async function add(pack: Pack) {
    if (adding()) return;
    setAdding(pack);
    props.busy(true);
    setError("");
    setStatus("Downloading…");
    try {
      const pending = missingFrom(pack);
      const ready: SavedSticker[] = [];
      let index = 0, done = 0, failure = "";
      const signal = controller.signal;
      async function worker() {
        while (index < pending.length && !signal.aborted) {
          const [path, name, hash] = pending[index++];
          try {
            const bytes = await fetchBytes(pack.base + encodeURIComponent(path), signal, 128 * 1024);
            const item = await inspect(new Blob([bytes]), pack.prefix + name);
            if (item.source !== "sticker:" + hash) throw Error(`Unexpected ${PACK_NAMES[pack.id]} image.`);
            signal.throwIfAborted();
            const mxc = await props.source.uploadSticker(item);
            ready.push({ mxc, shortcode: item.shortcode, info: item.info, source: `${pack.id}:${name}` });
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
      if (failure) setError(`Some emoji couldn’t be added. ${imagesOf(pack).length ? "Open the pack to add the rest." : "Press the pack to try again."} ${failure}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      props.busy(false);
      setStatus("");
      setAdding(undefined);
    }
  }

  return (
    <section class="settings-section">
      <h3>Custom Packs</h3>
      <div class="emoji-grid" inert={!!open() && !!adding()}>
        <Show when={open()} keyed fallback={
          <div class="pack-covers">
            <For each={PACKS}>{pack => {
              const name = PACK_NAMES[pack.id];
              const count = createMemo(() => imagesOf(pack).length);
              const working = () => adding() === pack;
              return (
                <button classList={{ off: !count(), working: working() }} disabled={!!adding() && !working()}
                  aria-label={`${count() ? "Edit" : "Add"} pack ${name}`}
                  title={count() ? name : `Add ${pack.icons.length} ${name} emoji`}
                  onClick={() => count() ? setOpen(pack) : add(pack)}>
                  <img src={pack.logo} alt="" draggable={false} />
                  <strong>{name}</strong>
                  <small role="status">{(working() && status()) || (count() ? `${count()} emoji` : "Not added")}</small>
                </button>
              );
            }}</For>
          </div>
        }>
          {pack => {
            const images = createMemo(() => imagesOf(pack));
            const missing = createMemo(() => missingFrom(pack).length);
            return <>
              <button class="link pack-back" onClick={() => setOpen(undefined)}>‹ All packs</button>
              <PackHeading name={PACK_NAMES[pack.id]} count={images().length} noun="emoji" remove={() => removePack(pack)} />
              <Show when={missing()}>
                <button class="link pack-back" onClick={() => add(pack)}>{status() || `Add ${missing()} missing emoji`}</button>
              </Show>
              <For each={images()}>{image =>
                <Tile image={image}
                  onRename={to => props.edit(props.source.rename(image.shortcode, to))}
                  onRemove={() => props.edit(props.source.remove(image.shortcode))} />
              }</For>
            </>;
          }}
        </Show>
      </div>
      <Show when={error()}><p class="error seventv-note">{error()}</p></Show>
    </section>
  );
}
