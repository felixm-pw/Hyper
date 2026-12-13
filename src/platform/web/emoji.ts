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
const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function substitute(body: string, resolve: (code: string) => string | null | undefined) {
  let found = false;
  const html = escape(body).replace(/:([\w+-]+):/g, (token, code) => {
    const url = resolve(code);
    if (!url) return token;
    found = true;
    return `<img data-mx-emoticon src="${escape(url)}" alt="${token}" title="${token}" height="32">`;
  });
  return found ? html.replaceAll("\n", "<br>") : undefined;
}

const packs = new WeakMap<ReturnType<typeof client>, Map<string, string>>();
export function textContent(body: string) {
  const codes = packs.get(client());
  const html = codes && body.includes(":") ? substitute(body, (code) => codes.get(code)) : undefined;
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
      const code = /^:([\w+-]+):$/.exec(attrs.alt ?? attrs.title ?? "")?.[1];
      if (code && attrs.src?.startsWith("mxc://")) codes.set(code, attrs.src);
    },
    onclosetag(name) {
      if (name === "mx-reply") quoting--;
    },
  }).end(html);
  parsed.set(content, codes);
  return codes;
}

export function emojiHtml(body: string, content: Record<string, unknown>, own: boolean, notify: () => void) {
  if (!body.includes(":")) return;
  // Older Hyper web messages carried only a shortcode. Only infer our own
  // pack for our own plain text, never another sender's identically named emoji.
  const codes =
    content?.format === format && typeof content.formatted_body === "string"
      ? emojiSources(content, content.formatted_body)
      : own
        ? packs.get(client())
        : undefined;
  if (!codes?.size) return;
  return substitute(body, (code) => cachedImage(codes.get(code), notify));
}
