import { escapeEmojiText, messageHtml } from "@/utils/emoji";
import { matrixHtml } from "@/utils/markdown";
import { Parser } from "htmlparser2";
import { MatrixError, Method, MsgType } from "matrix-js-sdk";
import { customPack } from "@/features/emoji/packNames";
import { client } from "./session";
import { cachedImage, download, upload } from "./media";
import type { Packs, SavedSticker, StickerRef, StickerUpload } from "@/types";
type Image = {
  url: string;
  usage?: string[];
  "net.hyperchat.sticker_pack"?: string;
  "net.hyperchat.emoji_pack"?: string;
  "net.hyperchat.source"?: string;
  info?: { w?: number; h?: number; mimetype: string; size: number };
};
type Pack = { pack?: { usage?: string[] }; images?: Record<string, Image> };
declare module "matrix-js-sdk/lib/@types/event" {
  interface AccountDataEvents {
    "im.ponies.user_emotes": Pack;
  }
}
const type = "im.ponies.user_emotes";
async function read(): Promise<Pack> {
  // getAccountDataFromServer can read a stale sync cache after a pack edit.
  const c = client();
  try {
    return await c.http.authedRequest<Pack>(Method.Get,
      `/user/${encodeURIComponent(c.getUserId()!)}/account_data/${type}`);
  } catch (error) {
    if (error instanceof MatrixError && error.errcode === "M_NOT_FOUND") return {};
    throw error;
  }
}
function packImages(pack: Pack): Packs {
  const images = Object.entries(pack.images ?? {}).flatMap(([shortcode, image]) => {
    if (typeof image?.url !== "string" || !image.url.startsWith("mxc://")) return [];
    const usage = image.usage ?? pack.pack?.usage;
    const sticker = Array.isArray(usage) && usage.includes("sticker");
    const stickerOnly = sticker && !usage.includes("emoticon");
    return [{
      shortcode, mxc: image.url, url: "", stickerOnly, sticker,
      stickerPack: image["net.hyperchat.sticker_pack"], info: image.info, source: image["net.hyperchat.source"],
      emojiPack: image["net.hyperchat.emoji_pack"],
    }];
  });
  return { images };
}

// A Matrix account-data update replaces the entire pack. Serialize edits
// here as on desktop so concurrent edits can't discard each other's images.
let pending = Promise.resolve();
function update(change: (images: Map<string, Image>, usage?: string[]) => void) {
  const owner = client();
  const result = pending.then(async () => {
    if (client() !== owner) throw Error("Session changed.");
    const pack = await read();
    const images = new Map(Object.entries(pack.images ?? {}));
    change(images, pack.pack?.usage);
    const next = { ...pack, images: Object.fromEntries(images) };
    await owner.setAccountDataRaw(type, next);
    return packImages(next);
  });
  pending = result.then(() => {}, () => {});
  return result;
}

function edit(from: string | null, to: string | null, add?: Image) {
  return update(images => {
    if (to !== null && (!/^[\p{L}\p{N}_+-]+$/u.test(to) || images.has(to)))
      throw Error("Choose a unique name using letters, digits, +, - or _");
    const value = add ?? images.get(from!);
    if (!value) throw Error("Image unavailable");
    if (from !== null) images.delete(from);
    if (to !== null) images.set(to, value);
  });
}
/** The stickers these refer to, or an error if one changed since it was read. */
function findStickers(images: Map<string, Image>, inherited: string[] | undefined, entries: StickerRef[]) {
  return entries.map(entry => {
    const image = images.get(entry.shortcode);
    const usage = image?.usage ?? inherited;
    if (!image || image.url !== entry.mxc || image["net.hyperchat.source"] !== entry.source ||
        image["net.hyperchat.sticker_pack"] !== entry.pack || !usage?.includes("sticker")) {
      throw Error("Stickers changed on another device. Reopen settings and try again.");
    }
    return { shortcode: entry.shortcode, image, usage };
  });
}
export const personal = {
  uploadSticker: ({ file, shortcode }: StickerUpload) => upload(file, shortcode),
  removeCustomPack(id: string) {
    return update(images => {
      for (const [name, image] of images) {
        if (customPack({ source: image["net.hyperchat.source"], emojiPack: image["net.hyperchat.emoji_pack"] })?.id === id) images.delete(name);
      }
    });
  },
  saveStickers(stickers: SavedSticker[]) {
    return update(images => {
      const sources = new Set([...images.values()].map(image => image["net.hyperchat.source"]));
      for (const { shortcode, source, info, mxc, stickerPack, emojiPack } of stickers) {
        if (sources.has(source)) continue;
        if (source.startsWith("signal:")) {
          const digest = source.split(":").slice(2).join(":");
          const old = [...images.values()].find(image =>
            image["net.hyperchat.source"] === digest && !image["net.hyperchat.sticker_pack"]);
          if (old) {
            old["net.hyperchat.sticker_pack"] = stickerPack;
            old["net.hyperchat.source"] = source;
            sources.add(source);
            continue;
          }
        }
        let name = shortcode;
        for (let i = 2; images.has(name); i++) name = shortcode + "_" + i;
        images.set(name, { url: mxc, info, usage: [stickerPack ? "sticker" : "emoticon"], "net.hyperchat.sticker_pack": stickerPack, "net.hyperchat.emoji_pack": emojiPack, "net.hyperchat.source": source });
        sources.add(source);
      }
    });
  },
  async packs() {
    return packImages(await read());
  },
  async add(file: Blob, name: string, w?: number, h?: number) {
    return edit(null, name, {
      url: await upload(file, name),
      info: { w, h, mimetype: file.type, size: file.size },
    });
  },
  async rename(from: string, to: string) {
    return edit(from, to);
  },
  removeStickers(entries: StickerRef[]) {
    return update((images, inherited) => {
      for (const { shortcode, image, usage } of findStickers(images, inherited, entries)) {
        if (usage.includes("emoticon")) images.set(shortcode, { ...image, usage: ["emoticon"] });
        else images.delete(shortcode);
      }
    });
  },
  renameStickerPack(entries: StickerRef[], to: string) {
    return update((images, inherited) => {
      const name = to.trim();
      if (!name || name.length > 64) throw Error("Choose a pack name of up to 64 characters.");
      for (const { shortcode, image } of findStickers(images, inherited, entries)) {
        images.set(shortcode, { ...image, "net.hyperchat.sticker_pack": name });
      }
    });
  },
  async remove(from: string) {
    return edit(from, null);
  },
};
export async function listEmojis() {
  const owner = client();
  const images = packImages(await read()).images.filter(i => !i.stickerOnly);
  const emojis = (await Promise.all(images.map(async image => {
    const url = await download(image.mxc);
    const pack = customPack(image);
    return url ? { ...image, url, pack: pack?.name ?? "Personal", packId: pack?.id } : null;
  }))).filter(i => i !== null);
  packs.set(owner, new Map(emojis.map((e) => [e.shortcode, e.mxc])));
  return emojis;
}

// A plain fallback keeps messages readable in clients without image support.
const format = "org.matrix.custom.html";
const packs = new WeakMap<ReturnType<typeof client>, Map<string, string>>();
export function textContent(body: string, copies = 1) {
  const codes = packs.get(client());
  const html = matrixHtml(body, (code) => codes?.get(code), copies);
  const plain = { msgtype: MsgType.Text as const, body };
  return html ? ({ ...plain, format, formatted_body: html } as const) : plain;
}
/** An edit: the new text, and a "* new text" copy for apps that don't know edits. */
export function editContent(body: string) {
  const fresh = textContent(body, 2);
  return {
    ...fresh,
    body: "* " + body,
    ...("formatted_body" in fresh ? { formatted_body: "* " + fresh.formatted_body } : {}),
    "m.new_content": fresh,
  };
}

// Only read MXC references from the sender's HTML. Never give that markup
// to the browser. Rebuild the message from escaped plain text and local URLs.
const parsed = new WeakMap<object, Map<string, string>>();
function emojiSources(content: object, html: string) {
  const cached = parsed.get(content);
  if (cached) return cached;
  const codes = new Map<string, string>();
  let quoting = 0;
  new Parser({
    onopentag(name, attrs) {
      if (name === "mx-reply") quoting++;
      if (quoting || name !== "img" || !Object.hasOwn(attrs, "data-mx-emoticon")) return;
      if (!attrs.src?.startsWith("mxc://")) return;
      // Clients vary between :name: and name, and may leave alt empty.
      for (const label of [attrs.alt, attrs.title]) {
        const code = /^:?([\w.+-]+):?$/.exec(label ?? "")?.[1];
        if (code) codes.set(code, attrs.src);
      }
    },
    onclosetag(name) {
      if (name === "mx-reply") quoting--;
    },
  }).end(html);
  parsed.set(content, codes);
  return codes;
}

export function emojiHtml(body: string, content: Record<string, unknown>, notify: () => void) {
  if (!body.includes(":")) return;
  const html = content?.formatted_body;
  const sources = typeof html === "string" && content.format === format ? emojiSources(content, html) : null;
  if (!sources?.size) return;
  // Keep the sender's choice authoritative even while its image is loading.
  return messageHtml(body, code => cachedImage(sources.get(code), notify))
    ?? escapeEmojiText(body).replaceAll("\n", "<br>");
}
