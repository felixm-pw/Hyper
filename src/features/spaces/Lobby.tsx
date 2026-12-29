// A server's Lobby (like Cinny's): every channel the server has, joined or
// not, so the sidebar can list only the ones you're in. Opened from the
// "Lobby" row at the top of the channel list; join a channel here and it
// shows up in the sidebar.

import PhoneBack from "@/app/PhoneBack";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { Category, Channel, Server } from "@/types";
import Icon from "@/components/icons/Icon";

export default function Lobby(props: {
  server: Server;
  /** null while loading. */
  categories: Category[] | null;
  /** Open a channel you're in (a voice channel connects). */
  onOpen: (channel: Channel) => void;
  /** Join a channel; it stays listed here, now with Open. */
  onJoin: (channel: Channel) => Promise<void>;
}) {
  const [query, setQuery] = createSignal("");
  const [joining, setJoining] = createSignal<Set<string>>(new Set());
  const [error, setError] = createSignal<string | null>(null);

  const all = () => (props.categories ?? []).flatMap((c) => c.channels);
  const joinedCount = () => all().filter((c) => c.joined).length;
  const shown = createMemo(() => {
    const q = query().trim().toLowerCase();
    return (props.categories ?? [])
      .map((cat) => ({
        ...cat,
        channels: q
          ? cat.channels.filter((c) => c.name.toLowerCase().includes(q) || (c.topic ?? "").toLowerCase().includes(q))
          : cat.channels,
      }))
      .filter((cat) => cat.channels.length);
  });

  async function join(ch: Channel) {
    if (joining().has(ch.id)) return;
    setError(null);
    setJoining((s) => new Set(s).add(ch.id));
    try {
      await props.onJoin(ch);
    } catch (e) {
      setError(`Couldn't join #${ch.name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setJoining((s) => {
        const next = new Set(s);
        next.delete(ch.id);
        return next;
      });
    }
  }

  return (
    <div class="lobby">
      <header class="lobby-head">
        <PhoneBack />
        <span class="lobby-head-icon"><Icon name="flag" /></span>
        <div class="lobby-head-text">
          <h2>Lobby</h2>
          <span class="muted">
            {props.server.name}
            <Show when={props.categories}> · {all().length} channels, {joinedCount()} joined</Show>
          </span>
        </div>
        <input
          class="lobby-search"
          type="search"
          placeholder="Find a channel"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
      </header>
      <div class="lobby-body">
        <Show when={error()}>
          <p class="settings-note error">{error()}</p>
        </Show>
        <Show when={props.categories} fallback={<p class="muted pad loading-note"><span class="sync-spinner" aria-hidden="true" />Loading channels…</p>}>
          <Show when={shown().length} fallback={<p class="muted pad">{query() ? "No channels match." : "This server has no channels you can see."}</p>}>
            <For each={shown()}>
              {(cat) => (
                <section class="lobby-cat">
                  <Show when={cat.name}>
                    <h4 class="channel-cat-name">{cat.name}</h4>
                  </Show>
                  <For each={cat.channels}>
                    {(ch, i) => (
                      <div
                        class="lobby-row"
                        classList={{ joined: ch.joined }}
                        style={{ "animation-delay": `${Math.min(i() * 15, 200)}ms` }}
                        onClick={() => ch.joined && props.onOpen(ch)}
                      >
                        <span class="lobby-row-icon"><Icon name={ch.kind === "voice" ? "volume" : "hashtag"} /></span>
                        <div class="lobby-row-text">
                          <span class="lobby-row-name">{ch.name}</span>
                          <Show when={ch.topic}>
                            <span class="lobby-row-topic">{ch.topic}</span>
                          </Show>
                        </div>
                        <Show when={ch.members > 0}>
                          <span class="lobby-row-members" title={`${ch.members} people`}>
                            <Icon name="user" /> {ch.members}
                          </span>
                        </Show>
                        <Show
                          when={ch.joined}
                          fallback={
                            <button
                              class="primary lobby-row-go"
                              disabled={joining().has(ch.id)}
                              onClick={(e) => {
                                e.stopPropagation();
                                void join(ch);
                              }}
                            >
                              <Show when={joining().has(ch.id)} fallback="Join">
                                <span class="spinner" />
                              </Show>
                            </button>
                          }
                        >
                          <button
                            class="lobby-row-go"
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onOpen(ch);
                            }}
                          >
                            {ch.kind === "voice" ? "Connect" : "Open"}
                          </button>
                        </Show>
                      </div>
                    )}
                  </For>
                </section>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </div>
  );
}
