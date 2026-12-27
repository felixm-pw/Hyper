// The emoji grid: your custom emoji first, then the standard ones. Used by a
// message's Add Reaction and by the message box's emoji button. Scrolls with
// the wheel, no scrollbar shown. Right-click an emoji → Favourite puts it in
// one of the 4 quick reaction slots (the top row of a message's menu).

import { api } from "@/platform";
import { createMemo, createResource, createSignal, For, Show } from "solid-js";
import type { Emoji } from "@/types";
import { closeContextMenu, openContextMenu } from "@/components/overlays/ContextMenu";
import { COMMON_EMOJI, customChoice, quickReactions, setFavourite, type ReactionChoice } from "@/features/chat/messages/reactions";

export default function EmojiPicker(props: { emojis: Emoji[]; onPick: (choice: ReactionChoice) => void }) {
  // Each Custom Pack gets its own section, after everything else you have.
  const sections = createMemo(() => {
    const custom: Emoji[] = [];
    const packs = new Map<string, { name: string; images: Emoji[] }>();
    for (const emoji of props.emojis) {
      if (!emoji.packId) custom.push(emoji);
      else if (packs.has(emoji.packId)) packs.get(emoji.packId)!.images.push(emoji);
      else packs.set(emoji.packId, { name: emoji.pack, images: [emoji] });
    }
    return [{ name: "Custom", images: custom }, ...[...packs.values()].sort((a, b) => a.name.localeCompare(b.name))]
      .filter(section => section.images.length);
  });
  const favouriteMenu = (e: MouseEvent, choice: ReactionChoice) => {
    e.stopPropagation(); // not the message's own menu
    openContextMenu(e, [
      { label: "Favourite", icon: "star", run: () => {}, submenu: () => <FavouriteSlots emojis={props.emojis} choice={choice} /> },
    ]);
  };
  return (
    <div class="reaction-picker">
      <Show when={props.emojis.length}>
        <For each={sections()}>{section => <>
          <p class="reaction-picker-label">{section.name}</p>
          <For each={section.images}>
            {(e) => (
              <button
                class="reaction-pick"
                title={`:${e.shortcode}: (${e.pack})`}
                onClick={() => props.onPick(customChoice(e))}
                onContextMenu={(ev) => favouriteMenu(ev, customChoice(e))}
              >
                <img src={e.url} alt={e.shortcode} loading="lazy" draggable={false} />
              </button>
            )}
          </For>
        </>}</For>
        <p class="reaction-picker-label">Standard</p>
      </Show>
      <For each={COMMON_EMOJI}>
        {(e) => (
          <button
            class="reaction-pick"
            title={e}
            onClick={() => props.onPick({ key: e })}
            onContextMenu={(ev) => favouriteMenu(ev, { key: e })}
          >
            <span>{e}</span>
          </button>
        )}
      </For>
    </div>
  );
}

// Always resolve the stable MXC key, including legacy favourites that stored
// a previous session's blob URL. Reactions can come from someone else's pack.
export function ReactionIcon(props: { choice: ReactionChoice; emojis: Emoji[] }) {
  const key = () => props.choice.key;
  const local = () => props.emojis.find(e => e.mxc === key())?.url;
  const [remote] = createResource(
    () => key().startsWith("mxc://") && !local() && key(),
    async mxc => api.resolveEmoji(mxc).catch(() => null),
  );
  return (
    <Show when={key().startsWith("mxc://")} fallback={<span>{key()}</span>}>
      <Show when={local() || (!remote.loading && remote())} keyed fallback={<span>?</span>}>
        {url => <img src={url} alt={props.choice.shortcode ?? ""} draggable={false} />}
      </Show>
    </Show>
  );
}

/** The 4 quick reaction slots: hovering one shows `choice` in it, clicking
 *  puts it there. */
function FavouriteSlots(props: { emojis: Emoji[]; choice: ReactionChoice }) {
  const [over, setOver] = createSignal<number | null>(null);
  return (
    <div class="quick-reactions favourite-slots" onPointerLeave={() => setOver(null)}>
      <For each={quickReactions()}>
        {(r, i) => {
          const shown = () => (over() === i() ? props.choice : r);
          return (
            <button
              class="quick-reaction"
              classList={{ previewing: over() === i() }}
              title={`Put it in slot ${i() + 1}`}
              onPointerEnter={() => setOver(i())}
              onClick={() => {
                setFavourite(i(), props.choice);
                closeContextMenu();
              }}
            >
              <ReactionIcon choice={shown()} emojis={props.emojis} />
            </button>
          );
        }}
      </For>
    </div>
  );
}
