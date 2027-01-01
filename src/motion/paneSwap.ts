// Chat switching: the new conversation slides out from under the sidebar
// and over the old one.
//
// Both can't be live at once (they share one timeline store), so just before
// switching we freeze a visual copy of the current chat (a DOM clone, with its
// scroll position) and park it behind. The real view then re-renders for the
// new room and slides in from the left over the copy, which dims and drifts
// back a little before it is removed.
//
// Usage:  snapshot(mainEl)  ->  switch room  ->  slideIn(newViewEl)

import { firstRowAfter } from "./layout";
import { onCleanup } from "solid-js";
import { EASE } from "./easing";
import { reducedMotion as reduced } from "./accessibility";
import { phone } from "@/app/phone";
import { duration } from "./timing";

// On a phone the whole page slides instead (phone.css).
const reducedMotion = () => reduced() || phone();

let ghost: HTMLElement | null = null;

// Clone the path to the timeline shallowly, keeping only the visible rows
// and an overscan margin. Padding stands in for the omitted history.
function copyView(view: HTMLElement) {
  const content = view.querySelector<HTMLElement>(".timeline-content");
  const scroller = content?.parentElement;
  if (!content || !scroller || content.childElementCount < 60) return view.cloneNode(true) as HTMLElement;

  const bounds = scroller.getBoundingClientRect();
  const rows = content.children;
  const start = Math.max(0, firstRowAfter(rows, bounds.top - 160) - 1);
  const end = Math.min(rows.length, firstRowAfter(rows, bounds.bottom + 160) + 2);
  const rect = content.getBoundingClientRect();
  const top = rows[start].getBoundingClientRect().top - rect.top;
  const bottom = rect.bottom - rows[end - 1].getBoundingClientRect().bottom;
  const margin = parseFloat(getComputedStyle(rows[start]).marginTop) || 0;
  const visible = content.cloneNode(false) as HTMLElement;
  visible.style.paddingTop = Math.max(0, top - margin) + "px";
  visible.style.paddingBottom = Math.max(0, bottom) + "px";
  for (let i = start; i < end; i++) visible.appendChild(rows[i].cloneNode(true));

  function copy(node: Node): Node {
    if (node === content) return visible;
    if (!node.contains(content!)) return node.cloneNode(true);
    const shell = node.cloneNode(false);
    for (const child of node.childNodes) shell.appendChild(copy(child));
    return shell;
  }
  return copy(view) as HTMLElement;
}

/** Freeze the current `.room-view` inside `container` (if any). */
export function snapshot(container: HTMLElement) {
  // A previous switch's copy that hasn't finished yet: drop it.
  container.querySelectorAll(".pane-ghost").forEach((g) => g.remove());
  ghost = null;
  if (reducedMotion()) return;

  const view = container.querySelector<HTMLElement>(".room-view:not(.pane-ghost)");
  if (!view) return;

  const copy = copyView(view);
  copy.classList.add("pane-ghost");
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    top: `${view.offsetTop}px`,
    left: `${view.offsetLeft}px`,
    // without a border: the copy may gain or lose one (papers.css)
    boxSizing: "content-box",
    width: `${view.clientWidth}px`,
    height: `${view.clientHeight}px`,
  });
  container.appendChild(copy);

  // cloneNode doesn't carry scroll positions.
  const from = view.querySelector(".timeline");
  const to = copy.querySelector(".timeline");
  if (from && to) to.scrollTop = from.scrollTop;

  ghost = copy;
}

/** Slide a freshly mounted `.room-view` in over the frozen copy. */
export function slideIn(view: HTMLElement, preserveScroll = false) {
  const behind = ghost;
  ghost = null;

  if (reducedMotion()) {
    behind?.remove();
    if (!preserveScroll) queueMicrotask(() => {
      const timeline = view.querySelector(".timeline");
      if (timeline) timeline.scrollTop = timeline.scrollHeight;
    });
    return;
  }

  const run = () => {
    if (!view.isConnected) return behind?.remove();
    const timeline = view.querySelector(".timeline");
    if (!preserveScroll && timeline) timeline.scrollTop = timeline.scrollHeight;
    const timing = { duration: duration.pane, easing: EASE.outQuint };
    // See-through papers (papers.css): neither view hides the other, so the one
    // underneath is cut off at the moving one's edge.
    const seeThrough = document.documentElement.classList.contains("see-through");
    const cut = (from: number, to: number) => [{ clipPath: `inset(0 0 0 ${from}%)` }, { clipPath: `inset(0 0 0 ${to}%)` }];
    // The welcome screen has no background, so it can't cover the old view:
    // that slides back under the sidebar instead, off the welcome screen.
    if (view.classList.contains("welcome-view")) {
      if (!behind) return;
      behind.style.zIndex = "3";
      behind.animate([{ transform: "translateX(0)" }, { transform: "translateX(-100%)" }], {
        ...timing, fill: "forwards",
      }).onfinish = () => behind.remove();
      if (seeThrough) view.animate(cut(100, 0), timing);
      return;
    }
    view.animate([{ transform: "translateX(-100%)" }, { transform: "translateX(0)" }], timing);
    if (behind && seeThrough) {
      behind.animate(cut(0, 100), { ...timing, fill: "forwards" }).onfinish = () => behind.remove();
    } else if (behind) {
      behind.animate(
        [
          { opacity: 1, transform: "none", filter: "brightness(1)" },
          { opacity: 0.6, transform: "translateX(48px) scale(0.985)", filter: "brightness(0.55)" },
        ],
        { ...timing, fill: "forwards" },
      ).onfinish = () => behind.remove();
    }
  };
  // Called from a Solid ref, i.e. before the element is attached.
  if (view.isConnected) run();
  else queueMicrotask(run);
}

/**
 * Esc in an open chat goes back to the welcome screen. Anything layered on
 * top (a dialog, the full-size image viewer, the media panel) gets Esc first:
 * the image viewer swallows it, and while a dialog or panel is up we ignore it.
 */
export function onEscapeBack(back: () => boolean | void) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
    if (document.querySelector(".modal-backdrop, .media-panel")) return;
    // The contact you clicked still has focus, and an Esc press would make the
    // browser draw its focus ring around it: let go of focus instead.
    (document.activeElement as HTMLElement | null)?.blur?.();
    // true: handled, so the welcome screen underneath doesn't also take it (its "nope" wiggle)
    if (back() === true) e.preventDefault();
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));
}
