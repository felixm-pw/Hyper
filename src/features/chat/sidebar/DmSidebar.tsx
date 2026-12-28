// The sidebar outside a server: search, New chat and Invites, then your chats.

import { createSignal, Show, type ComponentProps } from "solid-js";
import type { Room } from "@/types";
import Icon from "@/components/icons/Icon";
import { openContextMenu, type MenuItem } from "@/components/overlays/ContextMenu";
import RoomList from "@/features/chat/sidebar/RoomList";

const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** Chats whose name or username has `query` in it. The server part of an ID
 *  only counts once you type its colon: "m" isn't everyone on matrix.org. */
export function matchChats(rooms: Room[], query: string): Room[] {
  const q = plain(query.trim());
  const id = (r: Room) => plain((q.includes(":") ? r.userId : r.userId?.split(":")[0]) ?? "");
  return rooms.filter((r) => plain(r.name).includes(q) || id(r).includes(q));
}

export default function DmSidebar(
  props: ComponentProps<typeof RoomList> & {
    /** Every chat, hidden ones too: search finds them all. */
    all: Room[];
    onNewChat: () => void;
    /** The invites pane: open, how many are waiting, toggle. */
    invites: { open: boolean; count: number; onToggle: () => void; menu?: () => MenuItem[] };
  },
) {
  const [query, setQuery] = createSignal("");
  const searching = () => query().trim() !== "";
  const found = () => (searching() ? matchChats(props.all, query()) : props.rooms);
  const select = (room: Room) => {
    setQuery("");
    props.onSelect(room);
  };
  return (
    <div class="dm-side">
      <div class="dm-top">
        <div class="dm-search">
          <Icon name="search" />
          <input
            type="text"
            placeholder="Search chats"
            aria-label="Search chats by name"
            spellcheck={false}
            autocomplete="off"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (e.key === "Enter" && searching() && found().length) {
                e.preventDefault();
                select(found()[0]);
              } else if (e.key === "Escape" && query()) {
                e.preventDefault(); // clear it, don't also close the chat
                e.stopPropagation();
                setQuery("");
              }
            }}
          />
          <Show when={query()}>
            <button class="dm-search-clear" title="Clear" aria-label="Clear search" onClick={() => setQuery("")}>
              <Icon name="close" />
            </button>
          </Show>
        </div>
        <button class="dm-row" onClick={props.onNewChat}>
          <Icon name="chatNew" />
          <span>New chat</span>
        </button>
        <button
          class="dm-row dm-invites"
          classList={{ active: props.invites.open }}
          aria-pressed={props.invites.open}
          onClick={props.invites.onToggle}
          onContextMenu={(e) => props.invites.menu && openContextMenu(e, props.invites.menu())}
        >
          <Icon name="mail" />
          <span>Invites</span>
          <Show when={props.invites.count}>
            <span class="channel-badge">{props.invites.count > 99 ? "99+" : props.invites.count}</span>
          </Show>
        </button>
      </div>
      <h2 class="dm-label">{searching() ? "Results" : "Direct messages"}</h2>
      <RoomList
        rooms={found()}
        currentId={props.currentId}
        onSelect={select}
        menu={props.menu}
        listMenu={props.listMenu}
        empty={
          <Show when={searching()} fallback={props.empty}>
            <p class="dm-none">No chats called “{query().trim()}”</p>
          </Show>
        }
      />
    </div>
  );
}
