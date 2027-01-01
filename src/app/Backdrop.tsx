// What the floating papers (rail, sidebar, you, chat) lie on: the welcome
// screen's picture, blurred, behind the whole window. The welcome screen has no
// paper of its own, so there this is its background. Not on a phone, where each
// screen fills the display.

import { createSignal, onCleanup, Show } from "solid-js";
import { phone } from "@/app/phone";
import { backdropBlur } from "@/features/settings/prefs";
import { welcomeCrop, welcomeDrift, welcomePicture } from "@/features/chat/Welcome";

/** Where the chat starts: the rail, the sidebar and the gaps (papers.css). */
const MAIN_LEFT = 362;

export default function Backdrop() {
  const [size, setSize] = createSignal({ W: window.innerWidth, H: window.innerHeight });
  const [picture, setPicture] = createSignal({ w: 0, h: 0 });
  const onResize = () => setSize({ W: window.innerWidth, H: window.innerHeight });
  window.addEventListener("resize", onResize);
  onCleanup(() => window.removeEventListener("resize", onResize));

  /** Drawn a little larger than needed: room for the drift and the blur's soft edge. */
  const bleed = () => 1 + (28 + 2 * backdropBlur.value()) / Math.min(size().W, size().H);

  // Fills the window. With a crop, it is zoomed and placed to match the welcome
  // screen's sharp window as closely as it can while still filling the window.
  const place = () => {
    const { W, H } = size();
    const { w, h } = picture();
    if (!w || !h) return {};
    const c = welcomeCrop();
    const cover = Math.max(W / w, H / h);
    let s = cover;
    let x = (W - w * s) / 2;
    let y = (H - h * s) / 2;
    if (c) {
      const main = W - MAIN_LEFT - 10;
      s = Math.max(Math.min(540, main * 0.82) / (c.w * w), cover); // the window's width (.welcome-content)
      x = Math.min(0, Math.max(W - w * s, MAIN_LEFT + main / 2 - (c.x + c.w / 2) * w * s));
      y = Math.min(0, Math.max(H - h * s, H / 2 - (c.y + c.h / 2) * h * s));
    }
    return {
      width: `${w * s}px`, height: `${h * s}px`, left: `${x}px`, top: `${y}px`,
      "transform-origin": `${W / 2 - x}px ${H / 2 - y}px`,
    };
  };

  return (
    <Show when={!phone()}>
      <div class="backdrop" aria-hidden="true">
        <img
          src={welcomePicture()}
          onLoad={(e) => setPicture({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={{ ...place(), transform: `translate(${welcomeDrift().x}px, ${welcomeDrift().y}px) scale(${bleed()})` }}
          alt=""
          draggable={false}
        />
      </div>
    </Show>
  );
}
