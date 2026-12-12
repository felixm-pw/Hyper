import { createEffect, on, onCleanup, onMount } from "solid-js";
import { reducedMotion } from "./accessibility";
import { EASE } from "./easing";
import { duration } from "./timing";

// Both panels stay mounted during exit. A quick reopen starts at the current
// position and cancels the pending removal.
export function createPanelMotion(
  element: () => HTMLElement,
  props: { open: boolean; onGone: () => void },
) {
  let active: Animation | undefined;
  function slide(open: boolean, from: string) {
    const panel = element();
    active?.cancel();
    active = undefined;
    if (reducedMotion()) {
      if (!open) props.onGone();
      return;
    }
    const animation = panel.animate(
      [{ transform: from }, { transform: open ? "none" : "translateX(100%)" }],
      open
        ? { duration: duration.panelIn, easing: EASE.outQuint }
        : { duration: duration.panelOut, easing: EASE.inCubic, fill: "forwards" },
    );
    active = animation;
    animation.onfinish = () => {
      if (active !== animation) return;
      if (!open) props.onGone();
    };
  }
  onMount(() => slide(true, "translateX(100%)"));
  createEffect(on(() => props.open, (open) => {
    slide(open, getComputedStyle(element()).transform);
  }, { defer: true }));
  onCleanup(() => {
    active?.cancel();
    active = undefined;
  });
}
