// 7TV import for the web app. Mirrors src-tauri/src/media/seventv.rs, which
// documents the public v3 API. Both 7TV hosts allow cross-origin requests.
import type { EmojiPackApi } from "../contracts";
import type { SavedSticker, SevenTvEmote } from "@/types";
import { client } from "./session";
import { upload } from "./media";
import { personal } from "./emoji";

type File = { name: string; width?: number; height?: number; size?: number; format?: string };
type User = { username?: string; display_name?: string; connections?: { emote_set_id?: string | null }[] };
type Emote = {
  id: string; name: string; animated?: boolean; flags?: number;
  host?: { url: string; files?: File[] }; owner?: User;
};
type EmoteSet = { name: string; owner?: User; emotes?: { name: string; flags?: number; data?: Emote }[] | null };

const PARALLEL = 4;
const kinds = { emotes: "emote", "emote-sets": "emote set", users: "user" } as const;
type Kind = keyof typeof kinds;
const validId = (id: string) => /^[a-z\d]{10,40}$/i.test(id);
const sourceOf = (id: string) => "7tv:" + id;
const nameOf = (user?: User) => user?.display_name || user?.username || null;

function parse(input: string): [Kind, string] {
  if (validId(input)) return ["emotes", input];
  let url: URL;
  try {
    url = new URL(input.includes("://") ? input : "https://" + input);
  } catch {
    throw Error("That isn't a 7TV link.");
  }
  if (!/(^|\.)7tv\.(app|io)$/.test(url.hostname)) throw Error("That isn't a 7TV link. Paste a link from 7tv.app.");
  const parts = url.pathname.split("/").filter(Boolean);
  for (let i = 0; i + 1 < parts.length; i++) {
    if (Object.hasOwn(kinds, parts[i]) && validId(parts[i + 1])) return [parts[i] as Kind, parts[i + 1]];
  }
  throw Error("Paste a link to a 7TV emote, emote set or user.");
}

const request = (url: string) => fetch(url, {
  credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30000),
});

async function get<T>(kind: Kind, id: string): Promise<T> {
  const response = await request(`https://7tv.io/v3/${kind}/${id}`).catch(() => {
    throw Error("Couldn't reach 7TV.");
  });
  if (response.status === 404 || response.status === 400) throw Error(`7TV doesn't have that ${kinds[kind]}.`);
  if (response.status === 429) throw Error("7TV is rate limiting us. Try again in a minute.");
  if (!response.ok) throw Error(`7TV answered with an error (${response.status}).`);
  return response.json();
}

const cleanShortcode = (raw: string) =>
  raw.trim().replace(/^:+|:+$/g, "").replace(/[^\p{L}\p{N}_+-]/gu, "_").replace(/^_+|_+$/g, "") || "emoji";

// 64px (2x) is sharp at emoji size. Prefer formats every client can show.
function pickFile(files: File[], animated: boolean) {
  for (const scale of ["2x", "1x", "3x", "4x"]) {
    for (const format of animated ? ["WEBP", "GIF", "AVIF"] : ["PNG", "WEBP", "AVIF"]) {
      const file = files.find(f => f.format?.toUpperCase() === format && f.name.startsWith(scale + "."));
      if (file) return file;
    }
  }
  return files[0];
}

function toEmote(emote: Emote, name: string, setFlags: number, have: Set<string | undefined>): SevenTvEmote[] {
  const files = emote.host?.files ?? [];
  const file = pickFile(files, !!emote.animated);
  if (!emote.host || !file) return [];
  const base = emote.host.url.replace(/^\/\//, "https://").replace(/\/+$/, "");
  const format = file.format?.toLowerCase() ?? "";
  return [{
    id: emote.id,
    shortcode: cleanShortcode(name),
    animated: !!emote.animated,
    // Emote flag 1<<8 and set-entry flag 1<<0 both mean zero-width.
    overlay: !!((emote.flags ?? 0) & 256 || setFlags & 1),
    previewUrl: `${base}/${(files.find(f => f.name === "1x.webp") ?? file).name}`,
    fileUrl: `${base}/${file.name}`,
    mime: ["png", "gif", "avif"].includes(format) ? "image/" + format : "image/webp",
    width: file.width ?? 0,
    height: file.height ?? 0,
    size: file.size ?? 0,
    alreadyAdded: have.has(sourceOf(emote.id)),
  }];
}

/** Download with one retry, since a big set makes a lot of requests. */
async function download(link: string, mime: string) {
  const url = new URL(link);
  if (url.origin !== "https://cdn.7tv.app") throw Error("Not a 7TV image.");
  const attempt = async () => {
    const response = await request(url.href);
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return new Blob([await response.arrayBuffer()], { type: mime });
  };
  return attempt().catch(async () => {
    await new Promise(resolve => setTimeout(resolve, 800));
    return attempt();
  });
}

export const sevenTv: Pick<EmojiPackApi, "sevenTvPreview" | "sevenTvImport"> = {
  async sevenTvPreview(link) {
    let [kind, id] = parse(link.trim());
    const have = new Set((await personal.packs()).images.map(i => i.source));
    if (kind === "emotes") {
      const emote = await get<Emote>(kind, id);
      const emotes = toEmote(emote, emote.name, 0, have);
      if (!emotes.length) throw Error("7TV has no image for that emote.");
      return { kind: "emote", title: emote.name, by: nameOf(emote.owner), emotes };
    }
    if (kind === "users") {
      const user = await get<User>(kind, id);
      const set = user.connections?.find(c => c.emote_set_id)?.emote_set_id;
      if (!set) throw Error("That 7TV user has no emote set.");
      id = set;
    }
    const set = await get<EmoteSet>("emote-sets", id);
    const emotes = (set.emotes ?? []).flatMap(e => e.data ? toEmote(e.data, e.name, e.flags ?? 0, have) : []);
    if (!emotes.length) throw Error("That emote set is empty.");
    return { kind: "set", title: set.name, by: nameOf(set.owner), emotes };
  },

  // Upload everything first, then add it all to the pack in one write.
  async sevenTvImport(emotes, onProgress) {
    const owner = client();
    const results: (SavedSticker | undefined)[] = [];
    let index = 0, done = 0;
    async function worker() {
      while (index < emotes.length && client() === owner) {
        const i = index++;
        const { id, shortcode, fileUrl, mime, width: w, height: h } = emotes[i];
        try {
          const file = await download(fileUrl, mime);
          if (client() !== owner) return;
          const mxc = await upload(file, shortcode);
          results[i] = { shortcode, mxc, source: sourceOf(id), info: { w, h, mimetype: mime, size: file.size } };
        } catch (error) {
          console.warn(`7TV import of :${shortcode}: failed`, error);
        }
        onProgress(++done, emotes.length);
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    if (client() !== owner) throw Error("Session changed.");
    const ready = results.filter(r => r !== undefined); // keeps the set's order
    return {
      packs: ready.length ? await personal.saveStickers(ready) : await personal.packs(),
      added: ready.length,
      failed: emotes.filter((_, i) => !results[i]).map(e => e.shortcode),
    };
  },
};
