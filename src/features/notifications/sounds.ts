// Notification sounds to pick from (Settings → Notifications), by kind:
// - "message" (new message): the files in src/assets/sounds/messages;
// - "ring" (ringtone and calling tone): the files in src/assets/sounds/ringtones.
// Files in those folders are picked up at build time. Yours, in the Sounds folder
// in Hyper's app data ("Open the sounds folder"), are read live and offered for both.
//
// A sound's id says where it is: "app:<folder>/<file>" or "mine:<file>".

import { api } from "@/platform";

const shipped = import.meta.glob("/src/assets/sounds/*/*.{mp3,ogg,wav,m4a,flac}", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

export type SoundKind = "message" | "ring";
export type Sound = { id: string; label: string; mine?: boolean };

const FOLDER: Record<SoundKind, string> = { message: "messages", ring: "ringtones" };

/** "notification 1.mp3" → "Notification 1" */
function nice(file: string) {
  const stem = file.replace(/\.[^.]+$/, "");
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

function shippedOf(kind: SoundKind): Sound[] {
  const prefix = `/src/assets/sounds/${FOLDER[kind]}/`;
  return Object.keys(shipped)
    .filter((p) => p.startsWith(prefix))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((p) => ({ id: `app:${p.slice("/src/assets/sounds/".length)}`, label: nice(p.slice(prefix.length)) }));
}

const rings = shippedOf("ring");
const messages = shippedOf("message");
/** A shipped sound by file, or the first of its kind if that file is gone. */
const pick = (list: Sound[], file: string) => list.find((s) => s.id.endsWith(`/${file}`))?.id ?? list[0]?.id ?? "";
/** What each plays until you pick something, and in place of a file that's gone. */
export const DEFAULTS = {
  message: pick(messages, "Pop.mp3"),
  ringIn: pick(rings, "ringtone 3.mp3"),
  ringOut: pick(rings, "ringtone 4.mp3"),
};

/** A saved pick from before: the synthesised sounds (gone now) become the default,
 *  and "app:notification 1.mp3" (before the sounds were split into folders) gains its folder. */
export function upgradeSoundId(id: string, fallback: string): string {
  if (id === "blip" || id === "chime" || id === "tone") return fallback;
  return id.startsWith("app:") && !id.includes("/") ? `app:messages/${id.slice(4)}` : id;
}

/** Everything of a kind to pick from, yours read fresh from the folder. */
export async function listSounds(kind: SoundKind): Promise<Sound[]> {
  const mine = await api.listSounds().catch(() => [] as string[]);
  return [...shippedOf(kind), ...mine.map((f) => ({ id: `mine:${f}`, label: nice(f), mine: true }))];
}

/** A sound file's bytes. */
export async function soundBytes(id: string): Promise<ArrayBuffer> {
  if (id.startsWith("app:")) {
    const url = shipped[`/src/assets/sounds/${id.slice(4)}`];
    if (!url) throw new Error(`No sound ${id}`);
    return (await fetch(url)).arrayBuffer();
  }
  if (id.startsWith("mine:")) return api.readSound(id.slice(5));
  throw new Error(`No sound ${id}`);
}
