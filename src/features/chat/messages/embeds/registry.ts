// Every supported site, and finding their links in a message.

import type { EmbedProvider, FoundEmbed } from "@/features/chat/messages/embeds/types";
import github from "@/features/chat/messages/embeds/providers/github";
import youtube from "@/features/chat/messages/embeds/providers/youtube";

/** Add new providers here. The first one that matches a link wins. */
export const providers: EmbedProvider<unknown>[] = [github, youtube];

/** At most this many cards under one message. */
const MAX_PER_MESSAGE = 3;

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
// Punctuation that usually ends the sentence rather than the link.
const TRAILING = /[)\].,!?;:'"»”’]+$/;

export function findEmbeds(text: string): FoundEmbed[] {
  const found: FoundEmbed[] = [];
  for (const raw of text.match(URL_RE) ?? []) {
    const written = raw.replace(TRAILING, "");
    let url: URL;
    try {
      url = new URL(written);
    } catch {
      continue;
    }
    for (const provider of providers) {
      const key = provider.match(url);
      if (!key) continue;
      const id = `${provider.id}:${key}`;
      const same = found.find((f) => `${f.provider.id}:${f.key}` === id);
      if (same) same.raws.push(written);
      else if (found.length < MAX_PER_MESSAGE) found.push({ provider, key, url: url.href, raws: [written] });
      break;
    }
  }
  return found;
}
