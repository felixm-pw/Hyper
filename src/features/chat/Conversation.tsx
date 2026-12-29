import { createSignal, For, Show } from "solid-js";
import { api, openUrl } from "@/platform";
import type { Emoji, Item, Room } from "@/types";
import { errorText } from "@/utils/errorText";
import Icon from "@/components/icons/Icon";
import SearchPanel from "./SearchPanel";
import { reducedMotion } from "@/motion";
import { phone } from "@/app/phone";
import Composer from "./composer/Composer";
import Message, { continues, DayDivider, startsDay } from "./messages/Message";
import type { createRoomDrafts } from "./composer/roomDrafts";
import type { createTimeline } from "./timeline/createTimeline";
import type { createReadReceipts } from "./timeline/readReceipts";

// Owned by Chat so temporarily visiting settings preserves the reply or edit.
export function createMessageActions() {
  // The message being edited (in place, in its bubble), if any.
  const [editing, setEditing] = createSignal<Item | null>(null);
  // The message you're replying to (the composer shows it above the box).
  const [replying, setReplying] = createSignal<Item | null>(null);
  function reset() {
    setEditing(null);
    setReplying(null);
  }
  return { editing, setEditing, replying, setReplying, reset };
}

interface ConversationProps {
  search: "open" | "closing" | null;
  closeSearch: () => void;
  searchGone: () => void;
  room: Room;
  userId: string;
  emojis: Emoji[];
  timeline: ReturnType<typeof createTimeline>;
  receipts: ReturnType<typeof createReadReceipts>;
  drafts: ReturnType<typeof createRoomDrafts>;
  actions: ReturnType<typeof createMessageActions>;
  error: string | null;
  setError: (message: string | null) => void;
}

export default function Conversation(props: ConversationProps) {
  const { timeline, setError } = props;
  const { items, sticky, olderLoader, atStart, older } = timeline;
  const { seenBy, readerName, markRead } = props.receipts;
  const { editing, setEditing, replying, setReplying } = props.actions;
  let focusComposer: (() => void) | undefined;
  let scroller: HTMLDivElement | undefined;

  /** Scroll to a message (a reply's original) and flash it; say so if it's
   *  further back than what's loaded. */
  function jumpTo(target: string) {
    const it = items.find((i) => i.target === target);
    revealMessage(it);
  }
  function revealMessage(it?: Item) {
    const el = it && scroller?.querySelector<HTMLElement>(`[data-id="${CSS.escape(it.id)}"]`);
    if (!el) return setError("The original message is further back in the chat: scroll up to load it.");
    el.scrollIntoView({ block: "center", behavior: reducedMotion() ? "instant" : "smooth" });
    scroller?.querySelector(".msg.flash")?.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  }
  const lastEditable = () => {
    for (let i = items.length - 1; i >= 0; i--) if (items[i].editable) return items[i];
  };

  // Links inside messages open in the system browser, never inside the app.
  function onTimelineClick(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest("a");
    if (!a || a.hasAttribute("download")) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(a.href)) openUrl(a.href);
  }

  return (
    <>
      <div
        class="timeline"
        ref={(el) => {
          scroller = el;
          sticky.scrollRef(el);
          olderLoader.ref(el);
        }}
        onScroll={() => {
          sticky.onScroll();
          olderLoader.check();
          markRead();
        }}
        onClick={onTimelineClick}
      >
        <div class="timeline-content" ref={sticky.contentRef}>
          <Show
            when={!atStart()}
            fallback={<p class="older muted">This is the start of your conversation.</p>}
          >
            <Show
              when={!olderLoader.loading()}
              fallback={<p class="older muted">Loading older messages…</p>}
            >
              <button class="link older" onClick={() => older()}>Load older messages</button>
            </Show>
          </Show>
          <For each={items}>
            {(item, i) => (
              <>
                <Show when={startsDay(items[i() - 1], item)}>
                  <DayDivider ts={item.ts} />
                </Show>
                <Message
                  item={item}
                  me={props.userId}
                  animate={timeline.shouldAnimate(item)}
                  grouped={continues(items[i() - 1], item)}
                  followed={continues(item, items[i() + 1])}
                  seen={seenBy(item)}
                  avatarOf={(u) => (u === props.room.userId ? props.room.avatar : undefined)}
                  onDelete={(it) => {
                    if (editing()?.id === it.id) setEditing(null);
                    it.target && api.deleteMessage(props.room.id, it.target).catch((e) => setError(errorText(e)));
                  }}
                  onEdit={setEditing}
                  onReact={(it, c) => {
                    if (!it.target) return;
                    api.toggleReaction(props.room.id, it.target, c.key, c.shortcode).catch((e) => setError(errorText(e)));
                  }}
                  onReply={(it) => {
                    setEditing(null);
                    setReplying(it);
                    focusComposer?.();
                  }}
                  onJumpTo={jumpTo}
                  onError={setError}
                  emojis={props.emojis}
                  nameOf={(u) => (u === props.userId ? "You" : readerName(u))}
                  editing={editing()?.id === item.id}
                  onEditDone={(it, text) => {
                    setEditing(null);
                    if (!phone()) focusComposer?.();
                    if (text === null || !it.target) return;
                    const body = text.trim();
                    if (!body) {
                      // Nothing left of it: that's deleting it. A picture stays, with its caption.
                      if (it.caption == null) api.deleteMessage(props.room.id, it.target).catch((e) => setError(errorText(e)));
                      return;
                    }
                    if (body === (it.caption ?? it.body).trim()) return;
                    api.editMessage(props.room.id, it.target, body, it.caption != null).catch((e) => setError(errorText(e)));
                  }}
                />
              </>
            )}
          </For>
        </div>
      </div>
      <div class="latest-anchor">
        <button class="jump-latest" onClick={() => {
          if (!scroller) return;
          scroller.scrollTo({ top: scroller.scrollHeight, behavior: reducedMotion() ? "instant" : "smooth" });
        }}>
          <Icon name="arrowDown" /> Jump to latest
        </button>
      </div>
      <Show when={props.search}>
        <SearchPanel
          open={props.search === "open"}
          onClose={props.closeSearch}
          onGone={props.searchGone}
          items={items}
          canLoadOlder={!atStart()}
          loadOlder={older}
          onSelect={revealMessage}
        />
      </Show>
      <Show when={props.error}>
        <p class="error pad">{props.error}</p>
      </Show>
      <Composer
        drafts={props.drafts}
        roomId={props.room.id}
        emojis={props.emojis}
        onError={setError}
        onEdit={setEditing}
        lastEditable={lastEditable}
        focusHandle={(f) => (focusComposer = f)}
        replyTo={replying()}
        onCancelReply={() => setReplying(null)}
      />
    </>
  );
}
