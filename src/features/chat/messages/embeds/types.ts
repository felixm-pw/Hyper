// What a site needs to provide to get an "enhanced embed": a card shown under
// a message that links to it. See README.md in this folder.

import type { Component } from "solid-js";

export type EmbedProvider<T> = {
  /** Unique, stable id ("github-repo"). Used for cache keys and CSS classes. */
  id: string;
  /**
   * Is this URL one of ours? Return a key that identifies the thing linked
   * ("owner/repo"); two links with the same key share one card and one fetch.
   * Return null for anything else.
   */
  match: (url: URL) => string | null;
  /** Fetch what the card shows. Throw to fall back to the plain link. */
  load: (key: string) => Promise<T>;
  /** How long a loaded result can be reused before fetching again. */
  ttlMs: number;
  /** The card's contents. The host wraps it in the clickable rounded button. */
  Card: Component<{ data: T; url: string }>;
  /** Accent colour for the card (glow, tint), from its data. Optional. */
  accent?: (data: T) => string | undefined;
};

/** Lets a provider keep its own data type inside the shared list. */
export function defineProvider<T>(p: EmbedProvider<T>): EmbedProvider<unknown> {
  return p as EmbedProvider<unknown>;
}

/** A link in a message that a provider claimed. */
export type FoundEmbed = {
  provider: EmbedProvider<unknown>;
  key: string;
  url: string;
  /** Every way this link was written in the message (to strip them from the text). */
  raws: string[];
};
