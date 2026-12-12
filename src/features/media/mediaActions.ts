// Right-click actions for pictures, videos and files in chats (on a message,
// in the full-size viewer, in the media panel): Download, and for pictures
// Copy image.

import { api } from "@/platform";
import { errorText } from "@/utils/errorText";
import type { MenuItem } from "@/components/overlays/ContextMenu";

// Where errors go when the caller has none of its own (the full-size viewer,
// the media panel): Chat.tsx points this at its error bar.
let fallbackError: ((m: string) => void) | null = null;
export function setMediaErrorHandler(fn: (m: string) => void) {
  fallbackError = fn;
  return () => {
    if (fallbackError === fn) fallbackError = null;
  };
}
const report = (onError: ((m: string) => void) | undefined, m: string) => (onError ?? fallbackError)?.(m);

/** Saves it where you pick in a Save As dialog. */
export async function downloadMedia(url: string, name: string, onError?: (m: string) => void) {
  try {
    if (import.meta.env.MODE !== "web" && (url.startsWith("blob:") || url.startsWith("data:") || url.startsWith("/"))) {
      // the playground's pictures: let the browser download them
      const a = document.createElement("a");
      a.href = url;
      a.download = name || "download";
      a.click();
      return;
    }
    await api.saveMedia(url, name || "download");
  } catch (e) {
    report(onError, `Couldn't download it: ${errorText(e)}`);
    console.error("download media", e);
  }
}

/** Opens a file in the computer's own app for it (a PDF in its viewer, usually
 *  your browser), never inside Hyper's window (there's no way back from that). */
export async function openMedia(url: string, name: string, onError?: (m: string) => void) {
  try {
    if (import.meta.env.MODE !== "web" && (url.startsWith("blob:") || url.startsWith("data:") || url.startsWith("/"))) {
      window.open(url, "_blank", "noopener"); // the playground: a new tab
      return;
    }
    await api.openMedia(url, name || "file");
  } catch (e) {
    report(onError, `Couldn't open it: ${errorText(e)}`);
    console.error("open media", e);
  }
}

/** Puts the picture on the clipboard (as PNG: the one picture type it takes). */
export async function copyImage(url: string, onError?: (m: string) => void) {
  try {
    // A chat's picture: Rust fetches (and decrypts) it and copies it.
    if (!url.startsWith("blob:") && !url.startsWith("data:") && !url.startsWith("/")) {
      await api.copyMediaImage(url);
      return;
    }
    // The playground's pictures: the browser's clipboard.
    // ClipboardItem accepts a promise, which keeps the click's permission to write
    const png = (async () => {
      const blob = await (await fetch(url)).blob();
      if (blob.type === "image/png") return blob;
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      bitmap.close();
      return await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("no image"))), "image/png"));
    })();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  } catch (e) {
    report(onError, `Couldn't copy the picture: ${errorText(e)}`);
    console.error("copy image", e);
  }
}

/** "Copy image" (pictures) and "Download …" for a piece of media. */
export function mediaMenuItems(
  url: string | null | undefined,
  name: string,
  kind: string,
  onError?: (m: string) => void,
): MenuItem[] {
  if (!url) return [];
  const items: MenuItem[] = [];
  const picture = kind === "image" || kind === "sticker";
  if (picture) items.push({ label: "Copy image", icon: "copy", run: () => void copyImage(url, onError) });
  const what = picture ? "image" : kind === "video" ? "video" : kind === "audio" ? "audio" : "file";
  if (kind === "file") items.push({ label: "Open file", icon: "external", hint: "In its own app", run: () => void openMedia(url, name, onError) });
  items.push({ label: `Download ${what}`, icon: "download", run: () => void downloadMedia(url, name, onError) });
  return items;
}

/** "Open link" and "Copy link" for a link (embed cards, the media panel's links). */
export function linkMenuItems(url: string, open: () => void): MenuItem[] {
  return [
    { label: "Open link", icon: "external", run: open },
    { label: "Copy link", icon: "link", run: () => void navigator.clipboard.writeText(url) },
  ];
}
