import { createSignal, onCleanup } from "solid-js";
import { events } from "@/platform";
import { playMessageSound } from "@/features/calls/audio";
import { notifyMessage } from "./systemNotify";
import { notifyMode } from "./notifyModes";

export function createChannelCounts(sounds: (id: string, unreadGrew: boolean, mentionGrew: boolean) => boolean) {
  const [unreads, setUnreads] = createSignal<Record<string, number>>({});
  const [mentions, setMentions] = createSignal<Record<string, number>>({});
  // Channels: the first counts after starting are what was already there (no sound).
  let channelsSeen = false;
  let mentionsSeen = false;
  const offUnreads = events.unreads((next) => {
    const was = unreads();
    const grew = channelsSeen ? Object.keys(next).filter((id) => sounds(id, (next[id] ?? 0) > (was[id] ?? 0), false)) : [];
    if (grew.length) {
      playMessageSound();
      for (const id of grew) void notifyMessage(id);
    }
    channelsSeen = true;
    setUnreads(next);
  });
  const offMentions = events.mentions((next) => {
    const was = mentions();
    const grew = mentionsSeen
      ? Object.keys(next).filter((id) => notifyMode(id) === "mentions" && sounds(id, false, (next[id] ?? 0) > (was[id] ?? 0)))
      : [];
    if (grew.length) {
      playMessageSound();
      for (const id of grew) void notifyMessage(id);
    }
    mentionsSeen = true;
    setMentions(next);
  });
  onCleanup(() => void offMentions.then((f) => f()));
  onCleanup(() => void offUnreads.then((off) => off()));
  return { unreads, mentions };
}
