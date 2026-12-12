// YouTube videos: youtube.com/watch?v=…, youtu.be/…, Shorts, live and embed
// links. Data from YouTube's public oEmbed endpoint (no key): title, channel,
// thumbnail.

import Icon from "@/components/icons/Icon";
import { defineProvider } from "@/features/chat/messages/embeds/types";

type Video = {
  id: string;
  title: string;
  channel: string;
  thumbnail: string;
  short: boolean;
};

const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);

/** The video ID from a link, and whether it's a Short. */
function videoId(url: URL): { id: string; short: boolean } | null {
  if (url.hostname === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0];
    return ID.test(id) ? { id, short: false } : null;
  }
  if (!HOSTS.has(url.hostname)) return null;
  if (url.pathname === "/watch") {
    const id = url.searchParams.get("v") ?? "";
    return ID.test(id) ? { id, short: false } : null;
  }
  const [kind, id] = url.pathname.split("/").filter(Boolean);
  if (!id || !ID.test(id)) return null;
  if (kind === "shorts") return { id, short: true };
  if (kind === "live" || kind === "embed" || kind === "v") return { id, short: false };
  return null;
}

export default defineProvider<Video>({
  id: "youtube",
  ttlMs: 24 * 60 * 60 * 1000,

  // The key keeps "short:" so a Short and a normal link to the same ID can
  // still be told apart when loading.
  match(url) {
    const v = videoId(url);
    return v ? `${v.short ? "short:" : ""}${v.id}` : null;
  },

  async load(key) {
    const short = key.startsWith("short:");
    const id = short ? key.slice(6) : key;
    const watch = `https://www.youtube.com/watch?v=${id}`;
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`);
    if (!res.ok) throw new Error(`YouTube ${res.status}`);
    const o = await res.json();
    return {
      id,
      title: o.title,
      channel: o.author_name,
      // hqdefault always exists; it's 4:3 with bars, which the 16:9 frame crops off
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      short,
    };
  },

  Card(props) {
    const v = () => props.data;
    return (
      <>
        <span class="yt-thumb">
          <img src={v().thumbnail} alt="" draggable={false} loading="lazy" />
          <span class="yt-play" aria-hidden="true">
            <Icon name="play" />
          </span>
        </span>
        <span class="yt-info">
          <span class="yt-title">{v().title}</span>
          <span class="yt-channel">
            <span class="yt-logo" aria-hidden="true">
              <Icon name="youtube" />
            </span>
            {v().channel}
            {v().short ? " · Short" : ""}
          </span>
        </span>
      </>
    );
  },
});
