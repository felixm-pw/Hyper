// Loaded embed data: shared between messages linking the same thing, kept in
// memory and in localStorage until the provider's TTL runs out, so scrolling
// or restarting doesn't refetch (GitHub allows 60 lookups an hour unsigned).

import type { EmbedProvider } from "@/features/chat/messages/embeds/types";

const PREFIX = "hyper.embed:";
const memory = new Map<string, Promise<unknown>>();

export function loadEmbed(provider: EmbedProvider<unknown>, key: string): Promise<unknown> {
  const id = `${provider.id}:${key}`;
  const inMemory = memory.get(id);
  if (inMemory) return inMemory;

  const stored = readStored(id, provider.ttlMs);
  const promise =
    stored !== undefined
      ? Promise.resolve(stored)
      : provider.load(key).then((data) => {
          writeStored(id, data);
          return data;
        });
  memory.set(id, promise);
  // A failure isn't remembered: the next time the message shows, try again.
  promise.catch(() => memory.delete(id));
  return promise;
}

function readStored(id: string, ttl: number): unknown {
  try {
    const raw = localStorage.getItem(PREFIX + id);
    if (!raw) return undefined;
    const { t, data } = JSON.parse(raw) as { t: number; data: unknown };
    if (Date.now() - t > ttl) {
      localStorage.removeItem(PREFIX + id);
      return undefined;
    }
    return data;
  } catch {
    return undefined;
  }
}

function writeStored(id: string, data: unknown) {
  try {
    localStorage.setItem(PREFIX + id, JSON.stringify({ t: Date.now(), data }));
  } catch {
    // storage full: memory cache still works
  }
}
