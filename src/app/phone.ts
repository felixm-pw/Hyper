// Hyper on a phone: one screen at a time. The lists (servers, chats, channels)
// are the first; a chat, a settings page, the Lobby or Invites slides in over
// them, and the back button or the phone's own back swipe returns to them.
// The look is in phone.css, under `html.phone`. Everything here does nothing
// on a computer, however narrow its window: it takes a touch screen.

import { createRoot, createSignal } from "solid-js";

const small = window.matchMedia("(pointer: coarse) and (max-width: 760px), (pointer: coarse) and (max-height: 500px)");
// Dev server only: ?phone tries it with a mouse.
const forced = import.meta.env.DEV && new URLSearchParams(location.search).has("phone");
const [phone, setPhone] = createRoot(() => createSignal(small.matches || forced));
export { phone };

const root = document.documentElement;
const update = () => {
  setPhone(small.matches || forced);
  root.classList.toggle("phone", phone());
};
update();
small.addEventListener("change", update);

// ------------------------------------------------------------ the two screens

const [front, setFront] = createSignal(false);
/** A chat or page is on screen, rather than the lists. Always so on a computer. */
export const showing = () => !phone() || front();

/** Bring the chat or page in over the lists. */
export function showFront() {
  if (!phone() || front()) return;
  history.pushState({ hyperFront: true }, ""); // so the phone's back swipe returns here
  root.classList.remove("no-slide");
  setFront(true);
}
/** Back to the lists. */
export function goBack() {
  if (front()) history.back();
}

window.addEventListener("popstate", (e) => {
  if (!phone()) return;
  if (!front()) return;
  // Something is open on top (a picture, a menu, a pane): back closes that first.
  if (document.querySelector(".context-menu, .modal-backdrop, .media-panel")) {
    history.pushState({ hyperFront: true }, "");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return;
  }
  // The browser already drew its own slide for a swipe: don't slide twice.
  root.classList.toggle("no-slide", !!(e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition);
  (document.activeElement as HTMLElement | null)?.blur?.(); // puts the keyboard away
  setFront(false);
});

// ------------------------------------------------------------ the keyboard

// The on-screen keyboard covers the page rather than shrinking it, so the app
// is made as tall as what's left and stays put above it.
const view = window.visualViewport;
if (view) {
  const fit = () => {
    if (!phone() || view.scale > 1.01) return;
    root.style.setProperty("--app-h", `${view.height}px`);
    root.style.setProperty("--app-top", `${view.offsetTop}px`);
    root.classList.toggle("keyboard", window.innerHeight - view.height > 120);
  };
  view.addEventListener("resize", fit);
  view.addEventListener("scroll", fit);
  window.addEventListener("resize", fit);
  small.addEventListener("change", fit);
  fit();
}

// With the keyboard up, iOS lets a drag push the whole page about, windows and
// all. Only lists and boxes that can still scroll that way get to move.
let drag: { x: number; y: number; decided: boolean; block: boolean } | undefined;
const canScroll = (el: Element | null, down: boolean): boolean => {
  for (; el && el !== document.body; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    if (down ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true;
  }
  return false;
};
document.addEventListener("touchstart", (e) => {
  const t = e.touches[0];
  drag = phone() && e.touches.length === 1 ? { x: t.clientX, y: t.clientY, decided: false, block: false } : undefined;
}, { passive: true, capture: true });
document.addEventListener("touchmove", (e) => {
  if (!drag || e.touches.length !== 1) return;
  if (!drag.decided) {
    const dx = e.touches[0].clientX - drag.x, dy = e.touches[0].clientY - drag.y;
    if (!dx && !dy) return;
    drag.decided = true;
    // Sideways is left alone: sliders, tabs and the back swipe.
    drag.block = Math.abs(dy) >= Math.abs(dx) && !canScroll(e.target as Element, dy < 0);
  }
  if (drag.block && e.cancelable) e.preventDefault();
}, { passive: false, capture: true });

// ------------------------------------------------------------ press and hold

// iOS has no right-click event: holding a finger still opens the same menus.
const HOLD_MS = 420;
let timer: number | undefined;
let from: Touch | undefined;
let held = false;
const cancel = () => clearTimeout(timer);

document.addEventListener("touchstart", (e) => {
  cancel();
  held = false;
  const target = e.target as Element;
  if (!phone() || e.touches.length !== 1 || target.closest("input, textarea, .context-menu")) return;
  from = e.touches[0];
  const { clientX, clientY } = from;
  timer = window.setTimeout(() => {
    if (!target.isConnected) return;
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, view: window, clientX, clientY }));
    held = !!document.querySelector(".context-menu:not(.closing)");
    if (held) navigator.vibrate?.(8);
  }, HOLD_MS);
}, { passive: true, capture: true });
document.addEventListener("touchmove", (e) => {
  const t = e.touches[0];
  if (from && Math.hypot(t.clientX - from.clientX, t.clientY - from.clientY) > 10) cancel();
}, { passive: true, capture: true });
document.addEventListener("touchcancel", cancel, true);
document.addEventListener("touchend", (e) => {
  cancel();
  if (held && e.cancelable) e.preventDefault(); // not also a tap on what's under it
  held = false;
}, { passive: false, capture: true });
// Android sends a real one for the same hold: one menu is enough.
window.addEventListener("contextmenu", (e) => {
  if (!phone() || !e.isTrusted) return;
  cancel();
  if (held) {
    e.preventDefault();
    e.stopImmediatePropagation();
  } else {
    queueMicrotask(() => (held = !!document.querySelector(".context-menu:not(.closing)")));
  }
}, true);
