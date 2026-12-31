// Contact list. Each row's background is the contact's own avatar, stretched
// across the row and heavily blurred into a soft glow of their colours. A
// bright frame glides over the active row.
//
// Most recently active first (activity.ts has the order). When a chat jumps
// up (a new message), it fades out where it was, the rows it passes slide
// down to make room, and it fades back in at its new place.

import { createEffect, createMemo, For, on, onCleanup, Show, untrack, type JSX } from "solid-js";
import type { Room } from "@/types";
import { openContextMenu, type MenuItem } from "@/components/overlays/ContextMenu";
import Icon from "@/components/icons/Icon";
import { isMuted } from "@/features/notifications/notifyModes";
import { askOnline, CHIPS, online } from "@/features/chat/sidebar/chips";
import { duration, EASE, reducedMotion } from "@/motion";

/** The whole reorder; the parts below are shares of it. */
import { Avatar, Backdrop, createAvatar, fallbackColor } from "@/features/chat/sidebar/RoomFace";

export default function RoomList(props: {
  rooms: Room[];
  currentId: string | undefined;
  onSelect: (room: Room) => void;
  empty?: JSX.Element;
  /** Right-click menu for a row. */
  menu?: (room: Room) => MenuItem[];
  /** Right-click menu for the list itself (the space below the rows). */
  listMenu?: () => MenuItem[];
}) {
  let nav!: HTMLElement;
  let indicator!: HTMLDivElement;
  let shown = false;
  // Rows can still be settling when the list (re)appears, e.g. coming back
  // from a server: follow the active row's size so the frame never sticks
  // at a size it had for a moment.
  let watched: HTMLElement | null = null;
  const resize = new ResizeObserver(() => place(props.currentId));
  onCleanup(() => resize.disconnect());

  const order = () => props.rooms.map((r) => r.id).join("\n");
  createEffect(() => {
    const id = props.currentId;
    void order(); // re-measure when the list changes
    requestAnimationFrame(() => place(id));
  });

  // ---- reordering. Where each row was is worked out from the old order and
  // the rows' sizes now (they don't change by moving; rows only reach their
  // real height once drawn, so positions noted earlier could be off).
  const moving = new WeakMap<Element, Animation>();
  const rows = () => [...nav.querySelectorAll<HTMLElement>("[data-room]")];
  createEffect(
    on(
      () => props.rooms.map((r) => r.id),
      (now, was) => {
        if (!was || reducedMotion() || (now.length === was.length && now.every((id, i) => id === was[i]))) return;
        const els = rows();
        if (!els.length) return;
        const byId = new Map(els.map((el) => [el.dataset.room!, el]));
        const tops = new Map(els.map((el) => [el.dataset.room!, el.offsetTop]));
        const gap = parseFloat(getComputedStyle(nav).rowGap) || 0;
        const typical = els[0].offsetHeight;
        const before = new Map<string, number>();
        let y = Math.min(...tops.values());
        for (const id of was) {
          before.set(id, y);
          y += (byId.get(id)?.offsetHeight ?? typical) + gap;
        }
        const faded = new Map<HTMLElement, number>();
        const oldIndex = new Map(was.map((id, i) => [id, i]));
        const newIndex = new Map(now.map((id, i) => [id, i]));
        // Read in-flight transforms before cancelling any moves.
        for (const el of els) {
          const move = moving.get(el);
          if (move?.playState !== "running") continue;
          const id = el.dataset.room!;
          const y = before.get(id);
          const style = getComputedStyle(el);
          faded.set(el, Number(style.opacity));
          const transform = style.transform;
          if (y !== undefined && transform !== "none")
            before.set(id, y + new DOMMatrixReadOnly(transform).m42);
        }
        const grew = now.length >= was.length; // a chat went away: just slide
        for (const el of els) {
          const id = el.dataset.room!;
          const from = before.get(id);
          const to = tops.get(id)!;
          if (from === undefined) continue;
          moving.get(el)?.cancel();
          if (from === to && !faded.has(el)) continue;
          const dy = from - to;
          const jumped = grew && dy > 0 && newIndex.get(id)! < oldIndex.get(id)!;
          const anim = faded.has(el)
            ? el.animate(
                [{ transform: `translateY(${dy}px)`, opacity: faded.get(el) }, { transform: "none", opacity: 1 }],
                { duration: duration.reorder * 0.72, easing: EASE.outQuint },
              )
            : jumped
            ? // out where it was, then in at its new place once the others moved
              el.animate(
                [
                  { transform: `translateY(${dy}px)`, opacity: 1, offset: 0, easing: "ease-in" },
                  { transform: `translateY(${dy}px) scale(0.97)`, opacity: 0, offset: 0.3, easing: "step-end" },
                  { transform: "translateY(-6px) scale(0.97)", opacity: 0, offset: 0.62, easing: EASE.outQuint },
                  { transform: "none", opacity: 1, offset: 1 },
                ],
                { duration: duration.reorder },
              )
            : // make room: slide while it's out of sight
              el.animate(
                [
                  { transform: `translateY(${dy}px)`, offset: 0 },
                  { transform: `translateY(${dy}px)`, offset: 0.18, easing: EASE.reorder },
                  { transform: "none", offset: 0.72 },
                  { transform: "none", offset: 1 },
                ],
                { duration: duration.reorder },
              );
          moving.set(el, anim);
        }
      },
    ),
  );

  function place(id: string | undefined) {
    const el = id ? nav.querySelector<HTMLElement>(`[data-room="${CSS.escape(id)}"]`) : null;
    if (el !== watched) {
      if (watched) resize.unobserve(watched);
      if (el) resize.observe(el);
      watched = el;
    }
    if (!el) {
      indicator.style.opacity = "0";
      shown = false;
      return;
    }
    if (!shown) indicator.style.transition = "none"; // first time: appear in place
    indicator.style.transform = `translateY(${el.offsetTop}px)`;
    indicator.style.height = `${el.offsetHeight}px`;
    indicator.style.opacity = "1";
    if (!shown) {
      void indicator.offsetWidth;
      indicator.style.transition = "";
      shown = true;
    }
  }

  return (
    <nav
      class="room-list"
      classList={{ chips: CHIPS }}
      ref={nav}
      onContextMenu={(e) => {
        if (props.listMenu && !(e.target as Element).closest("[data-room]")) openContextMenu(e, props.listMenu());
      }}
    >
      <For each={props.rooms} fallback={props.empty}>
        {(room, i) => (
          <RoomRow
            room={room}
            index={i()}
            active={props.currentId === room.id}
            onSelect={() => props.onSelect(room)}
            onMenu={props.menu && ((e) => openContextMenu(e, props.menu!(room)))}
          />
        )}
      </For>
      <div class="room-indicator" ref={indicator} />
    </nav>
  );
}

const STATUS = { online: "Online", away: "Away", offline: "Offline" };

function RoomRow(props: {
  room: Room;
  index: number;
  active: boolean;
  onSelect: () => void;
  onMenu?: (e: MouseEvent) => void;
}) {
  const avatar = createAvatar(() => props.room);
  const status = () => (props.room.group ? undefined : online(props.room.userId));
  createEffect(() => !props.room.group && askOnline(props.room.userId));
  const unread = () => props.room.unread ?? 0;
  /** The last count there was: it keeps its number while it shrinks away. */
  const count = createMemo<number>((last) => unread() || last, 0);
  const delay = `${Math.min(untrack(() => props.index) * 25, 300)}ms`;
  return (
    <button
      class="room"
      data-room={props.room.id}
      classList={{
        active: props.active,
        // muting only silences a chat: new messages still count
        unread: unread() > 0,
        "notify-off": isMuted(props.room.id),
      }}
      style={{
        "--c": fallbackColor(props.room),
        "animation-delay": delay,
      }}
      // moving a row in the list re-inserts it, which would replay its entrance
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.style.animation = "none";
      }}
      onClick={props.onSelect}
      onContextMenu={(e) => props.onMenu?.(e)}
    >
      {/* blurred backdrop: the avatar itself, or a colour wash without one */}
      <Backdrop room={props.room} has={avatar.has()} />
      <Show when={CHIPS} fallback={<Avatar room={props.room} has={avatar.has()} onError={avatar.fail} />}>
        <span class="room-face" classList={{ known: !!status() }}>
          <Avatar room={props.room} has={avatar.has()} onError={avatar.fail} />
          <Show when={status()}>{(s) => <span class={`room-dot ${s()}`} role="img" aria-label={STATUS[s()]} title={STATUS[s()]} />}</Show>
        </span>
      </Show>
      <span class="room-name">{props.room.name}</span>
      <Show when={isMuted(props.room.id)}>
        <span class="room-muted" title="Muted"><Icon name="bellOff" /></span>
      </Show>
      <span
        class="room-unread"
        classList={{ shown: unread() > 0 && !props.active }}
        title={unread() ? `${unread()} unread ${unread() === 1 ? "message" : "messages"}` : undefined}
        aria-hidden={!unread() || props.active}
      >
        {count() > 99 ? "99+" : count()}
      </span>
    </button>
  );
}

/** The DM list with nothing in it (no chats yet, or all hidden): one big
 *  "Start a chat" button, and the way back to any hidden ones. */
export function EmptyChats(props: { hidden: number; onNewChat: () => void; onUnhide: () => void }) {
  return (
    <div class="empty-chats">
      <button class="empty-chats-start" onClick={props.onNewChat}>
        <Icon name="chatNew" />
        <span>Start a chat</span>
      </button>
      <Show when={props.hidden > 0}>
        <div class="empty-chats-or" role="separator">or</div>
        <button class="empty-chats-unhide" onClick={props.onUnhide}>
          <Icon name="eye" />
          <span>Unhide your {props.hidden === 1 ? "hidden chat" : `${props.hidden} hidden chats`}</span>
        </button>
      </Show>
    </div>
  );
}
