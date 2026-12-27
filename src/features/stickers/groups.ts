import type { PackImage } from "@/types";

export type StickerGroup = { name: string; images: PackImage[] };

// A name is the category key. Reusing it adds to an existing pack.
export function stickerGroups(images: PackImage[]): StickerGroup[] {
  const groups = new Map<string, PackImage[]>();
  for (const image of images) {
    if (!image.sticker && !image.stickerOnly) continue;
    const name = (typeof image.stickerPack === "string" && image.stickerPack.trim()) || "My stickers";
    const entries = groups.get(name);
    if (entries) entries.push(image);
    else groups.set(name, [image]);
  }
  return Array.from(groups, ([name, images]) => ({ name, images }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
