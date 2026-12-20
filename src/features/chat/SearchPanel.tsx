import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import { createPanelMotion, reducedMotion } from "@/motion";
import type { Item } from "@/types";
import { onClickOutside } from "@/utils/clickOutside";
import "./search.css";

const PAGE = 50;
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function searchableText(item: Item) {
  if (item.kind === "deleted" || item.kind === "utd") return "";
  if (item.caption) return item.caption;
  if (!["text", "emote", "notice"].includes(item.kind)) return "";
  return item.replyTo ? item.body.replace(/^(> .*\n)+\n?/, "") : item.body;
}

export default function SearchPanel(props: {
  open: boolean;
  onClose: () => void;
  onGone: () => void;
  items: Item[];
  canLoadOlder: boolean;
  loadOlder: () => Promise<void>;
  onSelect: (item: Item) => void;
}) {
  let panel!: HTMLDivElement;
  let input!: HTMLInputElement;
  let list!: HTMLDivElement;
  const [query, setQuery] = createSignal("");
  const [pending, setPending] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  const [limit, setLimit] = createSignal(PAGE);
  let timer: ReturnType<typeof setTimeout>;

  createPanelMotion(() => panel, props);
  onClickOutside(() => [panel], props.onClose, "[data-search-toggle]");
  createEffect(() => {
    if (props.open) input.focus({ preventScroll: true });
  });
  const escape = (e: KeyboardEvent) => {
    if (e.key === "Escape" && props.open && !e.isComposing) {
      e.preventDefault();
      props.onClose();
    }
  };
  window.addEventListener("keydown", escape);
  onCleanup(() => {
    window.removeEventListener("keydown", escape);
    clearTimeout(timer);
  });

  // Fade out the previous list while typing, then scan only once per pause.
  function update() {
    clearTimeout(timer);
    setPending(true);
    timer = setTimeout(applyQuery, reducedMotion() ? 0 : 120);
  }

  function applyQuery() {
    clearTimeout(timer);
    setLimit(PAGE);
    setQuery(input.value.trim());
    list.scrollTop = 0;
    setPending(false);
  }

  const matches = createMemo(() => {
    const results: { item: Item; text: string; start: number; end: number }[] = [];
    if (!query()) return results;
    const pattern = new RegExp(query().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
    for (let i = props.items.length - 1; i >= 0; i--) {
      const item = props.items[i];
      const text = searchableText(item);
      const hit = pattern.exec(text);
      if (hit) results.push({ item, text, start: hit.index, end: hit.index + hit[0].length });
    }
    return results;
  });

  async function older() {
    if (loading()) return;
    setLoading(true);
    try {
      await props.loadOlder();
    } finally {
      setLoading(false);
    }
  }

  function select(item: Item) {
    props.onClose();
    props.onSelect(item);
  }

  return (
    <div ref={panel} class="media-panel chat-search" role="dialog" aria-label="Search messages" inert={!props.open}>
      <header class="media-head">
        <span class="media-title">Search messages</span>
        <button class="icon small" aria-label="Close search" onClick={props.onClose}><Icon name="close" /></button>
      </header>
      <input ref={input} type="search" placeholder="Search this chat" aria-label="Search this chat"
        onInput={update} onKeyDown={(e) => {
          if (e.key !== "Enter" || e.isComposing) return;
          e.preventDefault();
          if (pending()) applyQuery();
          if (matches().length) select(matches()[0].item);
        }} />
      <div ref={list} class="media-body search-results" classList={{ pending: pending() }} inert={pending()}>
        <p role="status" class="muted">
          {!query() ? "Search messages and captions in this chat."
            : (matches().length ? matches().length + (matches().length === 1 ? " match" : " matches") : "No matches")
              + (props.canLoadOlder ? " in loaded messages" : " in this chat")}
        </p>
        <For each={matches().slice(0, limit())}>
          {({ item, text, start, end }) => (
            <button class="search-hit" onClick={() => select(item)}>
              <span><strong>{item.senderName || item.sender}</strong><time>{date.format(item.ts)}</time></span>
              {start > 38 && "…"}{text.slice(Math.max(0, start - 38), start)}
              <mark>{text.slice(start, end)}</mark>
              {text.slice(end, end + 90)}{text.length > end + 90 && "…"}
            </button>
          )}
        </For>
        <Show when={query()}>
          <Show when={matches().length > limit()} fallback={
            <Show when={props.canLoadOlder}>
              <button class="link older" disabled={loading()} onClick={older}>
                {loading() ? "Searching…" : "Search older messages"}
              </button>
            </Show>
          }>
            <button class="link older" onClick={() => setLimit(limit() + PAGE)}>Show more results</button>
          </Show>
        </Show>
      </div>
    </div>
  );
}
