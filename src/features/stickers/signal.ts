import { emojiPacks } from "@/platform";
import { BinaryReader } from "@bufbuild/protobuf/wire";
import { fetchBytes, MAX_FILES, MAX_IMAGE, type Collection } from "./sources";

const keyPattern = /^[a-f\d]{64}$/i;
async function resolveLink(link: string, signal: AbortSignal) {
  const url = new URL(link);
  const gallery = /^https:\/\/(?:www\.)?signalstickers\.org\/pack\/([a-f\d]{32})\/?$/i.exec(url.origin + url.pathname);
  const params = new URLSearchParams(url.hash.slice(1));
  if (!gallery && !/^https:\/\/signal\.art\/addstickers\/?$/i.test(url.origin + url.pathname)) {
    throw Error("Paste a SignalStickers pack or signal.art share link.");
  }
  const id = (gallery?.[1] ?? params.get("pack_id") ?? "").toLowerCase();
  if (!/^[a-f\d]{32}$/.test(id)) throw Error("This link is missing its Signal pack ID.");
  let key = params.get("pack_key") ?? params.get("key") ?? url.searchParams.get("key");
  if (!key && gallery) {
    // Gallery pages only carry an ID. Look up the public directory once
    // per request. Never forward a user's private Signal share link.
    try {
      const bytes = emojiPacks.signalFile ? await emojiPacks.signalFile()
        : await fetchBytes("https://api.signalstickers.org/v2/packs", signal, 24 * 1024 * 1024);
      signal.throwIfAborted();
      const packs: { meta: { id: string; key: string } }[] = JSON.parse(new TextDecoder().decode(bytes));
      key = packs.find(p => p.meta?.id === id)?.meta.key ?? null;
    } catch {
      throw Error("Cannot read the gallery. Copy the signal.art link from the pack’s Add to Signal button instead.");
    }
  }
  if (!key || !keyPattern.test(key)) throw Error("Paste the full signal.art link including pack_key.");
  return { id, key };
}

// Signal sticker pack file format. Web Crypto authenticates the IV and
// ciphertext before decrypting with the key supplied in the share link.
async function openPack(key: string) {
  const subtle = crypto.subtle;
  const bytes = Uint8Array.from(key.match(/../g)!, pair => parseInt(pair, 16));
  const secret = await subtle.importKey("raw", bytes, "HKDF", false, ["deriveBits"]);
  const material = await subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode("Sticker Pack"),
  }, secret, 512);
  const mac = await subtle.importKey("raw", material.slice(32), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const aes = await subtle.importKey("raw", material.slice(0, 32), "AES-CBC", false, ["decrypt"]);
  return async (file: ArrayBuffer) => {
    if (file.byteLength < 64 || !await subtle.verify("HMAC", mac, file.slice(-32), file.slice(0, -32))) {
      throw Error("Signal pack verification failed. Check the full share link.");
    }
    return subtle.decrypt({ name: "AES-CBC", iv: file.slice(0, 16) }, aes, file.slice(16, -32));
  };
}

function manifest(data: ArrayBuffer) {
  const reader = new BinaryReader(new Uint8Array(data));
  let title = "Signal";
  const ids = new Set<number>();
  while (reader.pos < reader.len) {
    const [field, wire] = reader.tag();
    if (field === 1 && wire === 2) title = reader.string().slice(0, 80) || title;
    else if (field === 4 && wire === 2) {
      const sticker = new BinaryReader(reader.bytes());
      let id = 0;
      while (sticker.pos < sticker.len) {
        const [tag, type] = sticker.tag();
        if (tag === 1 && type === 0) id = sticker.uint32();
        else sticker.skip(type, tag);
      }
      ids.add(id);
      if (ids.size > MAX_FILES) throw Error("This pack contains more than 200 stickers.");
    } else reader.skip(wire, field);
  }
  return { title, ids };
}

export async function signalPack(link: string, signal: AbortSignal): Promise<Collection> {
  const { id, key } = await resolveLink(link, signal);
  signal.throwIfAborted();
  const decrypt = await openPack(key);
  // Pick the working CDN once per pack. The key stays in this WebView.
  let alternate = false;
  async function download(number?: number) {
    signal.throwIfAborted();
    if (emojiPacks.signalFile) return emojiPacks.signalFile(id, number, alternate);
    const root = alternate ? "https://cdn.signal.org" : "https://cdn-ca.signal.org";
    const path = number === undefined ? "manifest.proto" : "full/" + number;
    return fetchBytes(`${root}/stickers/${id}/${path}`, signal, number === undefined ? 256 * 1024 : MAX_IMAGE + 64);
  }
  let data;
  try {
    data = await download();
  } catch {
    alternate = true;
    data = await download().catch(() => {
      throw Error("Cannot reach Signal’s sticker servers. Check the link, or try the desktop app or a local ZIP.");
    });
  }
  const { title, ids } = manifest(await decrypt(data));
  return {
    title, signalId: id,
    items: Array.from(ids, number => ({
      name: `${title}_${number + 1}`,
      load: async () => new Blob([await decrypt(await download(number))]),
    })),
  };
}
