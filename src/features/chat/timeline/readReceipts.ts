import { createEffect, createMemo, onCleanup, type Accessor } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import type { Item, Room, Person } from "@/types";
import { api } from "@/platform";
import { readReceiptsPref } from "@/features/settings/prefs";

interface ReceiptOptions {
  current: Accessor<Room | null>;
  rooms: Room[];
  items: Item[];
  readersEpoch: Accessor<number>;
  visible: Accessor<boolean>;
}

export function createReadReceipts({ current, rooms, items, readersEpoch, visible }: ReceiptOptions) {
  // Read receipts: while you're actually looking at the newest message (chat
  // open and scrolled to the bottom, window focused), move your receipt to it.
  // One request at a time; anything asked meanwhile runs once after.
  let marking = false;
  let markAgain = false;
  function markRead() {
    const room = current();
    if (!room || !visible() || !items.length) return;
    if (document.visibilityState !== "visible" || !document.hasFocus()) return;
    if (marking) {
      markAgain = true;
      return;
    }
    marking = true;
    api
      .markRead(room.id, readReceiptsPref())
      .catch((e) => console.warn("read receipt:", e))
      .finally(() => {
        marking = false;
        if (markAgain) {
          markAgain = false;
          markRead();
        }
      });
  }
  const onSeen = () => markRead();
  window.addEventListener("focus", onSeen);
  document.addEventListener("visibilitychange", onSeen);
  onCleanup(() => {
    window.removeEventListener("focus", onSeen);
    document.removeEventListener("visibilitychange", onSeen);
  });

  // "Seen by": the faces of whoever's receipt sits on a message, with their
  // name and picture in this room (looked up once per person; until then,
  // what their own messages carry, else a coloured initial).
  const names = createMemo(() => {
    const map = new Map<string, { name?: string | null; avatar?: string | null }>();
    for (const it of items) if (it.senderName || it.senderAvatar) map.set(it.sender, { name: it.senderName, avatar: it.senderAvatar });
    return map;
  });
  const [readers, setReaders] = createStore<Record<string, Person>>({});
  let readersRoom: string | undefined;
  const askedReaders = new Set<string>();
  let readersAsked = 0;
  createEffect(() => {
    const roomId = current()?.id;
    const epoch = readersEpoch();
    if (roomId !== readersRoom) {
      readersRoom = roomId;
      askedReaders.clear();
      setReaders(reconcile({}));
    } else if (epoch !== readersAsked) askedReaders.clear(); // ask again, keep showing the old meanwhile
    readersAsked = epoch;
    if (!roomId) return;
    const missing = [...new Set(items.flatMap((it) => it.readBy ?? []))].filter((u) => !askedReaders.has(u));
    if (!missing.length) return;
    missing.forEach((u) => askedReaders.add(u));
    api
      .roomPeople(roomId, missing)
      .then((list) => {
        if (readersRoom !== roomId || readersAsked !== epoch) return;
        for (const p of list) setReaders(p.userId, p);
      })
      .catch((e) => console.warn("read receipt faces:", e));
  });
  function seenBy(item: Item): Room[] {
    const room = current();
    return (item.readBy ?? []).map((uid) => {
      const known = readers[uid];
      const sent = names().get(uid);
      return {
        id: uid,
        userId: uid,
        name: known?.name ?? sent?.name ?? uid.replace(/^@/, "").split(":")[0],
        // A DM's other person: their picture as the chat list has it (kept up to date).
        avatar: (room?.userId === uid ? rooms.find((r) => r.id === room.id)?.avatar : null) ?? known?.avatar ?? sent?.avatar ?? null,
      };
    });
  }
  const readerName = (id: string) => readers[id]?.name ?? names().get(id)?.name ?? id;
  return { markRead, seenBy, readerName };
}
