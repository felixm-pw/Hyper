// Full-size image and video viewer, shared by chat messages and the media
// panel. Call openLightbox(src, alt, kind) from anywhere; <LightboxHost /> renders it.
// It pops in, and on close (click, Esc) fades and settles back out before
// it's removed.

import { createSignal, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { openContextMenu } from "@/components/overlays/ContextMenu";
import { mediaMenuItems } from "@/features/media/mediaActions";
import { duration, reducedMotion } from "@/motion";

type Shown = { src: string; alt: string; kind: "image" | "video" };
const [image, setImage] = createSignal<Shown | null>(null);
const [closing, setClosing] = createSignal(false);
let closeTimer: number | undefined;

/** Matches the .lightbox.closing animations in styles.css. */

export function openLightbox(src: string, alt = "", kind: Shown["kind"] = "image") {
  if (!src) return;
  clearTimeout(closeTimer);
  setClosing(false);
  setImage({ src, alt, kind });
}

function closeLightbox() {
  if (!image() || closing()) return;
  if (reducedMotion()) return setImage(null);
  setClosing(true);
  closeTimer = window.setTimeout(() => {
    setImage(null);
    setClosing(false);
  }, duration.lightboxOut);
}

/** Open, and not already on its way out. */
export const lightboxOpen = () => image() !== null && !closing();

export function LightboxHost() {
  // Capture phase, so Esc closes the image before anything underneath
  // (like the media panel) sees it.
  const onKey = (e: KeyboardEvent) => {
    // (a right-click menu over it closes first)
    if (e.key === "Escape" && image() && !document.querySelector(".context-menu")) {
      e.stopImmediatePropagation();
      closeLightbox();
    }
  };
  window.addEventListener("keydown", onKey, true);
  onCleanup(() => {
    window.removeEventListener("keydown", onKey, true);
    clearTimeout(closeTimer);
    setClosing(false);
    setImage(null);
  });

  return (
    <Show when={image()}>
      {(img) => (
        <Portal>
          <div
            class="modal-backdrop lightbox"
            classList={{ closing: closing() }}
            onClick={closeLightbox}
            onContextMenu={(e) => {
              if (e.target === e.currentTarget) return e.preventDefault();
              openContextMenu(e, mediaMenuItems(img().src, img().alt, img().kind));
            }}
          >
            <Show when={img().kind === "video"} fallback={<img src={img().src} alt={img().alt} />}>
              {/* clicks on the player (play, seek) don't close it */}
              <video src={img().src} controls autoplay title={img().alt} onClick={(e) => e.stopPropagation()} />
            </Show>
          </div>
        </Portal>
      )}
    </Show>
  );
}
