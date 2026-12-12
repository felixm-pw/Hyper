// Loads older messages by itself as you scroll up, before you reach the top,
// so you rarely see the end of what's loaded. One page at a time; it keeps
// going while you're still near the top (a short chat, or a fast scroll).

import { createSignal } from "solid-js";

/** Start loading when the top of what's loaded is this many screens away. */
const SCREENS_AHEAD = 2;

export function createOlderLoader(opts: {
  /** Load one page of older messages. */
  load: () => Promise<unknown>;
  /** True once the start of the chat has been reached. */
  atStart: () => boolean;
}) {
  let el: HTMLElement | undefined;
  let busy = false;
  let generation = 0;
  const [loading, setLoading] = createSignal(false);

  async function check() {
    if (!el || busy || opts.atStart() || !el.isConnected) return;
    if (el.scrollTop > el.clientHeight * SCREENS_AHEAD) return;
    busy = true;
    setLoading(true);
    const gen = generation;
    try {
      await opts.load();
    } catch {
      return; // try again on the next scroll
    } finally {
      if (gen === generation) {
        busy = false;
        setLoading(false);
      }
    }
    // the new messages land a moment later (a timeline event); then look again
    if (gen === generation) setTimeout(() => { if (gen === generation) void check(); }, 120);
  }

  return {
    ref: (e: HTMLElement) => (el = e),
    /** Call on scroll, and after a chat opens. */
    check,
    loading,
    /** A different chat opened: forget any pending follow-up check. */
    reset() {
      generation++;
      busy = false;
      setLoading(false);
    },
  };
}
