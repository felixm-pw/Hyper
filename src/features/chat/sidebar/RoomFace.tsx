// A contact's "face": their rounded-square avatar plus the blurred glow made
// from it. Shared by the sidebar rows and the chat header so they match.

import PhoneBack from "@/app/PhoneBack";
import { createEffect, createSignal, Show, type JSX } from "solid-js";
import type { Room } from "@/types";
import { accentFromId } from "@/styles/accent";
import Typing from "@/features/chat/messages/Typing";

/** Tracks whether the room's avatar actually loads (falls back if not). */
export function createAvatar(room: () => Room) {
  const [ok, setOk] = createSignal(true);
  createEffect(() => {
    void room().avatar;
    setOk(true);
  });
  return {
    has: () => !!room().avatar && ok(),
    fail: () => setOk(false),
  };
}

/** Colour used when there's no avatar (from the user ID). */
export const fallbackColor = (room: Room) => accentFromId(room.userId ?? room.id);

/** The avatar stretched across the parent and blurred, or a colour wash. */
export function Backdrop(props: { room: Room; has: boolean }) {
  return (
    <span class="room-bg" classList={{ solid: !props.has }} aria-hidden="true">
      <Show when={props.has}>
        <img src={props.room.avatar!} alt="" draggable={false} loading="lazy" />
      </Show>
    </span>
  );
}

export function Avatar(props: { room: Room; has: boolean; onError: () => void }) {
  return (
    <span class="avatar" classList={{ pic: props.has }}>
      <Show when={props.has} fallback={initial(props.room.name)}>
        <img src={props.room.avatar!} alt="" draggable={false} loading="lazy" onError={props.onError} />
      </Show>
    </span>
  );
}

/** Just the avatar (with its colour fallback), sized by where it goes. */
export function Face(props: { room: Room }) {
  const face = createAvatar(() => props.room);
  return (
    <span class="face" style={{ "--c": fallbackColor(props.room) }}>
      <Avatar room={props.room} has={face.has()} onError={face.fail} />
    </span>
  );
}

function initial(name: string) {
  const ch = name.replace(/^[@#!]/, "").trim();
  return ch ? Array.from(ch)[0].toUpperCase() : "?";
}

/** Chat header: same glow as the contact's sidebar row, with their avatar. */
export function RoomHeader(props: { room: Room; actions?: JSX.Element; typing?: string[] }) {
  const avatar = createAvatar(() => props.room);
  return (
    <header class="room-header" style={{ "--c": fallbackColor(props.room) }}>
      <Backdrop room={props.room} has={avatar.has()} />
      <PhoneBack />
      <Avatar room={props.room} has={avatar.has()} onError={avatar.fail} />
      <span class="room-name">
        <span class="room-name-text">{props.room.name}</span>
        <Typing names={props.typing ?? []} />
      </span>
      <span class="room-actions">{props.actions}</span>
    </header>
  );
}
