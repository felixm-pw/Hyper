// A chat's settings: the cog in its header. Slides in from the right over the
// chat, like the media panel (only one of the two is open at a time).
//
//   the chat's picture, name and topic (changeable if the room lets you)
//   who's in it, and adding people
//   leaving
//
// A one-to-one DM shows the other person instead of a name to change.
// A server (`server`) uses the same panel from the cog in its channel list:
// its picture, name, description and members; no leaving from here.

import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { errorText } from "@/utils/errorText";
import type { Member, Room, RoomDetails } from "@/types";
import CropEditor, { cropImage, type Crop } from "@/features/media/CropEditor";
import Icon from "@/components/icons/Icon";
import { createPanelMotion } from "@/motion";
import { onClickOutside } from "@/utils/clickOutside";
import { Avatar, Backdrop, createAvatar, fallbackColor } from "@/features/chat/sidebar/RoomFace";

const AVATAR_PX = 512;
/** A full Matrix ID: @name:server. */
const MXID = /^@[^:\s]+:\S+$/;

/** What the panel needs from the app (the playground passes fakes). */
export type RoomSettingsApi = {
  details: (roomId: string) => Promise<RoomDetails>;
  rename: (roomId: string, name: string) => Promise<void>;
  setTopic: (roomId: string, topic: string) => Promise<void>;
  setAvatar: (roomId: string, image: Blob) => Promise<string | null>;
  invite: (roomId: string, userId: string) => Promise<void>;
  leave: (roomId: string) => Promise<void>;
  /** Servers you own: shut it down (Matrix can't really delete a room). */
  deleteServer?: (serverId: string) => Promise<void>;
};

export default function RoomSettings(props: {
  room: Room;
  api: RoomSettingsApi;
  /** Your homeserver: "alice" in Add people means @alice on it. */
  myServer: string;
  me: string;
  /** Open (true), or sliding away: it calls onGone once it has left. */
  open: boolean;
  onClose: () => void;
  onGone: () => void;
  /** You left the chat (or deleted the server). */
  onLeft: () => void;
  /** It's a server's settings (the space), not a chat's. */
  server?: boolean;
  /** Its name, picture or description changed (to refresh lists). */
  onChanged?: () => void;
  /** People to suggest in Add people: the ones you have chats with, most recent first. */
  suggest?: Room[];
}) {
  let panel!: HTMLDivElement;
  const [details, setDetails] = createSignal<RoomDetails | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  async function load() {
    try {
      setDetails(await props.api.details(props.room.id));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }
  // Load now, and again when the chat changes underneath (renamed from
  // elsewhere, someone joined: the room list updates its name and count).
  createEffect(on(() => [props.room.id, props.room.name, props.room.avatar, props.room.members], () => void load()));

  /** One-to-one: the other person, shown instead of the chat's own settings. */
  const other = () => {
    const d = details();
    if (!d || props.room.group || !d.direct) return null;
    return d.members.find((m) => m.userId !== props.me) ?? null;
  };

  createPanelMotion(() => panel, props);
  const close = () => props.open && !cropping() && props.onClose();
  onClickOutside(() => [panel], close, "[data-room-settings-toggle], .crop-modal");
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) close();
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  // ---- name and topic: saved when you press Enter or click away
  const [name, setName] = createSignal("");
  const [topic, setTopic] = createSignal("");
  createEffect(() => {
    const d = details();
    if (!d) return;
    setName(d.name ?? "");
    setTopic(d.topic ?? "");
  });
  async function saveName() {
    const d = details();
    const n = name().trim();
    if (!d || n === (d.name ?? "")) return;
    setError(null);
    try {
      await props.api.rename(d.id, n);
      setDetails({ ...d, name: n, displayName: n || d.displayName });
      props.onChanged?.();
    } catch (e) {
      setError(`Couldn't rename it: ${errorText(e)}`);
      setName(d.name ?? "");
    }
  }
  async function saveTopic() {
    const d = details();
    const t = topic().trim();
    if (!d || t === (d.topic ?? "")) return;
    setError(null);
    try {
      await props.api.setTopic(d.id, t);
      setDetails({ ...d, topic: t });
      props.onChanged?.();
    } catch (e) {
      setError(`Couldn't change the description: ${errorText(e)}`);
      setTopic(d.topic ?? "");
    }
  }

  // ---- picture: choose, crop square, upload
  let fileInput!: HTMLInputElement;
  const [cropping, setCropping] = createSignal<string | null>(null);
  const [savingPicture, setSavingPicture] = createSignal(false);
  const doneCropping = () => {
    const url = cropping();
    if (url) URL.revokeObjectURL(url);
    setCropping(null);
  };
  onCleanup(doneCropping);
  function choose(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("That isn't a picture.");
    setError(null);
    doneCropping();
    setCropping(URL.createObjectURL(file));
  }
  async function savePicture(crop: Crop) {
    const src = cropping();
    const d = details();
    if (!src || !d) return;
    setSavingPicture(true);
    setError(null);
    try {
      const image = await cropImage(src, crop, AVATAR_PX);
      doneCropping();
      const avatar = await props.api.setAvatar(d.id, image);
      setDetails({ ...d, avatar });
      props.onChanged?.();
    } catch (e) {
      setError(`Couldn't change the picture: ${errorText(e)}`);
    } finally {
      setSavingPicture(false);
    }
  }

  // ---- adding people
  const [adding, setAdding] = createSignal(false);
  const [who, setWho] = createSignal("");
  const [inviting, setInviting] = createSignal(false);
  const fullId = () => {
    let t = who().trim();
    if (!t) return "";
    if (!t.startsWith("@")) t = `@${t}`;
    if (!t.includes(":")) t = `${t}:${props.myServer}`;
    return t;
  };
  // People from your chats who aren't here yet, narrowed by what you type.
  const suggestions = () => {
    const d = details();
    if (!d) return [];
    const here = new Set(d.members.map((m) => m.userId));
    const q = who().trim().replace(/^@/, "").toLowerCase();
    return (props.suggest ?? [])
      .filter((r) => r.userId && !here.has(r.userId) && r.userId !== props.me)
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.userId!.toLowerCase().includes(q))
      .slice(0, 5);
  };
  async function invite(e: Event, pick?: string) {
    e.preventDefault();
    const d = details();
    const id = pick ?? fullId();
    if (!d || !MXID.test(id) || inviting()) return;
    if (d.members.some((m) => m.userId === id)) return setError(`${id} is already here.`);
    setInviting(true);
    setError(null);
    try {
      await props.api.invite(d.id, id);
      setWho("");
      setAdding(false);
      await load();
    } catch (err) {
      setError(`Couldn't add ${id}: ${errorText(err)}`);
    } finally {
      setInviting(false);
    }
  }

  // ---- deleting a server you own: type its name to confirm
  const [deleteAsk, setDeleteAsk] = createSignal(false);
  const [deleteName, setDeleteName] = createSignal("");
  const [deleting, setDeleting] = createSignal(false);
  const serverName = () => details()?.displayName ?? props.room.name;
  const nameMatches = () => deleteName().trim().toLowerCase() === serverName().trim().toLowerCase();
  async function deleteServer(e: Event) {
    e.preventDefault();
    if (!nameMatches() || deleting() || !props.api.deleteServer) return;
    setDeleting(true);
    setError(null);
    try {
      await props.api.deleteServer(props.room.id);
      props.onLeft();
    } catch (err) {
      setError(`Couldn't delete the server: ${errorText(err)}`);
      setDeleting(false);
    }
  }

  // ---- leaving: asks again first
  const [confirmLeave, setConfirmLeave] = createSignal(false);
  const [leaving, setLeaving] = createSignal(false);
  async function leave() {
    if (!confirmLeave()) return setConfirmLeave(true);
    setLeaving(true);
    setError(null);
    try {
      await props.api.leave(props.room.id);
      props.onLeft();
    } catch (e) {
      setError(`Couldn't leave: ${errorText(e)}`);
      setLeaving(false);
      setConfirmLeave(false);
    }
  }

  // The chat as a "room" for its picture and glow (what's been saved here
  // shows at once, before the room list catches up).
  const face = (): Room => ({
    ...props.room,
    name: details()?.displayName ?? props.room.name,
    avatar: details()?.avatar ?? props.room.avatar,
  });
  const faceAvatar = createAvatar(face);
  const title = () => (props.server ? "Server settings" : props.room.group ? "Group settings" : "Chat settings");
  const joined = () => details()?.members.filter((m) => !m.invited) ?? [];
  const invited = () => details()?.members.filter((m) => m.invited) ?? [];

  return (
    <div class="media-panel room-settings" ref={panel} role="dialog" aria-label={title()}>
      <div class="media-head room-settings-head">
        <span class="media-title">{title()}</span>
      </div>
      <div class="room-settings-body">
        <Show when={details()} fallback={
          <Show when={loadError()} fallback={<p class="muted room-settings-loading">Loading…</p>}>
            <p class="settings-note error">Couldn't load this chat's settings: {loadError()}</p>
          </Show>
        }>
          {(d) => (
            <>
              <Show
                when={other()}
                fallback={
                  <div class="profile-card room-settings-card" style={{ "--c": fallbackColor(face()) }}>
                    <Backdrop room={face()} has={faceAvatar.has()} />
                    <Show
                      when={d().canSetAvatar}
                      fallback={<Avatar room={face()} has={faceAvatar.has()} onError={faceAvatar.fail} />}
                    >
                      <button
                        class="profile-card-avatar"
                        classList={{ saving: savingPicture() }}
                        title="Change the picture"
                        aria-label="Change the picture"
                        disabled={savingPicture()}
                        onClick={() => fileInput.click()}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          choose(e.dataTransfer?.files[0]);
                        }}
                      >
                        <Avatar room={face()} has={faceAvatar.has()} onError={faceAvatar.fail} />
                        <span class="profile-card-avatar-edit" aria-hidden="true">
                          <Show when={savingPicture()} fallback={<Icon name="imageAdd" />}>
                            <span class="spinner" />
                          </Show>
                        </span>
                      </button>
                    </Show>
                    <div class="profile-card-text">
                      <span class="profile-card-name">{d().displayName}</span>
                      <span class="profile-card-id">
                        {joined().length === 1 ? "Just you" : `${joined().length} members`}
                        {d().encrypted ? " · encrypted" : ""}
                      </span>
                    </div>
                  </div>
                }
              >
                {(m) => <PersonCard member={m()} encrypted={d().encrypted} />}
              </Show>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  choose(e.currentTarget.files?.[0]);
                  e.currentTarget.value = "";
                }}
              />

              <Show when={error()}>
                <p class="settings-note error">{error()}</p>
              </Show>

              <Show when={!other()}>
                <section class="room-settings-section">
                  <h3>About</h3>
                  <label class="room-settings-field">
                    <span>Name</span>
                    <input
                      class="dlg-input"
                      value={name()}
                      placeholder={d().displayName}
                      maxLength={255}
                      disabled={!d().canRename}
                      onInput={(e) => setName(e.currentTarget.value)}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      onBlur={saveName}
                    />
                  </label>
                  <label class="room-settings-field">
                    <span>Description</span>
                    <textarea
                      class="dlg-input"
                      rows={2}
                      value={topic()}
                      placeholder={d().canSetTopic ? "What's it about?" : "No description"}
                      maxLength={1000}
                      disabled={!d().canSetTopic}
                      onInput={(e) => setTopic(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={saveTopic}
                    />
                  </label>
                  <Show when={!d().canRename && !d().canSetTopic}>
                    <p class="settings-note muted">Only the chat's admins can change these.</p>
                  </Show>
                </section>
              </Show>

              <section class="room-settings-section">
                <div class="room-settings-section-head">
                  <h3>Members · {joined().length}</h3>
                  <Show when={d().canInvite && !adding()}>
                    <button class="link room-settings-add" onClick={() => setAdding(true)}>
                      <Icon name="userAdd" /> Add people
                    </button>
                  </Show>
                </div>
                <Show when={adding()}>
                  <form class="room-settings-invite" onSubmit={invite}>
                    <input
                      class="dlg-input"
                      placeholder="name, or @name:server"
                      autocomplete="off"
                      spellcheck={false}
                      value={who()}
                      disabled={inviting()}
                      ref={(el) => queueMicrotask(() => el.focus())}
                      onInput={(e) => setWho(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key !== "Escape") return;
                        e.preventDefault(); // not the panel's Esc
                        setAdding(false);
                        setWho("");
                      }}
                    />
                    <button type="submit" class="primary" disabled={inviting() || !MXID.test(fullId())}>
                      {inviting() ? "Adding…" : "Add"}
                    </button>
                  </form>
                  <Show when={suggestions().length > 0}>
                    <div class="room-settings-suggest">
                      <span class="room-settings-suggest-head">From your chats</span>
                      <For each={suggestions()}>
                        {(r) => (
                          <SuggestRow room={r} disabled={inviting()} onAdd={(e) => void invite(e, r.userId!)} />
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>
                <div class="room-settings-members">
                  <For each={joined()}>{(m) => <MemberRow member={m} me={props.me} />}</For>
                  <For each={invited()}>{(m) => <MemberRow member={m} me={props.me} />}</For>
                </div>
              </section>

              <Show when={props.server && d().canDelete && props.api.deleteServer}>
                <section class="room-settings-section room-settings-delete">
                  <Show
                    when={deleteAsk()}
                    fallback={
                      <button class="danger room-settings-leave" onClick={() => setDeleteAsk(true)}>
                        <Icon name="trash" />
                        Delete server
                      </button>
                    }
                  >
                    <form class="delete-server" onSubmit={deleteServer}>
                      <h4>Delete {serverName()}?</h4>
                      <p>
                        Everyone is removed, every channel is locked and taken out of the server, and then you leave.
                        This can't be undone. Matrix keeps the old messages on the servers that had them; nobody can
                        get back in to read them.
                      </p>
                      <label class="dlg-label" for="delete-server-name">Type the server's name to confirm</label>
                      <input
                        id="delete-server-name"
                        class="dlg-input"
                        value={deleteName()}
                        placeholder={serverName()}
                        disabled={deleting()}
                        autocomplete="off"
                        ref={(el) => queueMicrotask(() => el.focus())}
                        onInput={(e) => setDeleteName(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key !== "Escape") return;
                          e.stopPropagation();
                          setDeleteAsk(false);
                          setDeleteName("");
                        }}
                      />
                      <div class="delete-server-actions">
                        <button
                          type="button"
                          disabled={deleting()}
                          onClick={() => {
                            setDeleteAsk(false);
                            setDeleteName("");
                          }}
                        >
                          Cancel
                        </button>
                        <button type="submit" class="danger solid" disabled={!nameMatches() || deleting()}>
                          {deleting() ? "Deleting…" : "Delete server"}
                        </button>
                      </div>
                    </form>
                  </Show>
                </section>
              </Show>
              <Show when={!props.server}>
              <section class="room-settings-section">
                <button
                  class="danger room-settings-leave"
                  disabled={leaving()}
                  onClick={leave}
                  onBlur={() => setConfirmLeave(false)}
                >
                  <Icon name="logout" />
                  {leaving() ? "Leaving…" : confirmLeave() ? "Click again to leave" : props.room.group ? "Leave group" : "Leave chat"}
                </button>
              </section>
              </Show>
            </>
          )}
        </Show>
      </div>

      <Show when={cropping()}>
        {(src) => (
          <CropEditor
            src={src()}
            crop={null}
            aspect={1}
            title="Crop the picture"
            hint="Drag the frame to choose the part you want. Drag a corner, scroll, or use the slider to zoom."
            previewWidth={160}
            previewRound={0.25}
            saveLabel="Use picture"
            onSave={savePicture}
            onCancel={doneCropping}
          />
        )}
      </Show>
    </div>
  );
}

// Desktop already provides a thumbnail URL. On web, fetch only visible rows
// and share the media cache with the DM card, timeline and sidebar.
function memberAvatar(member: () => Member) {
  const [visible, setVisible] = createSignal(false);
  const [url, setUrl] = createSignal<string | null>(null);
  function observe(element: HTMLElement) {
    if (!member().loadAvatar || !("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        setVisible(true);
      }
    }, { rootMargin: "120px" });
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  }
  createEffect(() => {
    const m = member();
    setUrl(null);
    if (!visible() || m.avatar || !m.loadAvatar) return;
    let active = true;
    onCleanup(() => { active = false; });
    void m.loadAvatar().then((value) => { if (active) setUrl(value); }).catch(() => {});
  });
  return { observe, url: () => member().avatar ?? url() };
}

/** One-to-one: who you're talking to. */
function PersonCard(props: { member: Member; encrypted: boolean }) {
  const picture = memberAvatar(() => props.member);
  const room = (): Room => ({
    id: props.member.userId,
    userId: props.member.userId,
    name: props.member.name ?? props.member.userId,
    avatar: picture.url(),
  });
  const face = createAvatar(room);
  return (
    <div ref={picture.observe} class="profile-card room-settings-card" style={{ "--c": fallbackColor(room()) }}>
      <Backdrop room={room()} has={face.has()} />
      <Avatar room={room()} has={face.has()} onError={face.fail} />
      <div class="profile-card-text">
        <span class="profile-card-name">{room().name}</span>
        <span class="profile-card-id">
          {props.member.userId}
          {props.encrypted ? " · encrypted" : ""}
        </span>
      </div>
    </div>
  );
}

/** Someone from your chats, with Add (Add people). */
function SuggestRow(props: { room: Room; disabled: boolean; onAdd: (e: Event) => void }) {
  const face = createAvatar(() => props.room);
  return (
    <div class="room-member suggest" style={{ "--c": fallbackColor(props.room) }}>
      <Avatar room={props.room} has={face.has()} onError={face.fail} />
      <div class="room-member-who">
        <strong>{props.room.name}</strong>
        <span class="muted">{props.room.userId}</span>
      </div>
      <button class="room-settings-suggest-add" disabled={props.disabled} onClick={props.onAdd}>
        <Icon name="userAdd" /> Add
      </button>
    </div>
  );
}

function MemberRow(props: { member: Member; me: string }) {
  const picture = memberAvatar(() => props.member);
  const room = (): Room => ({
    id: props.member.userId,
    userId: props.member.userId,
    name: props.member.name ?? props.member.userId,
    avatar: picture.url(),
  });
  const face = createAvatar(room);
  return (
    <div ref={picture.observe} class="room-member" classList={{ invited: props.member.invited }} style={{ "--c": fallbackColor(room()) }}>
      <Avatar room={room()} has={face.has()} onError={face.fail} />
      <div class="room-member-who">
        <strong>
          {room().name}
          <Show when={props.member.userId === props.me}> (you)</Show>
        </strong>
        <span class="muted">{props.member.userId}</span>
      </div>
      <Show when={props.member.invited}>
        <span class="room-member-tag">Invited</span>
      </Show>
      <Show when={props.member.role}>
        <span class="room-member-tag" classList={{ admin: props.member.role === "admin" }}>
          {props.member.role === "admin" ? "Admin" : "Mod"}
        </span>
      </Show>
    </div>
  );
}
