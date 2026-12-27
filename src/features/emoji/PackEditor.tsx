// The heading and tiles of an opened pack, shared by emoji and stickers.
import { createSignal, onCleanup, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import PackThumbnail from "@/features/stickers/PackThumbnail";
import type { PackImage } from "@/types";

/** The box a name turns into while you rename it. Enter or clicking away saves, Esc cancels. */
function NameInput(props: { value: string; class: string; label: string; maxLength?: number; done: (value?: string) => void }) {
  let finished = false;
  const finish = (value?: string) => {
    if (finished) return;
    finished = true;
    props.done(value);
  };
  return (
    <input
      class={props.class}
      value={props.value}
      aria-label={props.label}
      maxlength={props.maxLength}
      spellcheck={false}
      ref={(el) =>
        queueMicrotask(() => {
          el.focus();
          el.select();
        })
      }
      onBlur={(e) => finish(e.currentTarget.value)}
      on:keydown={(e) => {
        if (e.key === "Enter") finish((e.currentTarget as HTMLInputElement).value);
        if (e.key === "Escape") {
          e.stopPropagation(); // don't close settings
          finish();
        }
      }}
    />
  );
}

export function PackHeading(props: {
  name: string;
  count: number;
  noun: "sticker" | "emoji";
  remove: () => Promise<boolean>;
  /** Leave out for packs whose name is fixed. */
  rename?: (to: string) => void;
}) {
  const [confirm, setConfirm] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  function commit(value?: string) {
    setEditing(false);
    const to = value?.trim();
    if (to && to !== props.name) props.rename?.(to);
  }
  return (
    <div class="pack-heading">
      <h4>
        <Show when={props.rename} fallback={`${props.name} (${props.count})`}>
          <Show when={editing()} fallback={
            <button class="pack-rename" title="Click to rename" aria-label={`Rename pack ${props.name}`} onClick={() => setEditing(true)}>
              <span>{props.name} ({props.count})</span> <Icon name="edit" />
            </button>
          }>
            <NameInput class="pack-rename-input" label="Pack name" maxLength={64} value={props.name} done={commit} />
          </Show>
        </Show>
      </h4>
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

  async function commit(value?: string) {
    setEditing(false);
    const to = value?.trim().replace(/^:+|:+$/g, "");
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
            onClick={() => setEditing(true)}
          >
            {props.image.stickerOnly ? props.image.shortcode : `:${props.image.shortcode}:`}
          </button>
        }
      >
        <NameInput class="emoji-code-input" label="Name" value={props.image.shortcode} done={commit} />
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
