// "New chat", from the rail's pinned button: find someone and start a direct
// chat with them (or open the one you already have). Matrix has no friends
// list, only chats, so that's what this is.
//
// Type their username. Just "alice" means @alice on your own homeserver;
// someone elsewhere is "@alice:example.org". Their profile shows as you type.

import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { errorText } from "@/utils/errorText";
import type { Room, UserPreview } from "@/types";
import Icon from "@/components/icons/Icon";
import { createDialogExit } from "@/motion";
import { Avatar, createAvatar, fallbackColor } from "@/features/chat/sidebar/RoomFace";

const LOOKUP_DELAY = 350;
/** A full Matrix ID: @name:server. */
const MXID = /^@[^:\s]+:[^\s]+\.[^\s]+$|^@[^:\s]+:localhost(:\d+)?$/;

export default function NewChat(props: {
  open: boolean;
  onClose: () => void;
  /** Your homeserver ("matrix.org"): a bare username is looked up there. */
  myServer: string;
  lookup: (userId: string) => Promise<UserPreview>;
  /** Open (or create) the DM and go to it; rejects with a message to show. */
  start: (user: UserPreview) => Promise<void>;
}) {
  const fx = createDialogExit();
  createEffect(on(() => props.open, (open) => fx.set(open)));

  const [text, setText] = createSignal("");
  const [found, setFound] = createSignal<UserPreview | null>(null);
  const [looking, setLooking] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  createEffect(
    on(
      () => props.open,
      (open) => {
        if (!open) return;
        setText("");
        setFound(null);
        setError(null);
        setBusy(false);
      },
    ),
  );

  /** What they typed, as a full Matrix ID. */
  const id = () => {
    let t = text().trim();
    if (!t) return "";
    if (!t.startsWith("@")) t = `@${t}`;
    if (!t.includes(":")) t = `${t}:${props.myServer}`;
    return t;
  };

  // Look them up once typing pauses; a stale answer is dropped.
  let timer: number | undefined;
  let asked = 0;
  createEffect(
    on(
      id,
      (uid) => {
        clearTimeout(timer);
        setError(null);
        setFound(null);
        if (!MXID.test(uid)) return setLooking(false);
        setLooking(true);
        const ticket = ++asked;
        timer = window.setTimeout(() => {
          props
            .lookup(uid)
            .then((u) => ticket === asked && setFound(u))
            .catch((e) => ticket === asked && setError(errorText(e)))
            .finally(() => ticket === asked && setLooking(false));
        }, LOOKUP_DELAY);
      },
      { defer: true },
    ),
  );
  onCleanup(() => clearTimeout(timer));

  const close = () => !busy() && props.onClose();
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !props.open) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  window.addEventListener("keydown", onKey, true);
  onCleanup(() => window.removeEventListener("keydown", onKey, true));

  async function submit(e: Event) {
    e.preventDefault();
    const user = found();
    if (!user || busy()) return;
    setBusy(true);
    setError(null);
    try {
      await props.start(user);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const hint = () => {
    if (looking()) return `Looking for ${id()}…`;
    if (found()) return "";
    if (text().trim() && !MXID.test(id())) return "Keep going: name, or @name:server";
    return "";
  };

  return (
    <Show when={fx.shown()}>
      <div class="modal-backdrop dlg-backdrop" classList={{ closing: fx.closing() }} onClick={(e) => e.target === e.currentTarget && close()}>
        <div class="modal dlg new-chat" ref={fx.ref} role="dialog" aria-label="New chat">
          <button class="icon dlg-close" title="Close (Esc)" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
          <form class="dlg-step" onSubmit={submit}>
            <h2>New chat</h2>
            <label class="dlg-label" for="new-chat-id">Username</label>
            <input
              id="new-chat-id"
              class="dlg-input"
              placeholder={`name, or @name:server`}
              autocomplete="off"
              spellcheck={false}
              value={text()}
              disabled={busy()}
              ref={(el) => queueMicrotask(() => el.focus())}
              onInput={(e) => setText(e.currentTarget.value)}
            />
            <div class="new-chat-result" aria-live="polite">
              <Show when={found()} keyed>
                {(u) => <PersonCard user={u} />}
              </Show>
              <Show when={!found() && !error() && hint()}>
                <p class="dlg-note muted">{hint()}</p>
              </Show>
              <Show when={error()}>
                <p class="dlg-error">{error()}</p>
              </Show>
            </div>
            <div class="actions">
              <button type="button" class="link" disabled={busy()} onClick={close}>Cancel</button>
              <button type="submit" class="primary" disabled={!found() || busy()}>
                {busy() ? "Starting…" : found()?.existingRoom ? "Open chat" : "Start chat"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Show>
  );
}

/** Who you found: their picture, name and ID (and whether you already chat). */
function PersonCard(props: { user: UserPreview }) {
  const room = (): Room => ({
    id: props.user.userId,
    userId: props.user.userId,
    name: props.user.displayName ?? props.user.userId,
    avatar: props.user.avatar,
  });
  const face = createAvatar(room);
  return (
    <div class="new-chat-card" style={{ "--c": fallbackColor(room()) }}>
      <Avatar room={room()} has={face.has()} onError={face.fail} />
      <div class="new-chat-who">
        <strong>{room().name}</strong>
        <span class="muted">{props.user.userId}</span>
      </div>
      <Show when={props.user.existingRoom}>
        <span class="new-chat-badge">You have a chat</span>
      </Show>
    </div>
  );
}
