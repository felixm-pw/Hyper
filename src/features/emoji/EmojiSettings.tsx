import WechatPack from "./WechatPack";
import { stickerGroups } from "@/features/stickers/groups";
// Personal emoji and stickers share the MSC2545 image pack used by Cinny.
import PackThumbnail from "@/features/stickers/PackThumbnail";
import PackTabs from "@/features/stickers/PackTabs";
import StickerImport from "@/features/stickers/StickerImport";
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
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
  const visible = createMemo(() => packs.images.filter(i => stickers() ? i.sticker || i.stickerOnly : !i.stickerOnly && !i.source?.startsWith("wechat:")));
  const groups = createMemo(() => stickerGroups(packs.images));
  const [openKey, setOpenKey] = createSignal<string>();
  const activePack = createMemo(() => groups().find(group => group.key === openKey()));
  const [loaded, setLoaded] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [uploads, setUploads] = createSignal<Upload[]>([]);
  const [dragging, setDragging] = createSignal(false);
  let fileInput!: HTMLInputElement;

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
  async function edit(p: Promise<Packs>): Promise<boolean> {
    setError(null);
    try {
      apply(await p);
      props.onChanged();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }

  async function removeStickers(images: PackImage[]) {
    if (saving()) return false;
    setSaving(true);
    try {
      return await edit(props.source.removeStickers(images.map(({ shortcode, mxc, source, stickerPack }) =>
        ({ shortcode, mxc, source, pack: stickerPack }))));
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
    if (e.dataTransfer?.files.length) addFiles(e.dataTransfer.files);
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
        onDragOver={e => !stickers() && onDragOver(e)}
        onDragLeave={onDragLeave}
        onDrop={e => stickers() ? e.preventDefault() : onDrop(e)}
      >
        <Show when={!stickers()} fallback={
          <>
            <h3>Import stickers</h3>
            <StickerImport source={props.source} images={packs.images} onBusy={setSaving}
              onImported={apply} />
            <h3>Your sticker packs ({groups().length})</h3>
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

          <Show when={import.meta.env.MODE !== "web"}>
          <SevenTvImport
            source={props.source}
            onImported={(p) => {
              apply(p);
              props.onChanged();
            }}
          />
          </Show>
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
                    <PackHeading name={group.name} count={group.images.length}
                      remove={() => removeStickers(group.images)} />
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
          <p class="muted emoji-empty">Your stickers will appear here and in the chat picker.</p>
        </Show>
        <div class="emoji-drop-hint" aria-hidden="true">
          <Icon name="imageAdd" /> Drop to add to your pack
        </div>
      </section>
      <Show when={!stickers() && loaded()}>
        <WechatPack images={packs.images} source={props.source} busy={setSaving}
          changed={p => { apply(p); props.onChanged(); }} />
      </Show>
    </>
  );
}

function PackHeading(props: { name: string; count: number; remove: () => Promise<boolean> }) {
  const [confirm, setConfirm] = createSignal(false);
  return (
    <div class="pack-heading">
      <h4>{props.name} ({props.count})</h4>
      <Show when={confirm()} fallback={
        <button class="link pack-delete" aria-label={`Delete pack ${props.name}`} onClick={() => setConfirm(true)}>
          Delete pack
        </button>
      }>
        <div class="pack-confirm">
          <span>Remove {props.count} sticker{props.count === 1 ? "" : "s"} from your collection?</span>
          <button class="link" onClick={() => setConfirm(false)}>Cancel</button>
          <button class="pack-delete" onClick={() => { setConfirm(false); void props.remove(); }}>Confirm deletion</button>
        </div>
      </Show>
    </div>
  );
}

function Tile(props: {
  image: PackImage;
  onRename: (to: string) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  const [editing, setEditing] = createSignal(false);
  const [armed, setArmed] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  let disarm: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(disarm));

  // Remove takes two clicks: the first arms it (it turns red), the second removes.
  async function remove() {
    if (!armed()) {
      setArmed(true);
      clearTimeout(disarm);
      disarm = setTimeout(() => setArmed(false), 2500);
      return;
    }
    clearTimeout(disarm);
    setBusy(true);
    if (!(await props.onRemove())) {
      setBusy(false);
      setArmed(false);
    }
  }

  let committed = false;
  async function commit(value: string) {
    if (committed) return;
    committed = true;
    setEditing(false);
    const to = value.trim().replace(/^:+|:+$/g, "");
    if (!to || to === props.image.shortcode) return;
    setBusy(true);
    await props.onRename(to);
    setBusy(false);
  }

  return (
    <div class="emoji-tile" classList={{ armed: armed(), busy: busy() }}>
      <PackThumbnail image={props.image} />
      <Show
        when={editing()}
        fallback={
          <button
            class="emoji-code"
            title={`:${props.image.shortcode}: (click to rename)`}
            onClick={() => {
              committed = false;
              setEditing(true);
            }}
          >
            {props.image.stickerOnly ? props.image.shortcode : `:${props.image.shortcode}:`}
          </button>
        }
      >
        <input
          class="emoji-code-input"
          value={props.image.shortcode}
          spellcheck={false}
          ref={(el) =>
            queueMicrotask(() => {
              el.focus();
              el.select();
            })
          }
          onBlur={(e) => commit(e.currentTarget.value)}
          on:keydown={(e) => {
            if (e.key === "Enter") commit((e.currentTarget as HTMLInputElement).value);
            if (e.key === "Escape") {
              e.stopPropagation(); // don't close settings
              committed = true;
              setEditing(false);
            }
          }}
        />
      </Show>
      <Show when={props.image.stickerOnly}>
        <span class="emoji-badge" title="Sticker only: can't be typed as :shortcode:">sticker</span>
      </Show>
      <button
        class="emoji-remove"
        title={armed() ? "Click again to remove" : "Remove"}
        aria-label={armed() ? `Click again to remove :${props.image.shortcode}:` : `Remove :${props.image.shortcode}:`}
        onClick={remove}
      >
        <Icon name={armed() ? "trash" : "close"} />
      </button>
    </div>
  );
}
