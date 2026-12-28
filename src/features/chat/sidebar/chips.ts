// EXPERIMENT: chats as long rounded chips, with round avatars and an online
// dot. To undo: set CHIPS to false and the list is exactly as it was. To remove
// it for good: delete this file, chips.css and its import (global.css),
// platform/web/presence.ts and its uses, and what mentions them in RoomList.tsx.
import { createSignal } from "solid-js";
import { presence } from "@/platform";
import type { OnlineState } from "@/platform/contracts";

export const CHIPS = true;

const [states, setStates] = createSignal<Record<string, OnlineState>>({});
export const setOnline = (userId: string, state: OnlineState) => setStates((all) => (all[userId] === state ? all : { ...all, [userId]: state }));
/** Undefined when it isn't known (the server doesn't share it): no dot. */
export const online = (userId: string | null | undefined) => (userId ? states()[userId] : undefined);

if (CHIPS) presence?.follow(setOnline);

// Changes arrive on their own; how things are to begin with has to be asked,
// one person at a time, and only for the chats at the top of the list.
const MOST = 40;
const asked = new Set<string>();
let queue = Promise.resolve();
export function askOnline(userId: string | null | undefined) {
  if (!CHIPS || !presence || !userId || asked.has(userId) || asked.size >= MOST) return;
  asked.add(userId);
  queue = queue.then(async () => {
    const state = await presence!.get(userId).catch(() => null);
    if (state && !states()[userId]) setOnline(userId, state);
  });
}
