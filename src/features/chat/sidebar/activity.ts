// The order of the DM list: the chat with the newest message first. A chat
// only moves when a message arrives that you aren't already reading, so the
// one you're in stays where it is, then and after you leave it.
//
// A chat's newest message can also seem to go back in time (it was deleted, or
// its history is being reloaded); that never moves it. Kept in localStorage, so
// a restart doesn't reshuffle the list.

import type { Room } from "@/types";

const KEY = "hyper.chatActivity";

/** `seen`: the newest message known of. `at`: the newest one that counted, which sorts the list. */
type Activity = Record<string, { seen: number; at: number }>;

function read(): Activity {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** `rooms` in the order to list them. `reading`: you're looking at that chat right now. */
export function byActivity(rooms: Room[], reading: (id: string) => boolean): Room[] {
  const known = read();
  let changed = false;
  for (const { id, activity = 0 } of rooms) {
    const was = known[id];
    if (activity <= (was?.seen ?? 0)) continue;
    known[id] = { seen: activity, at: was && reading(id) ? was.at : activity };
    changed = true;
  }
  if (changed) localStorage.setItem(KEY, JSON.stringify(known));
  const at = (r: Room) => known[r.id]?.at ?? 0;
  return [...rooms].sort((a, b) => at(b) - at(a));
}
