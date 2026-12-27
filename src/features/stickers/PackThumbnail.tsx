import { createResource, createSignal, onCleanup, onMount } from "solid-js";
import { api } from "@/platform";
import type { PackImage } from "@/types";

// Native media URLs can use the browser's loading="lazy". Web MXCs need
// authenticated requests, so defer those until the tile is near the viewport.
export default function PackThumbnail(props: { image: PackImage }) {
  let tile!: HTMLImageElement;
  const [visible, setVisible] = createSignal(false);
  onMount(() => {
    if (props.image.url) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "120px" });
    observer.observe(tile);
    onCleanup(() => observer.disconnect());
  });
  const [src] = createResource(() => visible() && !props.image.url && props.image.mxc,
    mxc => api.resolveEmoji(mxc).catch(() => null));
  return <img ref={tile} src={props.image.url || src() || undefined}
    alt={props.image.stickerOnly ? props.image.shortcode : `:${props.image.shortcode}:`}
    loading="lazy" draggable={false} />;
}
