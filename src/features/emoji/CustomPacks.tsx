import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import type { EmojiPackApi } from "@/platform/contracts";
import type { PackImage, Packs, SavedSticker } from "@/types";
import { errorText } from "@/utils/errorText";
import { fetchBytes } from "@/features/stickers/sources";
import { inspect } from "@/features/stickers/preview";
import { PackHeading, Tile } from "./PackEditor";
import PackThumbnail from "@/features/stickers/PackThumbnail";
import { emojiUrl, loadArchive, logoUrl, type ArchivePack } from "./archive";
import { customPack, type PackLabel } from "./packNames";

const MAX_EMOJI_BYTES = 256 * 1024;

// The list from last time this page was open, shown while it's checked again.
const [archive, setArchive] = createSignal<ArchivePack[]>();

export default function CustomPacks(props: {
  images: PackImage[];
  source: EmojiPackApi;
  /** Applies an edit and shows its error, if any. */
  edit: (change: Promise<Packs>) => Promise<boolean>;
  busy: (active: boolean) => void;
}) {
  const imagesOf = (id: string) => props.images.filter(i => customPack(i)?.id === id);
  const offered = (id: string) => archive()?.find(pack => pack.id === id);
  const missingFrom = (id: string) => {
    const present = new Set(imagesOf(id).map(i => i.source));
    return offered(id)?.emoji.filter(e => !present.has(`${id}:${e.name}`)) ?? [];
  };
  /** Everything on offer, plus packs you have that aren't on the list (or while it loads). */
  const covers = createMemo(() => {
    const packs = new Map<string, string>();
    for (const image of props.images) {
      const pack = customPack(image);
      if (pack) packs.set(pack.id, pack.name);
    }
    for (const { id, name } of archive() ?? []) packs.set(id, name);
    return [...packs].map(([id, name]): PackLabel => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });
  const ids = createMemo(() => covers().map(pack => pack.id), [], { equals: (a, b) => a.join() === b.join() });
  const nameOf = (id: string) => covers().find(pack => pack.id === id)?.name ?? id;

  const [open, setOpen] = createSignal<string>();
  createEffect(() => { const id = open(); if (id && !imagesOf(id).length) setOpen(undefined); });
  /** The pack being added: one at a time. */
  const [adding, setAdding] = createSignal<string>();
  const [status, setStatus] = createSignal("");
  const [error, setError] = createSignal("");
  const controller = new AbortController();
  onCleanup(() => controller.abort());

  const [listState, setListState] = createSignal<"loading" | "ready" | "failed">("loading");
  async function loadList() {
    setListState("loading");
    try {
      setArchive(await loadArchive(controller.signal));
      setListState("ready");
    } catch {
      if (!controller.signal.aborted) setListState("failed");
    }
  }
  onMount(loadList);

  async function removePack(id: string) {
    props.busy(true);
    try {
      return await props.edit(props.source.removeCustomPack(id));
    } finally {
      props.busy(false);
    }
  }

  async function add(id: string) {
    const pack = offered(id);
    if (adding() || !pack) return;
    setAdding(id);
    props.busy(true);
    setError("");
    setStatus("Downloading…");
    try {
      const pending = missingFrom(id);
      const ready: SavedSticker[] = [];
      let index = 0, done = 0, failure = "";
      const signal = controller.signal;
      const worker = async () => {
        while (index < pending.length && !signal.aborted) {
          const { file, name, hash } = pending[index++];
          try {
            const bytes = await fetchBytes(emojiUrl(id, file), signal, MAX_EMOJI_BYTES);
            const item = await inspect(new Blob([bytes]), pack.prefix + name);
            if (item.source !== "sticker:" + hash) throw Error(`Unexpected ${pack.name} image.`);
            signal.throwIfAborted();
            const mxc = await props.source.uploadSticker(item);
            ready.push({ mxc, shortcode: item.shortcode, info: item.info, source: `${id}:${name}`, emojiPack: pack.name });
          } catch (e) {
            failure = errorText(e);
          }
          setStatus(`${++done} / ${pending.length}`);
        }
      };
      await Promise.all(Array.from({ length: 3 }, worker));
      signal.throwIfAborted();
      if (ready.length) {
        setStatus("Saving…");
        await props.edit(props.source.saveStickers(ready));
      }
      if (failure) setError(`Some emoji couldn’t be added. ${imagesOf(id).length ? "Open the pack to add the rest." : "Press the pack to try again."} ${failure}`);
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
            <For each={ids()}>{id => {
              const name = () => nameOf(id);
              const images = createMemo(() => imagesOf(id));
              const count = () => images().length;
              const working = () => adding() === id;
              const [logoFailed, setLogoFailed] = createSignal(false);
              createEffect(() => { if (listState() === "ready") setLogoFailed(false); }); // back online: try again
              return (
                <button classList={{ off: !count(), working: working() }} disabled={!!adding() && !working()}
                  aria-label={`${count() ? "Edit" : "Add"} pack ${name()}`}
                  title={count() ? name() : `Add ${offered(id)?.emoji.length} ${name()} emoji`}
                  onClick={() => count() ? setOpen(id) : add(id)}>
                  <Show when={logoFailed() && count()} fallback={
                    <img src={logoUrl(id)} alt="" draggable={false} referrerpolicy="no-referrer" onError={() => setLogoFailed(true)} />
                  }>
                    <PackThumbnail image={images()[0]} />
                  </Show>
                  <strong>{name()}</strong>
                  <small role="status">{(working() && status()) || (count() ? `${count()} emoji` : "Not added")}</small>
                </button>
              );
            }}</For>
            <Show when={listState() === "loading" && !archive()}><p class="muted" role="status">Loading packs…</p></Show>
          </div>
        }>
          {id => {
            const images = createMemo(() => imagesOf(id));
            const missing = createMemo(() => missingFrom(id).length);
            return <>
              <button class="link pack-back" onClick={() => setOpen(undefined)}>‹ All packs</button>
              <PackHeading name={nameOf(id)} count={images().length} noun="emoji" remove={() => removePack(id)} />
              <Show when={missing()}>
                <button class="link pack-back" onClick={() => add(id)}>{status() || `Add ${missing()} missing emoji`}</button>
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
      <Show when={listState() === "failed"}>
        <p class="error seventv-note" role="alert">
          Couldn’t load the list of packs. <button class="link" onClick={loadList}>Try again</button>
        </p>
      </Show>
      <Show when={error()}><p class="error seventv-note">{error()}</p></Show>
    </section>
  );
}
