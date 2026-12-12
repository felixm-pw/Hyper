// The cards under a message: one per supported link. Each is a big rounded
// button that opens the link; while loading it shows a placeholder of the same
// size, and if loading fails it disappears and the link is shown in the text
// again (see `hiddenLinks`).

import { createMemo, createResource, For, mapArray, Match, Switch, type Resource } from "solid-js";
import { openUrl } from "@/platform";
import { Dynamic } from "solid-js/web";
import { findEmbeds } from "@/features/chat/messages/embeds/registry";
import { loadEmbed } from "@/features/chat/messages/embeds/cache";
import type { FoundEmbed } from "@/features/chat/messages/embeds/types";
import "@/features/chat/messages/embeds/embeds.css";

export type Embed = FoundEmbed & { data: Resource<unknown> };

/**
 * The embeds for a message's text ("" for none), loading as needed.
 * `hiddenLinks` are the links to leave out of the text because their card is
 * showing (or on its way); a link whose card failed comes back.
 */
export function createEmbeds(text: () => string) {
  const found = createMemo(() => (text() ? findEmbeds(text()) : []));
  const embeds = mapArray(found, (f): Embed => {
    const [data] = createResource(() => loadEmbed(f.provider, f.key));
    return { ...f, data };
  });
  const hiddenLinks = createMemo(() => embeds().filter((e) => !e.data.error).flatMap((e) => e.raws));
  return { embeds, hiddenLinks };
}

export default function EmbedCards(props: { embeds: Embed[] }) {
  return <For each={props.embeds}>{(embed) => <Card embed={embed} />}</For>;
}

function open(url: string) {
  openUrl(url).catch(() => window.open(url, "_blank", "noopener"));
}

function Card(props: { embed: Embed }) {
  const { provider, url, data } = props.embed;
  return (
    <Switch>
      <Match when={data.loading}>
        <div class={`embed embed-${provider.id} loading`} aria-hidden="true">
          <span class="embed-shimmer" />
        </div>
      </Match>
      <Match when={!data.error && data()}>
        {(loaded) => (
          <button
            type="button"
            class={`embed embed-${provider.id}`}
            style={{ "--embed-accent": provider.accent?.(loaded()) ?? "var(--accent)" }}
            title={url}
            data-href={url}
            onClick={(e) => {
              e.stopPropagation();
              open(url);
            }}
          >
            <Dynamic component={provider.Card} data={loaded()} url={url} />
          </button>
        )}
      </Match>
    </Switch>
  );
}
