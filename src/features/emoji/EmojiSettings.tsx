import CustomPacks from "./CustomPacks";
import { customPack } from "./packNames";
import { PackHeading, Tile } from "./PackEditor";
import { signalId, stickerGroups, type StickerGroup } from "@/features/stickers/groups";
// Personal emoji and stickers share the MSC2545 image pack used by Cinny.
import PackThumbnail from "@/features/stickers/PackThumbnail";
import PackTabs from "@/features/stickers/PackTabs";
import StickerImport from "@/features/stickers/StickerImport";
import { batch, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { errorText } from "@/utils/errorText";
import type { EmojiPackApi } from "@/platform/contracts";
import type { PackImage, Packs } from "@/types";
import Icon from "@/components/icons/Icon";
import SevenTvImport from "@/features/emoji/SevenTvImport";

/** `Party Parrot (2).gif` → `party_parrot_2`; the server cleans it again. */
const shortcodeFrom = (fileName: string) =>
  fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[^\p{L}\p{N}_+-]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase() || "emoji";

type Upload = { id: number; name: string; preview: string };
let uploadId = 0;

export default function EmojiSettings(props: { source: EmojiPackApi; onChanged: () => void }) {
  // A store reconciled by shortcode: unchanged tiles keep their DOM (and
  // their loaded picture) when the packs come back after an edit.
  const [packs, setPacks] = createStore<Packs>({ images: [] });
  const [stickers, setStickers] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const visible = createMemo(() => packs.images.filter(i => stickers() ? i.sticker || i.stickerOnly : !i.stickerOnly && !customPack(i)));
  const groups = createMemo(() => stickerGroups(packs.images));
  const [openKey, setOpenKey] = createSignal<string>();
  const activePack = createMemo(() => groups().find(group => group.key === openKey()));
  const [loaded, setLoaded] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [uploads, setUploads] = createSignal<Upload[]>([]);
  const [dragging, setDragging] = createSignal(false);
  let fileInput!: HTMLInputElement;
  let importStickers: (files: File[]) => void = () => {};

  const apply = (p: Packs) => setPacks(reconcile(p, { key: "shortcode" }));

  onMount(() => {
    props.source.packs().then(
      (p) => {
        apply(p);
        setLoaded(true);
      },
      (e) => {
        setError(errorText(e));
        setLoaded(true);
      },
    );
  });

  /** Run an edit; on success show the new packs and refresh the composer's emoji. */
  async function edit(p: Promise<Packs>, applied?: () => void): Promise<boolean> {
    setError(null);
    try {
      const next = await p;
      batch(() => {
        apply(next);
        applied?.();
      });
      props.onChanged();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }

  const stickerRefs = (images: PackImage[]) =>
    images.map(({ shortcode, mxc, source, stickerPack }) => ({ shortcode, mxc, source, pack: stickerPack }));

  async function removeStickers(images: PackImage[]) {
    if (saving()) return false;
    setSaving(true);
    try {
      return await edit(props.source.removeStickers(stickerRefs(images)));
    } finally {
      setSaving(false);
    }
  }

  async function renamePack(group: StickerGroup, to: string) {
    if (saving()) return;
    // Packs are told apart by name, so sharing one would merge them for good.
    if (groups().some(g => g.key !== group.key && g.name.toLowerCase() === to.toLowerCase())) {
      return setError(`You already have a pack called “${to}”.`);
    }
    setSaving(true);
    try {
      await edit(props.source.renameStickerPack(stickerRefs(group.images), to),
        () => { if (openKey() === group.key && !signalId(group.images[0].source)) setOpenKey("name:" + to); });
    } finally {
      setSaving(false);
    }
  }

  async function addFiles(files: Iterable<File>) {
    const images = [...files].filter((f) => f.type.startsWith("image/"));
    if (!images.length) return setError("Only images can be emoji.");
    const jobs = images.map((file) => ({ id: ++uploadId, name: file.name, preview: URL.createObjectURL(file), file }));
    setUploads((u) => [...u, ...jobs.map(({ file: _, ...j }) => j)]);
    // One at a time: each upload rewrites the pack, so they queue up anyway.
    for (const job of jobs) {
      const size = await createImageBitmap(job.file)
        .then((b) => {
          const s = [b.width, b.height] as const;
          b.close();
          return s;
        })
        .catch(() => [undefined, undefined] as const);
      await edit(props.source.add(job.file, shortcodeFrom(job.name), size[0], size[1]));
      setUploads((u) => u.filter((x) => x.id !== job.id));
      URL.revokeObjectURL(job.preview);
    }
  }
  onCleanup(() => uploads().forEach((u) => URL.revokeObjectURL(u.preview)));

  // Drop images anywhere on your pack.
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };
  const onDragLeave = (e: DragEvent) => {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setDragging(false);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) stickers() ? importStickers(files) : addFiles(files);
  };

  return (
    <>
      <PackTabs stickers={stickers()} disabled={saving() || !!uploads().length} change={value => {
        setDragging(false);
        setOpenKey(undefined);
        setStickers(value);
      }} />
      <section
        class="settings-section emoji-mine"
        classList={{ dragging: dragging() }}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <Show when={!stickers()} fallback={
          <>
            <h3>Your packs</h3>
            <StickerImport source={props.source} images={packs.images} onBusy={setSaving}
              onImported={apply} onReady={run => (importStickers = run)} />
          </>
        }>
          <h3>Your pack</h3>
          <div class="emoji-pack-head">
            <span class="muted emoji-count">
              {visible().length} emoji
            </span>
            <button class="primary emoji-add" onClick={() => fileInput.click()}>
              <Icon name="imageAdd" /> Add emoji
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/gif,image/webp,image/jpeg,image/apng"
              multiple
              hidden
              onChange={(e) => {
                const files = [...(e.currentTarget.files ?? [])];
                e.currentTarget.value = ""; // picking the same file again still fires
                addFiles(files);
              }}
            />
          </div>

          <SevenTvImport
            source={props.source}
            onImported={(p) => {
              apply(p);
              props.onChanged();
            }}
          />
        </Show>
        <Show when={error()}>
          <p class="error emoji-error">{error()}</p>
        </Show>

        <div class="emoji-grid" classList={{ "sticker-library": stickers() }} inert={saving()}>
          <Show when={loaded()} fallback={<For each={Array(8)}>{() => <div class="emoji-tile"><span class="skeleton" /></div>}</For>}>
            <Show when={stickers() && !activePack()} fallback={
              <>
                <Show when={stickers() && activePack()} keyed>
                  {group => <>
                    <button class="link pack-back" onClick={() => setOpenKey(undefined)}>‹ All packs</button>
                    <PackHeading name={group.name} count={group.images.length} noun="sticker"
                      remove={() => removeStickers(group.images)} rename={to => void renamePack(group, to)} />
                  </>}
                </Show>
                <For each={stickers() ? activePack()?.images : visible()}>
                  {image => <Tile
                    image={image}
                    onRename={to => edit(props.source.rename(image.shortcode, to))}
                    onRemove={() => stickers() ? removeStickers([image]) : edit(props.source.remove(image.shortcode))}
                  />}
                </For>
              </>
            }>
              <div class="pack-covers">
                <For each={groups()}>{group => (
                  <button aria-label={`Edit pack ${group.name}`} title={group.name} onClick={() => setOpenKey(group.key)}>
                    <PackThumbnail image={group.images[0]} />
                    <strong>{group.name}</strong>
                    <small>{group.images.length} {group.images.length === 1 ? "sticker" : "stickers"}</small>
                  </button>
                )}</For>
              </div>
            </Show>
            <For each={uploads()}>
              {(u) => (
                <div class="emoji-tile uploading" title={`Uploading ${u.name}`}>
                  <img src={u.preview} alt="" />
                  <span class="emoji-code muted">Uploading…</span>
                </div>
              )}
            </For>
          </Show>
        </div>
        <Show when={!stickers() && loaded() && !visible().length && !uploads().length}>
          <p class="muted emoji-empty">
            No emoji yet. Add images, or drop them here. The file name becomes the
            <code> :shortcode: </code>you type.
          </p>
        </Show>
        <Show when={stickers() && loaded() && !visible().length}>
          <p class="muted emoji-empty">No stickers yet. Paste a Signal pack link, or add images or a ZIP. You can drop them here too.</p>
        </Show>
        <div class="emoji-drop-hint" aria-hidden="true">
          <Icon name="imageAdd" /> {stickers() ? "Drop to add stickers" : "Drop to add to your pack"}
        </div>
      </section>
      <Show when={!stickers() && loaded()}>
        <CustomPacks images={packs.images} source={props.source} busy={setSaving} edit={edit} />
      </Show>
    </>
  );
}
