// The Custom Packs on offer. They live in their own repository, so packs can be
// added without a new version of Hyper. Its README describes the layout.
import { fetchBytes } from "@/features/stickers/sources";

const BASE = "https://raw.githubusercontent.com/felixm-pw/old-emoji-archive/master/";
const MAX_EMOJI = 300;
// Prefixes of image sources that aren't packs.
const RESERVED = ["7tv", "signal", "sticker"];

export type ArchiveEmoji = { file: string; name: string; hash: string };
export type ArchivePack = { id: string; name: string; prefix: string; emoji: ArchiveEmoji[] };

export const logoUrl = (id: string) => `${BASE}${encodeURIComponent(id)}/logo.png`;
export const emojiUrl = (id: string, file: string) => `${BASE}${id}/emoji/${encodeURIComponent(file)}`;

function readEmoji(entry: unknown): ArchiveEmoji[] {
  if (!Array.isArray(entry)) return [];
  const [file, hash] = entry;
  const name = typeof file === "string" && file.match(/^([A-Za-z0-9_+-]{1,40})\.(?:png|gif|webp)$/)?.[1];
  return name && typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) ? [{ file, name, hash }] : [];
}

/** Reads packs.json, leaving out anything malformed instead of losing the rest. */
export function readArchive(json: unknown): ArchivePack[] {
  const { version, packs } = (json ?? {}) as { version?: unknown; packs?: unknown };
  if (version !== 1 || !Array.isArray(packs)) throw Error("Unknown pack list");
  const seen = new Set<string>();
  return packs.flatMap((pack) => {
    const { id, name, prefix, emoji } = pack ?? {};
    if (typeof id !== "string" || !/^[a-z0-9-]{2,32}$/.test(id) || RESERVED.includes(id) || seen.has(id)) return [];
    if (typeof name !== "string" || !name.trim() || name.length > 40) return [];
    if (typeof prefix !== "string" || !/^[a-z0-9_]{0,12}$/.test(prefix) || !Array.isArray(emoji)) return [];
    const list = emoji.slice(0, MAX_EMOJI).flatMap(readEmoji);
    if (!list.length) return [];
    seen.add(id);
    return [{ id, name: name.trim(), prefix, emoji: list }];
  });
}

export async function loadArchive(signal: AbortSignal): Promise<ArchivePack[]> {
  const bytes = await fetchBytes(BASE + "packs.json", signal, 1024 * 1024);
  return readArchive(JSON.parse(new TextDecoder().decode(bytes)));
}
