// The Notifications page: the bell at the foot of the server rail slides it
// into the main pane like a chat (paneSwap.ts; Esc goes back, as from a chat).
// For now it holds your invites (to chats and servers), each with Accept and Decline.

import { createSignal, For, Show } from "solid-js";
import { errorText } from "@/utils/errorText";
import type { Invite, Room } from "@/types";
import Icon from "@/components/icons/Icon";
import { Avatar, createAvatar, fallbackColor } from "@/features/chat/sidebar/RoomFace";

export default function Notifications(props: {
  invites: Invite[];
  /** Join it (then the app takes you there). */
  onAccept: (invite: Invite) => Promise<void>;
  onDecline: (invite: Invite) => Promise<void>;
}) {
  // Laid out like a settings page (its header, column and joined-row cards),
  // a section per kind of invite.
  const groups = () =>
    (
      [
        ["dm", "Direct messages"],
        ["group", "Group chats"],
        ["server", "Servers"],
      ] as const
    )
      .map(([kind, title]) => ({ title, list: props.invites.filter((i) => i.kind === kind) }))
      .filter((g) => g.list.length > 0);
  return (
    <div class="settings-view notifications-page">
      <header class="settings-head">
        <span class="settings-head-icon"><Icon name="bell" /></span>
        <h2>Notifications</h2>
        <Show when={props.invites.length > 0}>
          <span class="notifications-count">{props.invites.length}</span>
        </Show>
      </header>
      <div class="settings-body">
        <Show
          when={props.invites.length > 0}
          fallback={
            <section class="settings-section">
              <h3>Invites</h3>
              <div class="settings-row notifications-empty">
                <span class="notifications-empty-icon"><Icon name="bell" /></span>
                <span class="notifications-empty-text">
                  <strong>You're all caught up</strong>
                  <span class="settings-item-hint">Invites to chats and servers show up here.</span>
                </span>
              </div>
            </section>
          }
        >
          <For each={groups()}>
            {(g) => (
              <section class="settings-section">
                <h3>
                  {g.title} · {g.list.length}
                </h3>
                <For each={g.list}>
                  {(inv) => <InviteRow invite={inv} onAccept={props.onAccept} onDecline={props.onDecline} />}
                </For>
              </section>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}

function InviteRow(props: {
  invite: Invite;
  onAccept: (invite: Invite) => Promise<void>;
  onDecline: (invite: Invite) => Promise<void>;
}) {
  const room = (): Room => ({
    id: props.invite.roomId,
    name: props.invite.name,
    avatar: props.invite.avatar,
    userId: props.invite.kind === "dm" ? props.invite.inviterId : undefined,
    group: props.invite.kind !== "dm",
  });
  const face = createAvatar(room);
  const [busy, setBusy] = createSignal<"accept" | "decline" | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const run = async (what: "accept" | "decline") => {
    if (busy()) return;
    setBusy(what);
    setError(null);
    try {
      await (what === "accept" ? props.onAccept : props.onDecline)(props.invite);
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  };
  const inviter = () => props.invite.inviterName || props.invite.inviterId.replace(/^@/, "").split(":")[0];
  const what = () =>
    ({
      dm: "wants to chat",
      group: "invited you to a group chat",
      server: "invited you to a server",
    })[props.invite.kind];
  return (
    <div class="settings-row invite" classList={{ busy: !!busy() }} style={{ "--c": fallbackColor(room()) }}>
      <span classList={{ "invite-face": true, server: props.invite.kind === "server" }}>
        <Avatar room={room()} has={face.has()} onError={face.fail} />
      </span>
      <div class="invite-who">
        <strong class="invite-name">{props.invite.name}</strong>
        <span class="invite-what">
          <Show when={props.invite.kind !== "dm"} fallback={<>{what()}</>}>
            <b>{inviter()}</b> {what()}
          </Show>
          <Show when={props.invite.at}>{(at) => <> · {ago(at())}</>}</Show>
        </span>
        <Show when={props.invite.kind !== "dm" && (props.invite.members > 0 || props.invite.topic)}>
          <span class="invite-meta">
            <Show when={props.invite.members > 0}>
              {props.invite.members} {props.invite.members === 1 ? "member" : "members"}
            </Show>
            <Show when={props.invite.members > 0 && props.invite.topic}> · </Show>
            {props.invite.topic}
          </span>
        </Show>
        <Show when={error()}>
          <span class="invite-error">{error()}</span>
        </Show>
      </div>
      <div class="invite-actions">
        <button class="invite-decline" disabled={!!busy()} onClick={() => void run("decline")}>
          {busy() === "decline" ? "Declining…" : "Decline"}
        </button>
        <button class="primary invite-accept" disabled={!!busy()} onClick={() => void run("accept")}>
          {busy() === "accept" ? "Joining…" : props.invite.kind === "server" ? "Join" : "Accept"}
        </button>
      </div>
    </div>
  );
}

/** "just now", "5m ago", "3h ago", "2d ago", then the date. */
function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}
