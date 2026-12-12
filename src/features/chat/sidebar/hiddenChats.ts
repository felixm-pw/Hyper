// "Hide until new message" (right-click a chat in the DM list), like
// Discord's Close DM: the chat leaves your list, nothing else happens (you
// stay in it), and it comes back as soon as someone sends a new message, or
// when you open it again (New chat, a call).
//
// Each hidden chat remembers its unread count when hidden; a higher count
// later means something new arrived. Kept in localStorage.

import { createSignal } from "solid-js";
import type { Room } from "@/types";
import type { MenuItem } from "@/components/overlays/ContextMenu";
import { saveSetting, synced } from "@/features/settings/settingsSync";

const KEY = "hyper.hiddenChats";

function read(raw = localStorage.getItem(KEY)): Record<string, number> {
  try {
    return JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
}

const [hidden, setHiddenState] = createSignal<Record<string, number>>(read());
function save(next: Record<string, number>) {
  saveSetting(KEY, JSON.stringify(next));
  setHiddenState(next);
}
// Hidden on your other devices too.
synced(KEY, (raw) => setHiddenState(read(raw)));

export function hideChat(room: Room) {
  save({ ...hidden(), [room.id]: room.unread ?? 0 });
}

export function unhideChat(id: string) {
  if (!(id in hidden())) return;
  const { [id]: _, ...rest } = hidden();
  save(rest);
}

/** Bring every hidden chat back into the list. */
export function unhideAll() {
  save({});
}

/** How many of these chats are hidden. */
export function hiddenCount(rooms: Room[]): number {
  const h = hidden();
  return rooms.filter((r) => r.id in h).length;
}

/** For the DMs icon's right-click menu: how many of these chats are hidden, and the way back. */
export function unhideMenuItem(rooms: Room[]): MenuItem {
  const h = hidden();
  const n = rooms.filter((r) => r.id in h).length;
  return n
    ? { label: "Unhide hidden chats", icon: "eye", hint: n === 1 ? "1 hidden chat" : `${n} hidden chats`, run: unhideAll }
    : { label: "No hidden chats", icon: "eye", hint: "Right-click a chat to hide it", run: () => {} };
}

/** The chats to list: hidden ones left out, and any that got a new message
 *  since they were hidden brought back. */
export function visibleChats(rooms: Room[]): Room[] {
  const h = hidden();
  const back = rooms.filter((r) => r.id in h && (r.unread ?? 0) > h[r.id]);
  if (back.length) queueMicrotask(() => back.forEach((r) => unhideChat(r.id)));
  return rooms.filter((r) => !(r.id in h) || (r.unread ?? 0) > h[r.id]);
}
