import { client } from "./session";
import { download, upload } from "./media";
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
  return (await personal.packs()).images
    .filter((i) => !i.stickerOnly)
    .map((i) => ({ ...i, pack: "Personal" }));
}
