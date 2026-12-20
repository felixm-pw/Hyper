import { EventType } from "matrix-js-sdk";
import { decryptAttachment, encryptAttachment, type IEncryptedFile } from "matrix-encrypt-attachment";
import type { ClientApi } from "../contracts";
import { client, isActive } from "./session";

// One request per MXC and encryption descriptor, shared by every consumer.
// Failed downloads cool down instead of poisoning the cache until logout.
type MediaEntry = {
  url: string | null;
  pending: Promise<string | null>;
  retryAt: number;
  listeners: Set<() => void>;
};
const media = new Map<string, MediaEntry>();
let lifetime = new AbortController();

export function clearMedia() {
  lifetime.abort();
  lifetime = new AbortController();
  for (const entry of media.values()) {
    if (entry.url) URL.revokeObjectURL(entry.url);
  }
  media.clear();
}

export function retryFailedMedia() {
  for (const [id, entry] of media) if (entry.retryAt !== Infinity) media.delete(id);
}

async function retrieve(uri: string, signal: AbortSignal, file?: IEncryptedFile, mime?: string) {
  const c = client();
  const url = c.mxcUrlToHttp(uri, undefined, undefined, undefined, false, false, true);
  if (!url || new URL(url).origin !== new URL(c.getHomeserverUrl()).origin) return null;
  // A new MXC can reach sync before the homeserver can serve it. Retry
  // transport failures too, but never re-download on a decryption error.
  for (const delay of [0, 1000, 4000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (signal.aborted || !isActive(c)) return null;
    let raw: ArrayBuffer;
    let type: string;
    try {
      const response = await fetch(url, {
        headers: { Authorization: "Bearer " + c.getAccessToken() },
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        if ([404, 408].includes(response.status) || response.status >= 500) continue;
        return null;
      }
      raw = await response.arrayBuffer();
      type = mime || response.headers.get("Content-Type") || "";
    } catch {
      if (signal.aborted) return null;
      continue;
    }
    const bytes = file ? await decryptAttachment(raw, file) : raw;
    if (signal.aborted || !isActive(c)) return null;
    const safe = /^(image\/(png|jpeg|webp|gif|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)$/i.test(type);
    return URL.createObjectURL(new Blob([bytes], { type: safe ? type : "application/octet-stream" }));
  }
  return null;
}

function mediaEntry(uri?: string, file?: IEncryptedFile, mime?: string) {
  if (typeof uri !== "string" || !/^mxc:\/\/[^/?#]+\/[\w-]+$/.test(uri)) return;
  const id = JSON.stringify([uri, file]);
  const cached = media.get(id);
  if (cached && Date.now() < cached.retryAt) return cached;
  const pending = retrieve(uri, lifetime.signal, file, mime).catch(() => null);
  const entry: MediaEntry = { url: null, pending, retryAt: Infinity, listeners: new Set() };
  media.set(id, entry);
  entry.pending = pending.then(url => {
    if (media.get(id) !== entry) {
      if (url) URL.revokeObjectURL(url);
      return null;
    }
    entry.url = url;
    if (!url) entry.retryAt = Date.now() + 30000;
    else for (const notify of entry.listeners) notify();
    entry.listeners.clear();
    return url;
  });
  return entry;
}

export function cachedImage(uri: string | undefined, notify: () => void) {
  const entry = mediaEntry(uri);
  if (entry && !entry.url && entry.retryAt === Infinity) entry.listeners.add(notify);
  return entry?.url ?? null;
}

export function download(uri?: string, file?: IEncryptedFile, mime?: string) {
  return mediaEntry(uri, file, mime)?.pending ?? null;
}

export const loadImage = (uri?: string) => download(uri) ?? Promise.resolve(null);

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
      info: { mimetype: mime, size: file.size, w: opts?.size?.width, h: opts?.size?.height, duration: opts?.voice?.duration },
      ...(opts?.voice ? {
        "org.matrix.msc3245.voice": {},
        "org.matrix.msc1767.audio": {
          duration: opts.voice.duration,
          waveform: opts.voice.waveform.map(level => Math.round(level * 1024)),
        },
      } : {}),
      ...(data ? { file: { ...data.info, url } } : { url }),
      ...(opts?.replyTo ? { "m.relates_to": { "m.in_reply_to": { event_id: opts.replyTo } } } : {}),
    } as never);
  },
};
