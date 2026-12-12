// Per-person volume in calls (Discord's "User Volume"): right-click someone in
// a call. 0–200%, on top of the call volume (Settings → Voice & video). Kept
// per user ID and synced to your other devices (settingsSync.ts).

import { createSignal } from "solid-js";
import { saveSetting, synced } from "@/features/settings/settingsSync";

const KEY = "hyper.audio.userVolumes";
/** The most a person can be turned up: twice as loud. */
export const MAX_USER_VOLUME = 2;

function read(raw = localStorage.getItem(KEY)): Record<string, number> {
  try {
    const all = JSON.parse(raw ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(all).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] >= 0 && e[1] <= MAX_USER_VOLUME),
    );
  } catch {
    return {};
  }
}

const [volumes, setVolumes] = createSignal<Record<string, number>>(read());
synced(KEY, (raw) => setVolumes(read(raw)));

/** How loud `userId` plays, 0–2 (1 = as they are). */
export const userVolume = (userId: string) => volumes()[userId] ?? 1;

export function setUserVolume(userId: string, volume: number) {
  const v = Math.round(Math.min(MAX_USER_VOLUME, Math.max(0, volume)) * 100) / 100;
  const next = { ...volumes() };
  if (v === 1) delete next[userId]; // back to normal: nothing to remember
  else next[userId] = v;
  saveSetting(KEY, JSON.stringify(next));
  setVolumes(next);
}
