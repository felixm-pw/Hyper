import type { StickerUpload } from "@/types";
import { MAX_BYTES, MAX_FILES, MAX_IMAGE, type Collection } from "./sources";

export type Preview = StickerUpload & { url: string };

// File extensions and server-supplied content types aren't trustworthy. Keep
// animated originals intact, but only allow recognised, decodable raster images.
export async function inspect(blob: Blob, name: string): Promise<StickerUpload> {
  if (!blob.size || blob.size > MAX_IMAGE) throw Error("Invalid sticker size");
  const bytes = await blob.arrayBuffer();
  const head = String.fromCharCode(...new Uint8Array(bytes.slice(0, 12)));
  const mimetype = head.startsWith("\x89PNG\r\n\x1a\n") ? "image/png"
    : /^GIF8[79]a/.test(head) ? "image/gif"
    : head.startsWith("RIFF") && head.endsWith("WEBP") ? "image/webp"
    : head.startsWith("\xff\xd8\xff") ? "image/jpeg" : null;
  if (!mimetype) throw Error("Unsupported sticker format");
  const file = blob.slice(0, blob.size, mimetype);
  const image = await createImageBitmap(file);
  const { width: w, height: h } = image;
  image.close();
  if (!w || !h || w > 2048 || h > 2048) throw Error("Sticker too large");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const source = "sticker:" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  const shortcode = Array.from(name.replace(/\.(png|apng|gif|webp|jpe?g)$/i, "")
    .replace(/[^\p{L}\p{N}+-]+/gu, "_").replace(/^_+|_+$/g, "")).slice(0, 56).join("") || "sticker";
  return { file, source, shortcode, info: { w, h, mimetype, size: file.size } };
}

export async function prepare(pack: Collection, signal: AbortSignal, progress: (text: string) => void) {
  const { items } = pack;
  if (!items.length) throw Error("No supported stickers found. Try PNG, GIF, WebP or JPEG files.");
  if (items.length > MAX_FILES) throw Error("Choose a smaller folder with up to 200 images.");
  const results: StickerUpload[] = [];
  let index = 0, done = 0, bytes = 0;
  async function worker() {
    while (index < items.length && !signal.aborted && bytes <= MAX_BYTES) {
      const i = index++;
      try {
        const blob = await items[i].load();
        bytes += blob.size;
        if (bytes <= MAX_BYTES) results[i] = await inspect(blob, items[i].name);
      } catch {
        // One missing or unsupported file shouldn't lose the rest of a pack.
      }
      progress(`Checking ${++done} of ${items.length}…`);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  signal.throwIfAborted();
  if (bytes > MAX_BYTES) throw Error("Choose a smaller pack (48 MB maximum).");
  const unique = new Map(results.filter(Boolean).map(item => [item.source, item]));
  if (!unique.size) throw Error("No readable images. Try a local export up to 4 MB and 2048 × 2048 per sticker.");
  return Array.from(unique.values());
}
