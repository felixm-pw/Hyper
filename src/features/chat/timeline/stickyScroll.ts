// Keeps a chat timeline pinned to its newest message.
//
// While you're at the bottom, *any* growth of the content (a batch of
// messages arriving late, an image finishing loading, a new message) or of
// the viewport (window resize, composer growing) re-pins it instantly. A
// ResizeObserver fires after layout but before the browser paints, so the
// correction never shows up as a visible scroll. Motion comes only from the
// messages' own entrance animations.
//
// Scroll up to read history and it lets go; come back to the bottom and it
// holds again.
//
// The scrollbar is hidden while pinned (class "at-bottom") and comes back when
// the pointer reaches the right edge (class "edge"), or once you scroll up.

import { firstRowAfter } from "@/motion/layout";
import { observeHistory } from "./timelineLayout";
import { onCleanup } from "solid-js";

/** How close to the bottom (px) still counts as "at the bottom". */
const SLACK = 48;
/** How close to the right edge (px) the pointer must be to reveal the bar. */
const EDGE = 18;

export function createStickyScroll() {
  let scroller: HTMLElement | undefined;
  let stuck = true;
  // Where the view was at the last scroll event (or our own scroll). Only a
  // move *up* from here is you scrolling away: content growing below (a
  // picture or link card arriving, history loading) makes the bottom further
  // away without moving the view, and must not let go of the bottom.
  let lastTop = 0;

  // Typing in a message's edit box: nothing moves by itself (the box keeps the
  // line you're on in sight). Pinned again once you're out of it.
  let edited: EventTarget | null = null;
  const onInput = (e: Event) => { if ((e.target as HTMLElement).closest(".edit-box")) edited = e.target; };
  const editing = () => !!edited && document.activeElement === edited;

  const mark = () => scroller?.classList.toggle("at-bottom", stuck);
  const pin = () => {
    if (stuck && scroller && !editing()) {
      scroller.scrollTop = scroller.scrollHeight;
      lastTop = scroller.scrollTop;
    }
    mark();
  };

  // Scrolled up: remember the message at the top of the view and where it
  // sits, so growth above it (older messages, pictures finishing loading)
  // can be compensated and what you're reading stays put.
  let anchorId: string | undefined;
  let anchorY = 0;
  const recordAnchor = () => {
    if (!scroller) return;
    const top = scroller.getBoundingClientRect().top;
    const rows = scroller.querySelector(".timeline-content")?.children;
    if (!rows) return;
    let el = rows[firstRowAfter(rows, top)] as HTMLElement | undefined;
    while (el && !el.dataset.id) el = el.nextElementSibling as HTMLElement | undefined;
    anchorId = el?.dataset.id;
    anchorY = el ? el.getBoundingClientRect().top - top : 0;
  };
  const restoreAnchor = () => {
    if (!scroller || !anchorId) return;
    const el = scroller.querySelector(`[data-id="${CSS.escape(anchorId)}"]`);
    if (!el) return;
    const delta = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - anchorY;
    if (Math.abs(delta) >= 1) scroller.scrollTop += delta;
    lastTop = scroller.scrollTop;
  };

  const observer = new ResizeObserver(() => (stuck ? pin() : restoreAnchor()));
  onCleanup(() => observer.disconnect());

  const onPointerMove = (e: PointerEvent) => {
    if (!scroller) return;
    const r = scroller.getBoundingClientRect();
    scroller.classList.toggle("edge", e.clientX >= r.right - EDGE);
  };
  const onPointerLeave = () => scroller?.classList.remove("edge");

  return {
    /** ref for the scrolling element (.timeline) */
    scrollRef(el: HTMLElement) {
      scroller = el;
      observer.observe(el);
      el.addEventListener("pointermove", onPointerMove);
      el.addEventListener("pointerleave", onPointerLeave);
      el.addEventListener("input", onInput, true); // before the box itself grows
      mark();
      onCleanup(() => {
        if (scroller === el) scroller = undefined;
        observer.unobserve(el);
        el.removeEventListener("pointermove", onPointerMove);
        el.removeEventListener("pointerleave", onPointerLeave);
        el.removeEventListener("input", onInput, true);
      });
    },
    /** ref for the element wrapping all messages (.timeline-content) */
    contentRef(el: HTMLElement) {
      observer.observe(el);
      onCleanup(observeHistory(el));
      onCleanup(() => observer.unobserve(el));
    },
    onScroll() {
      if (!scroller) return;
      const top = scroller.scrollTop;
      const movedUp = top < lastTop - 1;
      lastTop = top;
      if (edited && !(edited as Node).isConnected) {
        // The edit box just closed: that move was the chat getting shorter, not you.
        edited = null;
        if (stuck) return pin();
      }
      if (scroller.scrollHeight - top - scroller.clientHeight < SLACK) stuck = true;
      else if (movedUp) stuck = false;
      else if (stuck) return pin(); // the content grew under us: follow it down
      mark();
      if (!stuck) recordAnchor();
    },
    /** Opening a chat: start pinned to the newest message. */
    reset() {
      stuck = true;
      anchorId = undefined;
      lastTop = 0;
      pin();
    },
    /** Pin now (e.g. right after the DOM changed in this same task). */
    pin,
    /**
     * Apply a change to the messages without the view moving. Pinned: stay at
     * the bottom. Scrolled up: keep the message at the top of the view exactly
     * where it is, even when older messages are inserted above it. Runs before
     * paint, so nothing visibly jumps.
     */
    update(change: () => void) {
      if (!scroller || stuck) {
        change();
        pin();
        return;
      }
      if (!anchorId) recordAnchor();
      change();
      restoreAnchor();
    },
    get stuck() {
      return stuck;
    },
  };
}
