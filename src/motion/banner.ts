import { onMount } from "solid-js";
import { reducedMotion } from "./accessibility";
import { EASE } from "./easing";
import { duration } from "./timing";

export function createBannerMotion(onClose: () => void) {
  let bar!: HTMLDivElement;
  let closing = false;
  // Folded away: no height, faded, nudged up. It unfolds from this when it
  // appears (the chat below makes room) and folds back into it on close.
  const folded = (h: number): Keyframe[] => [
    { height: "0px", paddingTop: "0px", paddingBottom: "0px", borderBottomWidth: "0px", opacity: 0, transform: "translateY(-60%)" },
    { height: `${h}px`, opacity: 1, transform: "none" },
  ];
  onMount(() => {
    if (reducedMotion()) return;
    bar.style.overflow = "hidden";
    const run = bar.animate(folded(bar.offsetHeight), { duration: duration.bannerIn, easing: EASE.outQuint });
    const done = () => !closing && (bar.style.overflow = "");
    run.finished.then(done, done);
  });
  function close() {
    if (closing) return;
    closing = true;
    if (reducedMotion()) return onClose();
    bar.style.overflow = "hidden";
    bar
      .animate(folded(bar.offsetHeight).reverse(), { duration: duration.bannerOut, easing: EASE.outQuint, fill: "forwards" })
      .finished.then(onClose, onClose);
  }
  return { ref: (el: HTMLDivElement) => { bar = el; }, close };
}
