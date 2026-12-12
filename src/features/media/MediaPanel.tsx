// Media browser: slides in from the right over the chat, with tabs for
// Images / Links / Videos / Voice notes / Other. It works from the messages
// that are loaded, and can load older ones to find more.

import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import type { Item } from "@/types";
import { accentFromId } from "@/styles/accent";
import { openLightbox } from "@/features/media/Lightbox";
import { openContextMenu } from "@/components/overlays/ContextMenu";
import { linkMenuItems, mediaMenuItems, openMedia } from "@/features/media/mediaActions";
import Icon from "@/components/icons/Icon";
import { createPanelMotion, duration, EASE, play } from "@/motion";
import { createRevealer } from "@/motion/reveal";
import { onClickOutside } from "@/utils/clickOutside";

const TABS = [
  { key: "images", label: "Images" },
  { key: "links", label: "Links" },
  { key: "videos", label: "Videos" },
  { key: "voice", label: "Voice notes" },
  { key: "other", label: "Other" },
] as const;
type Tab = (typeof TABS)[number]["key"];

type Link = { url: string; item: Item };

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;
const parser = new DOMParser();

function linksOf(it: Item): string[] {
  if (it.kind !== "text" && it.kind !== "emote" && it.kind !== "notice") return [];
  const out = new Set<string>();
  if (it.html) {
    parser.parseFromString(it.html, "text/html").querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href")!;
      if (/^https?:\/\//i.test(href)) out.add(href);
    });
  }
  for (const m of it.body.matchAll(URL_RE)) out.add(m[0].replace(/[.,!?;:]+$/, ""));
  return [...out];
}

const day = (ts: number) =>
  new Date(ts).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const who = (it: Item) => it.senderName ?? it.sender;

export default function MediaPanel(props: {
  items: Item[];
  canLoadOlder: boolean;
  onLoadOlder: () => Promise<void> | void;
  onOpenLink: (url: string) => void;
  /** Open (true), or sliding away: it calls onGone once it has left. */
  open: boolean;
  /** Ask to close it (Esc, a press outside). */
  onClose: () => void;
  /** Finished sliding away: unmount it now. */
  onGone: () => void;
  /** The chat's own picture for a member, if it has one (a DM's avatar). */
  avatarOf?: (userId: string) => string | null | undefined;
}) {
  const [tab, setTab] = createSignal<Tab>("images");
  const revealer = createRevealer();
  const [loading, setLoading] = createSignal(false);
  let panel!: HTMLDivElement;
  let tabsEl!: HTMLDivElement;
  let indicator!: HTMLDivElement;
  let lastIndex = 0;

  const linkCache = new Map<string, Link>();
  const linkFor = (item: Item, url: string): Link => {
    const key = `${item.id}\n${url}`;
    let l = linkCache.get(key);
    if (!l || l.item !== item) linkCache.set(key, (l = { url, item }));
    return l;
  };

  // Newest first.
  const sorted = createMemo(() => [...props.items].sort((a, b) => b.ts - a.ts));
  const media = createMemo(() => {
    const list = sorted();
    return {
      images: list.filter((i) => i.kind === "image"),
      videos: list.filter((i) => i.kind === "video"),
      voice: list.filter((i) => i.kind === "audio"),
      other: list.filter((i) => i.kind === "file"),
      // same object for the same link every time, so its row is kept, not rebuilt
      links: list.flatMap((item) => linksOf(item).map((url) => linkFor(item, url))),
    };
  });
  const count = (t: Tab) => media()[t].length;

  // Sliding tab underline.
  createEffect(() => {
    const t = tab();
    const el = tabsEl.querySelector<HTMLElement>(`[data-tab="${t}"]`);
    if (!el) return;
    indicator.style.transform = `translateX(${el.offsetLeft}px)`;
    indicator.style.width = `${el.offsetWidth}px`;
  });

  onMount(() => {
    autoLoad();
  });

  // On open, look back through the chat a few times so there's a decent
  // collection to browse, not just whatever happens to be loaded.
  const TARGET = 24;
  const ROUNDS = 6;
  let disposed = false;
  onCleanup(() => (disposed = true));
  const total = () => {
    const m = media();
    return m.images.length + m.videos.length + m.voice.length + m.other.length + m.links.length;
  };
  async function autoLoad() {
    setLoading(true);
    try {
      for (let i = 0; i < ROUNDS && total() < TARGET && props.canLoadOlder && !disposed && !stopSeek; i++) {
        await props.onLoadOlder();
        await new Promise((r) => setTimeout(r, 80)); // let the timeline update land
      }
    } finally {
      if (!disposed) setLoading(false);
    }
  }

  createPanelMotion(() => panel, props);
  const close = () => props.open && props.onClose();

  // A press anywhere else closes it too (the Media button toggles it itself).
  onClickOutside(() => [panel], close, "[data-media-toggle]");

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    close(); // an open image catches Esc first (see Lightbox)
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  // "Look further back": keep paging back until something new turns up in
  // the open tab, or the chat runs out. Pressing again while it looks stops it.
  let stopSeek = false;
  async function loadOlder() {
    if (loading()) {
      stopSeek = true;
      return;
    }
    stopSeek = false;
    setLoading(true);
    const t = tab();
    const before = count(t);
    let stalled = 0; // pages that brought no messages at all (don't spin forever)
    try {
      while (props.canLoadOlder && !disposed && !stopSeek && count(t) === before && stalled < 3) {
        const had = props.items.length;
        await props.onLoadOlder();
        await new Promise((r) => setTimeout(r, 80)); // let the timeline update land
        stalled = props.items.length > had ? 0 : stalled + 1;
      }
    } finally {
      if (!disposed) setLoading(false);
    }
  }

  // Each tab's content glides in from the side you moved towards.
  function enter(el: HTMLElement, t: Tab) {
    const index = TABS.findIndex((x) => x.key === t);
    const dx = index === lastIndex ? 0 : index > lastIndex ? 28 : -28;
    lastIndex = index;
    play(el, [{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: "none" }], {
      duration: duration.tab,
      easing: EASE.outQuint,
    });
  }

  const empty = (what: string) => (
    <p class="muted media-empty" classList={{ "loading-note": loading() }}>
      <Show when={loading()} fallback={`No ${what} in the loaded messages yet.`}>
        <span class="sync-spinner" aria-hidden="true" />Looking back through the chat…
      </Show>
    </p>
  );

  return (
    <div class="media-panel" ref={panel} role="dialog" aria-label="Media">
      <header class="media-head">
        <span class="media-title">Media</span>
      </header>

      <div class="media-tabs" ref={tabsEl} role="tablist">
        <For each={TABS}>
          {(t) => (
            <button
              class="media-tab"
              role="tab"
              data-tab={t.key}
              aria-selected={tab() === t.key}
              classList={{ active: tab() === t.key }}
              onClick={() => setTab(t.key)}
            >
              {t.label}
              <Show when={count(t.key)}>
                <span class="media-count">{count(t.key)}</span>
              </Show>
            </button>
          )}
        </For>
        <div class="media-tab-indicator" ref={indicator} />
      </div>

      <div class="media-body">
        <Show when={tab()} keyed>
          {(t) => (
            <div ref={(el) => enter(el, t)}>
              {(() => {
                // read media() inside the JSX (not here): the tab then updates in place and existing tiles are kept
                switch (t) {
                  case "images":
                    return (
                      <Grid items={media().images} empty={empty("images")}>
                        {(it) => (
                          <button class="media-tile" title={`${it.body} · ${who(it)} · ${day(it.ts)}`} onClick={() => openLightbox(it.mediaUrl ?? "", it.body)} onContextMenu={(e) => openContextMenu(e, mediaMenuItems(it.mediaUrl, it.body, "image"))}>
                            <Thumb revealer={revealer} src={it.mediaUrl ?? ""} alt={it.body} />
                          </button>
                        )}
                      </Grid>
                    );
                  case "videos":
                    return (
                      <Grid items={media().videos} empty={empty("videos")}>
                        {(it) => (
                          <button class="media-tile video" title={`${it.body} · ${who(it)} · ${day(it.ts)}`} onClick={() => openLightbox(it.mediaUrl ?? "", it.body, "video")} onContextMenu={(e) => openContextMenu(e, mediaMenuItems(it.mediaUrl, it.body, "video"))}>
                            <Thumb revealer={revealer} src={it.mediaUrl ?? ""} alt={it.body} video />
                            <span class="video-play small" aria-hidden="true"><Icon name="play" /></span>
                          </button>
                        )}
                      </Grid>
                    );
                  case "links":
                    return (
                      <List items={media().links} empty={empty("links")}>
                        {(l) => (
                          <button class="media-row link-row" onClick={() => props.onOpenLink(l.url)} title={l.url} onContextMenu={(e) => openContextMenu(e, linkMenuItems(l.url, () => props.onOpenLink(l.url)))}>
                            <SenderFace item={l.item} avatar={props.avatarOf?.(l.item.sender) ?? l.item.senderAvatar} />
                            <span class="media-row-main">
                              <span class="media-row-title">{hostOf(l.url)}</span>
                              <span class="media-row-sub">{l.url}</span>
                            </span>
                            <span class="media-row-meta" title={`Sent by ${who(l.item)}`}>{day(l.item.ts)}</span>
                          </button>
                        )}
                      </List>
                    );
                  case "voice":
                    return (
                      <List items={media().voice} empty={empty("voice notes")}>
                        {(it) => (
                          <div class="media-row" onContextMenu={(e) => openContextMenu(e, mediaMenuItems(it.mediaUrl, it.body || "voice message.ogg", "audio"))}>
                            <span class="media-row-icon"><Icon name="voice" /></span>
                            <span class="media-row-main">
                              <span class="media-row-title">{who(it)} · {day(it.ts)}</span>
                              <audio controls preload="none" src={it.mediaUrl ?? ""} />
                            </span>
                          </div>
                        )}
                      </List>
                    );
                  case "other":
                    return (
                      <List items={media().other} empty={empty("files")}>
                        {(it) => (
                          <button
                            class="media-row"
                            title={`Open ${it.body}`}
                            onClick={() => it.mediaUrl && void openMedia(it.mediaUrl, it.body)}
                            onContextMenu={(e) => openContextMenu(e, mediaMenuItems(it.mediaUrl, it.body, "file"))}
                          >
                            <span class="media-row-icon"><Icon name="file" /></span>
                            <span class="media-row-main">
                              <span class="media-row-title">{it.body}</span>
                              <span class="media-row-sub">{it.mime ?? "file"}</span>
                            </span>
                            <span class="media-row-meta">{who(it)}<br />{day(it.ts)}</span>
                          </button>
                        )}
                      </List>
                    );
                }
              })()}
            </div>
          )}
        </Show>

        <div class="media-foot">
          <Show when={props.canLoadOlder} fallback={<span class="muted">That's everything in this chat.</span>}>
            <Show
              when={loading()}
              fallback={<button class="link" onClick={loadOlder}>Look further back</button>}
            >
              <span class="muted loading-note inline"><span class="sync-spinner" aria-hidden="true" />Looking further back…</span>
              <button class="link" onClick={loadOlder}>Stop</button>
            </Show>
          </Show>
        </div>
      </div>

    </div>
  );
}

function Grid<T>(props: { items: T[]; empty: JSX.Element; children: (it: T) => JSX.Element }) {
  return (
    <div class="media-grid">
      <For each={props.items} fallback={props.empty}>
        {(it, i) => <div class="media-cell" style={{ "animation-delay": `${Math.min(i() * 18, 240)}ms` }}>{props.children(it)}</div>}
      </For>
    </div>
  );
}

function List<T>(props: { items: T[]; empty: JSX.Element; children: (it: T) => JSX.Element }) {
  return (
    <div class="media-list">
      <For each={props.items} fallback={props.empty}>
        {(it, i) => <div class="media-cell" style={{ "animation-delay": `${Math.min(i() * 18, 240)}ms` }}>{props.children(it)}</div>}
      </For>
    </div>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * A picture or video in a tile: a shimmering skeleton until the media is
 * loaded and decoded, then the finished picture fades in over it, together with
 * the rest of its batch (see reveal.ts).
 */
function Thumb(props: {
  revealer: ReturnType<typeof createRevealer>;
  src: string;
  alt: string;
  video?: boolean;
}) {
  const [shown, setShown] = createSignal(false);
  let el!: HTMLImageElement | HTMLVideoElement;
  const ready = props.revealer.register(() => {
    setShown(true);
    play(
      el,
      [
        { opacity: 0 },
        { opacity: 1 },
      ],
      { duration: duration.tile, easing: "ease-out" },
    );
  });
  async function onLoad() {
    // Decode before revealing, so the first frame isn't a half-drawn image.
    if (el instanceof HTMLImageElement) await el.decode().catch(() => {});
    ready();
  }
  return (
    <>
      <span class="skeleton" classList={{ done: shown() }} aria-hidden="true" />
      {props.video ? (
        <video
          ref={(v) => (el = v)}
          classList={{ pending: !shown() }}
          src={props.src}
          preload="metadata"
          muted
          tabIndex={-1}
          onLoadedData={ready}
          onError={ready}
        />
      ) : (
        <img
          ref={(i) => (el = i)}
          classList={{ pending: !shown() }}
          src={props.src}
          alt={props.alt}
          onLoad={onLoad}
          onError={ready}
        />
      )}
    </>
  );
}

/** Who sent it: their avatar, or a coloured initial (as in the sidebar). */
function SenderFace(props: { item: Item; avatar?: string | null }) {
  const [failed, setFailed] = createSignal(false);
  const name = () => who(props.item).replace(/^@/, "");
  return (
    <span
      class="media-row-face"
      title={who(props.item)}
      style={{ "--face": accentFromId(props.item.sender) }}
    >
      <Show when={props.avatar && !failed()} fallback={Array.from(name().trim() || "?")[0].toUpperCase()}>
        <img src={props.avatar!} alt="" draggable={false} loading="lazy" onError={() => setFailed(true)} />
      </Show>
    </span>
  );
}
