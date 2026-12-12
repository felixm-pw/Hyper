import { createSignal, onCleanup } from "solid-js";
import { EASE } from "./easing";
import { reducedMotion } from "./accessibility";
import { duration } from "./timing";

/**
 * Element.animate that respects the OS "reduce motion" setting.
 *
 * Safe to call from a Solid `ref`: refs run before the element is attached,
 * and Chromium leaves animations started on detached elements frozen on
 * their first frame. In that case we start on the next microtask, which is
 * after insertion but before the browser paints, so there's no flash.
 */
export function play(el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
  if (reducedMotion()) return;
  if (el.isConnected) el.animate(keyframes, options);
  else queueMicrotask(() => el.isConnected && el.animate(keyframes, options));
}

/**
 * Something that opens instantly but plays a short animation before it goes
 * (a popover). Render it while `shown()`, give its element to `ref`, and
 * read `open()` for whether it counts as open (false while closing).
 */
export function createExitable(exit: Keyframe[], options: KeyframeAnimationOptions) {
  const [shown, setShown] = createSignal(false);
  const [closing, setClosing] = createSignal(false);
  let el: Element | undefined;
  let anim: Animation | undefined;

  onCleanup(() => {
    anim?.cancel();
    anim = undefined;
    el = undefined;
  });

  function set(open: boolean) {
    if (open) {
      anim?.cancel(); // reopened mid-close
      setClosing(false);
      setShown(true);
      return;
    }
    if (!shown() || closing()) return;
    if (!el?.isConnected || reducedMotion()) return void setShown(false);
    setClosing(true);
    const mine = (anim = el.animate(exit, { ...options, fill: "forwards" }));
    mine.finished
      .catch(() => {})
      .then(() => {
        if (anim === mine && closing()) {
          setShown(false);
          setClosing(false);
        }
      });
  }

  return {
    shown,
    closing,
    open: () => shown() && !closing(),
    set,
    ref: (e: Element) => (el = e),
  };
}

/** The emoji picker's exit: a quick fade as it sinks back toward its button. */
export const PICKER_EXIT: Keyframe[] = [
  { opacity: 1, transform: "none" },
  { opacity: 0, transform: "translateY(6px) scale(0.97)" },
];
export const PICKER_EXIT_OPTS: KeyframeAnimationOptions = { duration: duration.pickerOut, easing: EASE.exit };

export function createDialogExit() {
  return createExitable(
    [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.96)" }],
    { duration: duration.dialogOut, easing: "ease-in" },
  );
}
