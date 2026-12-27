// The heading and tiles of an opened pack, shared by emoji and stickers.
import { createSignal, onCleanup, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import PackThumbnail from "@/features/stickers/PackThumbnail";
import type { PackImage } from "@/types";

export function PackHeading(props: { name: string; count: number; noun: "sticker" | "emoji"; remove: () => Promise<boolean> }) {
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
          <span>Remove {props.count} {props.noun}{props.noun === "sticker" && props.count !== 1 ? "s" : ""} from your collection?</span>
          <button class="link" onClick={() => setConfirm(false)}>Cancel</button>
          <button class="pack-delete" onClick={() => { setConfirm(false); void props.remove(); }}>Confirm deletion</button>
        </div>
      </Show>
    </div>
  );
}

export function Tile(props: {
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
