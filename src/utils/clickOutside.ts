// Close something (a panel, a picker) when you press anywhere outside it.

import { onCleanup } from "solid-js";

/**
 * Calls `onOutside` on a press outside every element `inside()` returns.
 * Presses inside anything matching `ignore` (e.g. the button that toggles the
 * thing, which handles its own click) or inside a dialog/image viewer opened
 * on top don't count.
 */
export function onClickOutside(
  inside: () => (Element | undefined | null)[],
  onOutside: () => void,
  ignore = "",
) {
  const onDown = (e: PointerEvent) => {
    const target = e.target as Element | null;
    if (!target?.isConnected) return;
    if (inside().some((el) => el?.contains(target))) return;
    if (target.closest(`.modal-backdrop${ignore ? `, ${ignore}` : ""}`)) return;
    onOutside();
  };
  // capture: still seen if something inside stops the event
  document.addEventListener("pointerdown", onDown, true);
  onCleanup(() => document.removeEventListener("pointerdown", onDown, true));
}
