// YouTube without YouTube's code: its embedded player is driven by messages
// to its frame (what YouTube's own iframe_api script does), so none of its
// JavaScript ever runs inside Hyper.

import { createStore } from "solid-js/store";

const YOUTUBE = "https://www.youtube.com";
const VIDEO = /^[\w-]{11}$/;
const LIST = /^[\w-]{12,80}$/;
const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"]);

/** What a pasted link points at. Null: not a YouTube video or playlist. */
export function parseLink(text: string): { video?: string; list?: string } | null {
  let url: URL;
  try {
    url = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!HOSTS.has(url.hostname)) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const video = url.hostname.endsWith("youtu.be") ? parts[0]
    : ["shorts", "live", "embed", "v"].includes(parts[0]) ? parts[1]
    : url.searchParams.get("v");
  const list = url.searchParams.get("list");
  const found = {
    video: video && VIDEO.test(video) ? video : undefined,
    list: list && LIST.test(list) ? list : undefined,
  };
  return found.video || found.list ? found : null;
}

export const PLAYER = { unstarted: -1, ended: 0, playing: 1, paused: 2, buffering: 3, cued: 5 } as const;
export type PlayerInfo = {
  playerState?: number;
  currentTime?: number;
  /** When `currentTime` was true, in seconds since 1970. */
  currentTimeLastUpdated_?: number;
  duration?: number;
  playlist?: unknown;
  videoData?: { video_id?: string };
};

/** Fill `iframe` with a player. `path`: a video ID (or "" for none) and options. */
export function embed(
  iframe: HTMLIFrameElement,
  path: string,
  on: { ready?: () => void; info?: (info: PlayerInfo) => void; error?: (code: number) => void },
) {
  const say = (message: object) =>
    iframe.contentWindow?.postMessage(JSON.stringify({ id: 1, channel: "widget", ...message }), YOUTUBE);
  const command = (func: string, ...args: unknown[]) => say({ event: "command", func, args });
  let ready = false;
  // It only starts talking once it has heard from us, and it may still be loading.
  const hello = setInterval(() => say({ event: "listening" }), 250);
  function receive(e: MessageEvent) {
    if (e.origin !== YOUTUBE || e.source !== iframe.contentWindow || typeof e.data !== "string") return;
    let m: { event?: string; info?: unknown };
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    clearInterval(hello);
    if (m.event === "onReady" && !ready) {
      ready = true;
      command("addEventListener", "onError");
      on.ready?.();
    } else if (m.event === "onError") on.error?.(Number(m.info));
    else if (m.info && typeof m.info === "object") on.info?.(m.info as PlayerInfo);
  }
  window.addEventListener("message", receive);
  iframe.allow = "autoplay; encrypted-media; picture-in-picture";
  // YouTube refuses to play without knowing which site it's on (error 153);
  // this tells it Hyper's address, nothing about the chat.
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.src = `${YOUTUBE}/embed/${path}${path.includes("?") ? "&" : "?"}enablejsapi=1&playsinline=1&rel=0&origin=${encodeURIComponent(location.origin)}`;
  return {
    command,
    ready: () => ready,
    close() {
      clearInterval(hello);
      window.removeEventListener("message", receive);
    },
  };
}

/** The videos in a playlist (YouTube gives the first 200), in order. */
export function loadPlaylist(list: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.className = "listen-lookup";
    iframe.title = "YouTube playlist";
    const finish = (videos: string[]) => {
      clearTimeout(timer);
      player.close();
      iframe.remove();
      if (videos.length) resolve(videos);
      else reject(Error("Couldn't load that playlist. It has to be public or unlisted."));
    };
    const timer = setTimeout(() => finish([]), 15_000);
    const player = embed(iframe, "", {
      ready: () => player.command("cuePlaylist", { listType: "playlist", list }),
      info: ({ playlist }) => {
        if (Array.isArray(playlist) && playlist.length)
          finish(playlist.filter((v): v is string => typeof v === "string" && VIDEO.test(v)));
      },
      error: () => finish([]),
    });
    document.body.append(iframe);
  });
}

// ---- titles, from YouTube's public oEmbed endpoint
type Meta = { title: string; artist: string };
const [metas, setMetas] = createStore<Record<string, Meta>>({});
export const meta = (video: string): Meta | undefined => metas[video];
export const thumbnail = (video: string) => `https://i.ytimg.com/vi/${video}/mqdefault.jpg`;

const asked = new Map<string, Promise<boolean>>();
let busy = 0;
const waiting: (() => void)[] = [];
/** Look a video's title up (once). Resolves to false if it can't be embedded or doesn't exist. */
export function lookUp(video: string): Promise<boolean> {
  let job = asked.get(video);
  if (!job) asked.set(video, (job = fetchMeta(video)));
  return job;
}
async function fetchMeta(video: string) {
  if (busy >= 4) await new Promise<void>((go) => waiting.push(go));
  busy++;
  try {
    const watch = encodeURIComponent(`${YOUTUBE}/watch?v=${video}`);
    const res = await fetch(`${YOUTUBE}/oembed?format=json&url=${watch}`, { credentials: "omit", signal: AbortSignal.timeout(10_000) });
    if ([400, 401, 403, 404].includes(res.status)) return false;
    if (!res.ok) throw Error(String(res.status));
    const o = await res.json();
    setMetas(video, {
      title: String(o.title ?? "").slice(0, 300),
      artist: String(o.author_name ?? "").replace(/ - Topic$/, "").slice(0, 200),
    });
    return true;
  } catch {
    asked.delete(video); // try again next time it's on screen
    return true;
  } finally {
    busy--;
    waiting.shift()?.();
  }
}
