import { createSignal, onCleanup, type Accessor } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { api } from "@/platform";
import type { Item, Room } from "@/types";
import { errorText } from "@/utils/errorText";
import { applyPatch } from "./timelinePatch";
import { createOlderLoader } from "./olderLoader";
import { createStickyScroll } from "./stickyScroll";

interface TimelineOptions {
  current: Accessor<Room | null>;
  markRead: () => void;
  setError: (message: string | null) => void;
}

// Own the single live subscription, page requests and in-memory room cache.
// Navigation supplies the DOM swap so outgoing rows survive until snapshot().
export function createTimeline({ current, markRead, setError }: TimelineOptions) {
  // A store reconciled by id keeps object identity for unchanged messages,
  // so <For> reuses their DOM and only genuinely new messages animate in.
  const [items, setItems] = createStore<Item[]>([]);
  const [atStart, setAtStart] = createSignal(false);
  // Pinned to the newest message whenever you're at the bottom.
  const sticky = createStickyScroll();

  // Messages newer than this (once the room has loaded) get an entrance.
  let live = false;
  let newestTs = Infinity;
  // Each chat's newest messages as last seen (this session, in memory only:
  // never written to disk, so encrypted chats stay encrypted at rest).
  // Reopening a chat shows these at once instead of sliding in empty.
  const recent = new Map<string, Item[]>();
  const RECENT_KEEP = 60;
  const RECENT_ROOMS = 32;
  function remember(id: string, list: Item[]) {
    recent.delete(id);
    recent.set(id, list.slice(-RECENT_KEEP));
    if (recent.size > RECENT_ROOMS) recent.delete(recent.keys().next().value!);
  }
  /** How long a chat with nothing remembered waits for messages before sliding in anyway. */
  const FIRST_BATCH_WAIT_MS = 400;
  let openSeq = 0;
  let opening: string | null = null;

  onCleanup(() => { openSeq++; });

  function close() {
    openSeq++; // a chat still waiting for its first messages: don't open it after all
    opening = null;
    void api.closeRoom().catch((e) => console.warn("close room:", e));
    olderLoader.reset();
  }

  async function load(room: Room, beforeSwap: () => void, showRoom: () => void) {
    if ((!opening && current()?.id === room.id) || opening === room.id) return;
    const seq = ++openSeq;
    opening = room.id;
    // Start loading now. A chat we've seen this session opens at once with its
    // remembered messages; a new one waits (briefly) for its first batch, so
    // it slides in with messages rather than empty.
    let arrived!: () => void;
    const first = new Promise<void>((resolve) => (arrived = resolve));
    let list: Item[] = [];
    let mounted = false;
    let received = false;
    const opened = api.openRoom(room.id, (patch) => {
      if (seq !== openSeq) return;
      const initial = !received;
      received = true;
      list = applyPatch(list, patch);
      if (list.length) arrived();
      if (!mounted) return;
      remember(room.id, list);
      if (initial) newestTs = Infinity;
      sticky.update(() => {
        // An isolated edit or reaction needn't reconcile the entire store.
        if (!initial && !patch.remove && patch.start === items.length && patch.items.length === 1) {
          setItems(patch.start, patch.items[0]);
        } else if (!initial && patch.remove === 1 && patch.items.length === 1 && items.length === list.length
            && items[patch.start]?.id === patch.items[0].id) {
          setItems(patch.start, reconcile(patch.items[0]));
        } else {
          setItems(reconcile(list, { key: "id" }));
        }
      });
      if (initial) newestTs = 0;
      for (const item of patch.items) newestTs = Math.max(newestTs, item.ts);
      markRead();
    });
    if (!recent.has(room.id)) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, FIRST_BATCH_WAIT_MS)));
      await Promise.race([first, opened.catch(() => {}), timeout]);
      clearTimeout(timer);
    }
    if (seq !== openSeq) return; // another chat was picked meanwhile
    opening = null;
    live = false;
    newestTs = Infinity;
    beforeSwap();
    setItems([]); // avoid mounting the outgoing history a second time
    showRoom();
    sticky.reset();
    mounted = true;
    const remembered = received ? list : recent.get(room.id);
    newestTs = 0;
    if (remembered) {
      remember(room.id, remembered);
      for (const item of remembered) newestTs = Math.max(newestTs, item.ts);
    }
    if (remembered?.length) sticky.update(() => setItems(reconcile(remembered, { key: "id" })));
    setAtStart(false);
    loadingOlder = null;
    olderLoader.reset();
    setError(null);
    try {
      await opened;
      if (seq !== openSeq) return;
      sticky.pin();
      olderLoader.check(); // a short chat: keep loading until the screen is full
      markRead();
    } catch (e) {
      if (seq === openSeq) setError(errorText(e));
    } finally {
      if (seq === openSeq) live = true;
    }
  }

  // One page at a time, whoever asks (scrolling, the media panel): a second
  // request while one is loading waits for that one.
  let loadingOlder: Promise<void> | null = null;
  function older(): Promise<void> {
    const room = current();
    if (!room) return Promise.resolve();
    const seq = openSeq;
    loadingOlder ??= (async () => {
      try {
        // The older messages arrive as a timeline event; sticky.update keeps
        // the view still when they're inserted.
        const start = await api.loadOlder(room.id);
        if (seq === openSeq) setAtStart(start);
      } finally {
        if (seq === openSeq) loadingOlder = null;
      }
    })();
    return loadingOlder;
  }
  // Loads older messages by itself as you scroll up.
  const olderLoader = createOlderLoader({ load: older, atStart });

  async function loadManually() {
    const seq = openSeq;
    try {
      await older();
      return seq === openSeq && !atStart();
    } catch (e) {
      if (seq === openSeq) setError(errorText(e));
      return false;
    }
  }

  return {
    items, atStart, older: loadManually, olderLoader, sticky, load, close,
    clear: () => setItems([]),
    isOpening: () => opening !== null,
    shouldAnimate: (item: Item) => live && item.ts > newestTs,
  };
}
