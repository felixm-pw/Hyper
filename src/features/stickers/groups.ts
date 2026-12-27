import type { PackImage } from "@/types";

export type StickerGroup = { key: string; name: string; images: PackImage[] };

// Signal pack IDs are public. The share key is never stored.
export function signalId(source?: string) {
  return source?.match(/^signal:([a-f0-9]{32}):sticker:/)?.[1];
}

export function stickerGroups(images: PackImage[]): StickerGroup[] {
  const groups = new Map<string, StickerGroup>();
  for (const image of images) {
    if (!image.sticker && !image.stickerOnly) continue;
    const id = signalId(image.source);
    // The first importer generated Title_1, Title_2, … without pack metadata.
    // Recover the visible title only for Hyper imports. Never rewrite guesses.
    const legacy = image.source?.startsWith("sticker:")
      ? image.shortcode.match(/^(.+?)_[1-9]\d*$/)?.[1].replaceAll("_", " ")
      : undefined;
    const name = (typeof image.stickerPack === "string" && image.stickerPack.trim()) || legacy || "My stickers";
    const key = id ? "signal:" + id : "name:" + name;
    const group = groups.get(key);
    if (group) group.images.push(image);
    else groups.set(key, { key, name, images: [image] });
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}
