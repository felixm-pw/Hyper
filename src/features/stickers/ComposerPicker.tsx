import { stickerGroups, type StickerGroup } from "./groups";
import { createResource, createSignal, For, Show } from "solid-js";
import { emojiPacks } from "@/platform";
import type { Emoji, PackImage } from "@/types";
import type { ReactionChoice } from "@/features/chat/messages/reactions";
import EmojiPicker from "@/features/emoji/EmojiPicker";
import PackThumbnail from "./PackThumbnail";
import PackTabs from "./PackTabs";

// Stickers are messages, so the reaction picker stays emoji-only.
export default function ComposerPicker(props: {
  emojis: Emoji[];
  onPick: (choice: ReactionChoice) => void;
  onSticker: (image: PackImage) => void;
}) {
  const [stickers, setStickers] = createSignal(false);
  const [opened, setOpened] = createSignal(false);
  const [active, setActive] = createSignal<StickerGroup>();
  const [query, setQuery] = createSignal("");
  const [pack, { refetch }] = createResource(opened, async () => {
    const { images } = await emojiPacks.packs();
    return stickerGroups(images);
  });
  const filtered = () => active()?.images.filter(i => i.shortcode.toLowerCase().includes(query().trim().toLowerCase()));
  return (
    <div class="composer-picker">
      <PackTabs stickers={stickers()} change={value => {
        setActive(undefined);
        setQuery("");
        setStickers(value);
        if (value) setOpened(true);
      }} />
      <Show when={stickers()} fallback={<EmojiPicker emojis={props.emojis} onPick={props.onPick} />}>
        <div class="sticker-picker">
          <Show when={!pack.loading} fallback={<p class="muted loading-note"><span class="sync-spinner" />Loading stickers…</p>}>
            <Show when={!pack.error} fallback={<button class="link" onClick={() => refetch()}>Retry loading stickers</button>}>
              <Show when={active()} fallback={
                <div class="pack-covers">
                  <For each={pack()} fallback={<p class="muted">Import your first pack in Settings → Emoji & Stickers.</p>}>
                    {group => (
                      <button aria-label={`Open pack ${group.name}`} title={group.name} onClick={() => setActive(group)}>
                        <PackThumbnail image={group.images[0]} />
                        <strong>{group.name}</strong>
                        <small>{group.images.length} {group.images.length === 1 ? "sticker" : "stickers"}</small>
                      </button>
                    )}
                  </For>
                </div>
              }>
                <div class="pack-header">
                  <button class="link" aria-label="Back to packs" onClick={() => { setActive(undefined); setQuery(""); }}>‹ Packs</button>
                  <strong>{active()?.name}</strong>
                </div>
                <input type="search" placeholder="Find a sticker" aria-label="Find a sticker" value={query()}
                  onInput={e => setQuery(e.currentTarget.value)} />
                <div class="sticker-grid">
                  <For each={filtered()} fallback={<p class="muted">No matching stickers.</p>}>
                    {image => (
                      <button title={image.shortcode} aria-label={`Send sticker ${image.shortcode}`} onClick={() => props.onSticker(image)}>
                        <PackThumbnail image={image} />
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}
