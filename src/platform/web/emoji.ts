import { escapeEmojiText, messageHtml, substituteEmoji } from "@/utils/emoji";
import { Parser } from "htmlparser2";
import { MsgType } from "matrix-js-sdk";
import { client } from "./session";
import { cachedImage, download, upload } from "./media";
import type { Packs } from "@/types";
type Image = {
  url: string;
  usage?: string[];
  info?: { w?: number; h?: number; mimetype: string; size: number };
};
type Pack = { images?: Record<string, Image> };
declare module "matrix-js-sdk/lib/@types/event" {
  interface AccountDataEvents {
    "im.ponies.user_emotes": Pack;
  }
}
const type = "im.ponies.user_emotes";
async function read(): Promise<Pack> {
  return (await client().getAccountDataFromServer(type)) ?? {};
}
async function render(pack: Pack): Promise<Packs> {
  const images = await Promise.all(
    Object.entries(pack.images ?? {}).map(async ([shortcode, image]) => {
      const mxc = image.url,
        url = await download(mxc);
      return url
        ? {
            shortcode,
            mxc,
            url,
            stickerOnly: (image.usage?.includes("sticker") && !image.usage.includes("emoticon")) || false,
          }
        : null;
    }),
  );
  return { images: images.filter((i) => i !== null) };
}
async function edit(from: string | null, to: string | null, add?: Image) {
  const pack = await read();
  const images = new Map(Object.entries(pack.images ?? {}));
  if (to !== null && (!/^[\w+-]+$/.test(to) || images.has(to)))
    throw Error("Choose a unique shortcode using letters, digits, +, - or _");
  const value = add ?? images.get(from!);
  if (!value) throw Error("Emoji unavailable");
  if (from !== null) images.delete(from);
  if (to !== null) images.set(to, value);
  const next = { ...pack, images: Object.fromEntries(images) };
  await client().setAccountData(type, next);
  return render(next);
}
export const personal = {
  async packs() {
    return render(await read());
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
  async remove(from: string) {
    return edit(from, null);
  },
};
export async function listEmojis() {
  const owner = client();
  const emojis = (await personal.packs()).images
    .filter((i) => !i.stickerOnly)
    .map((i) => ({ ...i, pack: "Personal" }));
  packs.set(owner, new Map(emojis.map((e) => [e.shortcode, e.mxc])));
  return emojis;
}

// A plain fallback keeps messages readable in clients without image support.
const format = "org.matrix.custom.html";
const packs = new WeakMap<ReturnType<typeof client>, Map<string, string>>();
export function textContent(body: string) {
  const codes = packs.get(client());
  const html = codes && body.includes(":") ? substituteEmoji(body, (code) => codes.get(code)) : undefined;
  const plain = { msgtype: MsgType.Text as const, body };
  return html ? ({ ...plain, format, formatted_body: html } as const) : plain;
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
