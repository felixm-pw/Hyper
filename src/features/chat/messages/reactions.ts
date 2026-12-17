// Reactions you use: the quick row at the top of a message's right-click
// menu shows your favourites (4 slots you set by right-clicking an emoji in a
// picker → Favourite), or until you've set any, your most recent ones (like
// Discord's frequently used). The picker behind "Add Reaction" offers your
// custom emoji plus common ones.

import { createSignal } from "solid-js";
import type { Emoji } from "@/types";
import { saveSetting, synced } from "@/features/settings/settingsSync";

/** One thing to react with: an emoji, or a custom emoji (mxc key + picture). */
export type ReactionChoice = { key: string; url?: string | null; shortcode?: string };

// Blob URLs expire on navigation and desktop media URLs are device-specific.
function stored(choices: ReactionChoice[]) {
  return JSON.stringify(choices.map(({ key, shortcode }) => ({ key, shortcode })));
}

const KEY = "hyper.recentReactions";
const KEEP = 16;
/** How many the menu's quick row shows. */
export const QUICK = 4;

const DEFAULTS: ReactionChoice[] = [{ key: "👍" }, { key: "❤️" }, { key: "😂" }, { key: "😮" }];

function read(): ReactionChoice[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const [recent, setRecent] = createSignal<ReactionChoice[]>(read());

const FAV_KEY = "hyper.favouriteReactions";
function readFavourites(): ReactionChoice[] | null {
  try {
    const list = JSON.parse(localStorage.getItem(FAV_KEY) ?? "null");
    return Array.isArray(list) && list.length === QUICK ? list : null;
  } catch {
    return null;
  }
}
const [favourites, setFavourites] = createSignal<ReactionChoice[] | null>(readFavourites());

/** Put `choice` in quick slot `slot` (0-3). Already in another slot: the two swap. */
export function setFavourite(slot: number, choice: ReactionChoice) {
  const next = [...quickReactions()];
  const was = next.findIndex((r) => r.key === choice.key);
  if (was >= 0) next[was] = next[slot];
  next[slot] = choice;
  saveSetting(FAV_KEY, stored(next));
  setFavourites(next);
}

/** The menu's quick row: your favourites, else your most recent reactions
 *  topped up with the defaults. */
export function quickReactions(): ReactionChoice[] {
  const fav = favourites();
  if (fav) return fav;
  const out = [...recent()];
  for (const d of DEFAULTS) if (!out.some((r) => r.key === d.key)) out.push(d);
  return out.slice(0, QUICK);
}

/** You reacted with this: it moves to the front of your recents. */
export function usedReaction(choice: ReactionChoice) {
  const next = [choice, ...recent().filter((r) => r.key !== choice.key)].slice(0, KEEP);
  saveSetting(KEY, stored(next));
  setRecent(next);
}
synced(KEY, () => setRecent(read()));
synced(FAV_KEY, () => setFavourites(readFavourites()));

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
