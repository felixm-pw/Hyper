// A video in the chat: a quiet tile showing its first frame with a play
// badge and its length. No player (and so no loading spinner) until you open
// it, which plays it in the lightbox like a picture.

import { createSignal } from "solid-js";
import Icon from "@/components/icons/Icon";
import { openLightbox } from "@/features/media/Lightbox";

/** 83 → "1:23", 3723 → "1:02:03". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export default function VideoTile(props: { src: string; alt: string }) {
  const [ready, setReady] = createSignal(false);
  const [length, setLength] = createSignal("");
  return (
    <button
      type="button"
      class="attachment video-tile"
      classList={{ ready: ready() }}
      title={props.alt}
      onClick={() => openLightbox(props.src, props.alt, "video")}
    >
      <video
        src={props.src}
        preload="metadata"
        muted
        playsinline
        tabIndex={-1}
        aria-hidden="true"
        onLoadedMetadata={(e) => setLength(formatDuration(e.currentTarget.duration))}
        onLoadedData={() => setReady(true)}
      />
      <span class="video-play" aria-hidden="true">
        <Icon name="play" />
      </span>
      <span class="video-length" classList={{ shown: !!length() }}>{length()}</span>
    </button>
  );
}
