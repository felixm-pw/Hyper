// The quick row at the top of a message's right-click menu: 4 slots you set by
// right-clicking an emoji in a picker → Favourite. Reacting never changes them.
// The picker behind "Add Reaction" offers your custom emoji plus common ones.

import { createSignal } from "solid-js";
import type { Emoji } from "@/types";
import { saveSetting, synced } from "@/features/settings/settingsSync";

/** One thing to react with: an emoji, or a custom emoji (mxc key + picture). */
export type ReactionChoice = { key: string; url?: string | null; shortcode?: string };

// Blob URLs expire on navigation and desktop media URLs are device-specific.
function stored(choices: ReactionChoice[]) {
  return JSON.stringify(choices.map(({ key, shortcode }) => ({ key, shortcode })));
}

/** How many the menu's quick row shows. */
export const QUICK = 4;

const DEFAULTS: ReactionChoice[] = [{ key: "👍" }, { key: "❤️" }, { key: "😂" }, { key: "😮" }];

const KEY = "hyper.favouriteReactions";

// The row used to follow what you last reacted with until you'd set a
// favourite. Whatever it showed then is what it keeps showing.
const OLD_KEY = "hyper.recentReactions";
function keepOldRow() {
  try {
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? "[]");
    if (!localStorage.getItem(KEY) && Array.isArray(old) && old.length) {
      const row: ReactionChoice[] = [...old, ...DEFAULTS.filter((d) => !old.some((r) => r.key === d.key))];
      localStorage.setItem(KEY, stored(row.slice(0, QUICK)));
    }
  } catch { /* unreadable: the defaults */ }
  localStorage.removeItem(OLD_KEY);
}
keepOldRow();

function read(): ReactionChoice[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return Array.isArray(list) && list.length === QUICK ? list : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

/** The menu's quick row. Only setFavourite (here or on another device) changes it. */
const [quickReactions, setQuickReactions] = createSignal<ReactionChoice[]>(read());
export { quickReactions };
synced(KEY, () => setQuickReactions(read()));

/** Put `choice` in quick slot `slot` (0-3). Already in another slot: the two swap. */
export function setFavourite(slot: number, choice: ReactionChoice) {
  const next = [...quickReactions()];
  const was = next.findIndex((r) => r.key === choice.key);
  if (was >= 0) next[was] = next[slot];
  next[slot] = choice;
  saveSetting(KEY, stored(next));
  setQuickReactions(next);
}

export const customChoice = (e: Emoji): ReactionChoice => ({ key: e.mxc, url: e.url, shortcode: e.shortcode });

/** Common emoji for the picker (custom packs come after these). */
export const COMMON_EMOJI = [
  "👍", "👎", "❤️", "😂", "🤣", "😮", "😢", "😡",
  "🔥", "🎉", "👀", "💀", "🙏", "👏", "💯", "✅",
  "😀", "😁", "😅", "😊", "😍", "🥰", "😘", "😎",
  "🤔", "🤨", "😐", "🙄", "😬", "😴", "🤯", "🥳",
  "😭", "😤", "🥺", "😳", "🤡", "🤝", "🫡", "🫠",
  "💪", "👌", "✌️", "🤞", "👋", "🙌", "💔", "⭐",
];
