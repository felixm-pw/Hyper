// The emoji grid: your custom emoji first, then the standard ones. Used by a
// message's Add Reaction and by the message box's emoji button. Scrolls with
// the wheel, no scrollbar shown. Right-click an emoji → Favourite puts it in
// one of the 4 quick reaction slots (the top row of a message's menu).

import { createSignal, For, Show } from "solid-js";
import type { Emoji } from "@/types";
import { closeContextMenu, openContextMenu } from "@/components/overlays/ContextMenu";
import { COMMON_EMOJI, customChoice, quickReactions, setFavourite, type ReactionChoice } from "@/features/chat/messages/reactions";

export default function EmojiPicker(props: { emojis: Emoji[]; onPick: (choice: ReactionChoice) => void }) {
  const favouriteMenu = (e: MouseEvent, choice: ReactionChoice) => {
    e.stopPropagation(); // not the message's own menu
    openContextMenu(e, [
      { label: "Favourite", icon: "star", run: () => {}, submenu: () => <FavouriteSlots choice={choice} /> },
    ]);
  };
  return (
    <div class="reaction-picker">
      <Show when={props.emojis.length}>
        <p class="reaction-picker-label">Custom</p>
        <For each={props.emojis}>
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

/** The 4 quick reaction slots: hovering one shows `choice` in it, clicking
 *  puts it there. */
function FavouriteSlots(props: { choice: ReactionChoice }) {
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
              <Show when={shown().url} fallback={<span>{shown().key}</span>} keyed>
                {(url) => <img src={url} alt={shown().shortcode ?? ""} draggable={false} />}
              </Show>
            </button>
          );
        }}
      </For>
    </div>
  );
}
