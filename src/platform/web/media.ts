import { EventType } from "matrix-js-sdk";
import { decryptAttachment, encryptAttachment, type IEncryptedFile } from "matrix-encrypt-attachment";
import type { ClientApi } from "../contracts";
import { client } from "./session";
const media = new Map<string, Promise<string | null>>();
export function clearMedia() {
  for (const pending of media.values())
    void pending.then((url) => {
      if (url) URL.revokeObjectURL(url);
    });
  media.clear();
  imagesByUri.clear();
}
const mediaKey = (uri: string, file?: IEncryptedFile) => JSON.stringify([uri, file]);
export function download(mxc?: string, file?: IEncryptedFile, mime?: string) {
  if (typeof mxc !== "string" || !/^mxc:\/\/[^/?#]+\/[\w-]+$/.test(mxc)) return null;
  const id = mediaKey(mxc, file);
  const c = client();
  if (!media.has(id))
    media.set(
      id,
      (async () => {
        const url = c.mxcUrlToHttp(mxc, undefined, undefined, undefined, false, false, true);
        if (!url || new URL(url).origin !== new URL(c.getHomeserverUrl()).origin) return null;
        const r = await fetch(url, {
          headers: { Authorization: "Bearer " + c.getAccessToken() },
          credentials: "omit",
          redirect: "error",
        });
        if (!r.ok) return null;
        const raw = await r.arrayBuffer();
        const type = mime || r.headers.get("Content-Type") || "";
        const safe = /^(image\/(png|jpeg|webp|gif|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)$/i.test(type);
        return URL.createObjectURL(
          new Blob([file ? await decryptAttachment(raw, file) : raw], {
            type: safe ? type : "application/octet-stream",
          }),
        );
      })().catch(() => null),
    );
  return media.get(id)!;
}
// A new MXC can reach sync before the homeserver can serve it. Share one
// retry sequence across the sidebar, timeline, reactions and visible member rows.
type CachedImage = {
  url: string | null;
  pending: Promise<string | null>;
  retryAt: number;
  listeners: Set<() => void>;
};
const imagesByUri = new Map<string, CachedImage>();

function imageEntry(uri?: string) {
  if (!uri) return;
  const cached = imagesByUri.get(uri);
  if (cached && Date.now() < cached.retryAt) return cached;
  const first = download(uri);
  if (!first) return;
  const entry: CachedImage = { url: null, pending: first, retryAt: Infinity, listeners: new Set() };
  imagesByUri.set(uri, entry);
  entry.pending = (async () => {
    let request = first;
    for (const delay of [1000, 4000, 0]) {
      const url = await request;
      if (imagesByUri.get(uri) !== entry) return null; // logged out
      if (url) {
        entry.url = url;
        for (const notify of entry.listeners) notify();
        entry.listeners.clear();
        return url;
      }
      // Discard the failed media promise before retrying the same MXC.
      media.delete(mediaKey(uri));
      if (!delay) break;
      await new Promise(resolve => setTimeout(resolve, delay));
      if (imagesByUri.get(uri) !== entry) return null;
      request = download(uri)!;
    }
    entry.listeners.clear();
    entry.retryAt = Date.now() + 30000;
    return null;
  })();
  return entry;
}

export function cachedImage(uri: string | undefined, notify: () => void) {
  const entry = imageEntry(uri);
  if (entry && !entry.url && entry.retryAt === Infinity) entry.listeners.add(notify);
  return entry?.url ?? null;
}

export const loadAvatar = (uri?: string) => imageEntry(uri)?.pending ?? Promise.resolve(null);

export async function upload(blob: Blob, name = "avatar") {
  return (await client().uploadContent(blob, { name, type: blob.type || "application/octet-stream" }))
    .content_uri;
}
function local(url: string) {
  if (!url.startsWith("blob:" + location.origin + "/")) throw Error("Unknown attachment");
  return url;
}
async function saveMedia(url: string, name: string) {
  const link = document.createElement("a");
  link.download = name || "attachment";
  link.href = local(url);
  link.click();
  return name;
}
export const attachments: Pick<ClientApi, "sendAttachment" | "saveMedia" | "copyMediaImage" | "openMedia"> = {
  saveMedia,
  async openMedia(url, name) {
    await saveMedia(url, name);
  },
  async copyMediaImage(url) {
    const bitmap = await createImageBitmap(await (await fetch(local(url))).blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error("Invalid image")))),
    );
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  },
  async sendAttachment(id, file, name, mime, opts) {
    const c = client();
    const encrypted = await c.getCrypto()!.isEncryptionEnabledInRoom(id);
    if (!encrypted && c.getRoom(id)?.hasEncryptionStateEvent()) throw Error("Encryption is not ready");
    const data = encrypted ? await encryptAttachment(await file.arrayBuffer()) : null;
    const url = data ? await upload(new Blob([data.data]), "encrypted") : await upload(file, name);
    const msgtype = ["image", "video", "audio"].find((t) => mime.startsWith(t + "/")) ?? "file";
    await c.sendEvent(id, EventType.RoomMessage, {
      msgtype: "m." + msgtype,
      body: opts?.caption || name,
      filename: name,
      info: { mimetype: mime, size: file.size, w: opts?.size?.width, h: opts?.size?.height },
      ...(data ? { file: { ...data.info, url } } : { url }),
      ...(opts?.replyTo ? { "m.relates_to": { "m.in_reply_to": { event_id: opts.replyTo } } } : {}),
    } as never);
  },
};
