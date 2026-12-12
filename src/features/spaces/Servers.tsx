// Servers (Matrix spaces), Discord style:
//   ServerRail   the slim column on the far left: your DMs, then each server
//   ChannelList  a server's channels, in place of the contact list
//
// Channels you haven't joined show dimmed; picking one joins it. Voice
// channels list who's in them (from the call memberships Matrix reports).

import { createEffect, createMemo, createSignal, For, on, onMount, Show, untrack, type Accessor } from "solid-js";
import type { Category, Channel, Person, Room, Server } from "@/types";
import { accentFromId } from "@/styles/accent";
import { activeCall, callMembers, deafenedNow, hangUp, inCall, isSpeaking, setDeafened, setMicMuted, silenced, type VoicePlace } from "@/features/calls/call";
import Icon, { type IconName } from "@/components/icons/Icon";
import { openContextMenu, type MenuItem } from "@/components/overlays/ContextMenu";
import { alerts, alertCount, isMuted, notifyMenuItem, unmuteMenuItems } from "@/features/notifications/notifyModes";
import { duration, EASE, reducedMotion } from "@/motion";
import { CameraButton, openPersonMenu, ShareButton } from "@/features/calls/CallStage";
import { ownCamera, ownScreen, personDeafened, personMuted } from "@/features/calls/call";
import { screenOf, videoOf } from "@/features/calls/video";

// ------------------------------------------------------------------ rail

/** A server's place on the rail. A server you leave keeps its place a moment
 *  longer, to shrink away; one you add grows in where it lands. */
type Slot = {
  id: string;
  server: Accessor<Server>;
  leaving: Accessor<boolean>;
  setLeaving: (v: boolean) => void;
  /** Arrived after the rail was first drawn (joined, made): grow in. */
  fresh: boolean;
};

function railSlots(servers: () => Server[]): Accessor<Slot[]> & { drop: (slot: Slot) => void } {
  const [slots, setSlots] = createSignal<Slot[]>([]);
  const known = new Map<string, Slot>();
  let ready = false;
  onMount(() => queueMicrotask(() => (ready = true)));
  createEffect(() => {
    const list = servers();
    const ids = list.map((s) => s.id);
    const here = new Set(ids);
    const prev = untrack(slots);
    // the servers as they are now, each in a slot it keeps
    const next: Slot[] = ids.map((id) => {
      let slot = known.get(id);
      if (!slot || slot.leaving()) {
        const [leaving, setLeaving] = createSignal(false);
        let last = list.find((s) => s.id === id)!;
        slot = {
          id,
          server: () => (last = servers().find((s) => s.id === id) ?? last),
          leaving,
          setLeaving,
          fresh: ready,
        };
        known.set(id, slot);
      }
      return slot;
    });
    // gone ones stay where they were (after whatever was before them) until they've shrunk away
    prev.forEach((slot, i) => {
      if (here.has(slot.id) && !slot.leaving()) return;
      if (!slot.leaving()) slot.setLeaving(true);
      const before = prev.slice(0, i).reverse().find((s) => next.includes(s));
      next.splice(before ? next.indexOf(before) + 1 : 0, 0, slot);
    });
    setSlots(next);
  });
  const drop = (slot: Slot) => {
    if (known.get(slot.id) === slot) known.delete(slot.id);
    setSlots((s) => s.filter((x) => x !== slot));
  };
  return Object.assign(slots, { drop });
}

/** Grow a server in where it lands (the rail opens a gap for it). */
function growIn(el: HTMLElement) {
  if (reducedMotion()) return;
  queueMicrotask(() => {
    const h = el.offsetHeight;
    // the gap opens smoothly; the icon pops in with a little spring
    el.animate(
      [
        { height: "0px", marginTop: "-8px", opacity: 0 },
        { height: `${h}px`, marginTop: "0px", opacity: 1 },
      ],
      { duration: duration.rail, easing: EASE.outQuint },
    );
    el.querySelector(".rail-button")?.animate(
      [{ transform: "scale(0.3)" }, { transform: "scale(1)" }],
      { duration: duration.rail + 120, easing: EASE.outBack },
    );
  });
}
/** Shrink a server away and close its gap, then forget it. */
function shrinkOut(el: HTMLElement, done: () => void) {
  if (reducedMotion()) return done();
  const h = el.offsetHeight;
  el.style.pointerEvents = "none";
  el.animate(
    [
      { height: `${h}px`, marginTop: "0px", opacity: 1, transform: "scale(1)" },
      { height: "0px", marginTop: "-8px", opacity: 0, transform: "scale(0.3)" },
    ],
    { duration: duration.rail, easing: EASE.inCubic, fill: "forwards" },
  ).onfinish = done;
}

export function ServerRail(props: {
  servers: Server[];
  /** The open server, or null for your DMs. */
  active: string | null;
  /** Unread messages across your DMs. */
  dmUnread: number;
  /** A server's unread count, minus muted channels (default: what sync said). */
  unreadOf?: (s: Server) => number;
  /** Its right-click menu. */
  menu?: (s: Server) => MenuItem[];
  /** The Direct messages icon's right-click menu. */
  dmMenu?: () => MenuItem[];
  onSelect: (serverId: string | null) => void;
  /** The two buttons pinned at the foot of the rail. */
  onAddServer?: () => void;
  onNewChat?: () => void;
  /** The notifications pane (invites): open, how many are waiting, toggle. */
  notifications?: { open: boolean; count: number; onToggle: () => void; menu?: () => MenuItem[] };
}) {
  const slots = railSlots(() => props.servers);
  return (
    <nav class="server-rail" aria-label="Servers">
      <RailItem
        label="Direct messages"
        active={props.active === null}
        unread={props.dmUnread}
        badge
        onSelect={() => props.onSelect(null)}
        onMenu={props.dmMenu && ((e) => openContextMenu(e, props.dmMenu!()))}
      >
        <span class="rail-icon dm"><Icon name="chats" /></span>
      </RailItem>
      <div class="rail-sep" />
      <div class="rail-servers">
        <For each={slots()} fallback={<p class="rail-empty" title="Servers you join in Element or Cinny show here">No servers</p>}>
          {(slot, i) => (
            <RailItem
              label={slot.server().name}
              active={!slot.leaving() && props.active === slot.id}
              unread={slot.leaving() ? 0 : props.unreadOf ? props.unreadOf(slot.server()) : slot.server().unread}
              index={i()}
              fresh={slot.fresh}
              leaving={slot.leaving()}
              onGone={() => slots.drop(slot)}
              onSelect={() => !slot.leaving() && props.onSelect(slot.id)}
              onMenu={props.menu && ((e) => !slot.leaving() && openContextMenu(e, props.menu!(slot.server())))}
            >
              <ServerIcon server={slot.server()} />
            </RailItem>
          )}
        </For>
      </div>
      {/* pinned below the servers, however many there are */}
      <div class="rail-pinned">
        <div class="rail-sep" />
        <RailAction label="Add a server" icon="add" onClick={props.onAddServer} />
        <RailAction label="New chat" icon="chatNew" onClick={props.onNewChat} />
        <Show when={props.notifications}>
          {(n) => (
            <RailAction
              label={n().count ? `Notifications (${n().count})` : "Notifications"}
              icon="bell"
              class="notifications-toggle"
              active={n().open}
              badge={n().count}
              onClick={n().onToggle}
              onMenu={n().menu && ((e) => openContextMenu(e, n().menu!()))}
            />
          )}
        </Show>
      </div>
    </nav>
  );
}

function RailItem(props: {
  label: string;
  active: boolean;
  unread: number;
  /** Show the unread count as a number (DMs) rather than just the pill. */
  badge?: boolean;
  index?: number;
  /** Added after the rail was drawn: grows in (not the startup rise). */
  fresh?: boolean;
  /** Left: shrinks away, then onGone. */
  leaving?: boolean;
  onGone?: () => void;
  onSelect: () => void;
  onMenu?: (e: MouseEvent) => void;
  children: any;
}) {
  let el!: HTMLDivElement;
  createEffect(on(() => props.leaving, (leaving) => leaving && shrinkOut(el, () => props.onGone?.()), { defer: true }));
  return (
    <div
      ref={(e) => {
        el = e;
        if (props.fresh) growIn(e);
      }}
      class="rail-item"
      classList={{ active: props.active, unread: props.unread > 0, fresh: props.fresh, leaving: props.leaving }}
      style={props.fresh ? undefined : { "animation-delay": `${Math.min((props.index ?? 0) * 30, 300)}ms` }}
    >
      <span class="rail-pill" aria-hidden="true" />
      <button class="rail-button" title={props.label} aria-label={props.label} aria-pressed={props.active} onClick={props.onSelect} onContextMenu={(e) => props.onMenu?.(e)}>
        {props.children}
      </button>
      <Show when={props.badge && props.unread > 0}>
        <span class="rail-badge">{props.unread > 99 ? "99+" : props.unread}</span>
      </Show>
    </div>
  );
}

/** One of the buttons pinned at the foot of the rail. */
function RailAction(props: {
  label: string;
  icon: IconName;
  onClick?: () => void;
  class?: string;
  /** Its pane is open (lit up, like the open server). */
  active?: boolean;
  /** A red count in the corner. */
  badge?: number;
  onMenu?: (e: MouseEvent) => void;
}) {
  return (
    <div class={`rail-item ${props.class ?? ""}`} classList={{ active: !!props.active }} onContextMenu={(e) => props.onMenu?.(e)}>
      <button
        class="rail-button"
        title={props.label}
        aria-label={props.label}
        aria-pressed={props.active === undefined ? undefined : props.active}
        onClick={() => props.onClick?.()}
      >
        <span class="rail-icon action"><Icon name={props.icon} /></span>
      </button>
      <Show when={props.badge}>
        <span class="rail-badge">{props.badge! > 99 ? "99+" : props.badge}</span>
      </Show>
    </div>
  );
}

/** A server's picture, or its initials on its colour. */
function ServerIcon(props: { server: Server }) {
  const [failed, setFailed] = createSignal(false);
  createEffect(on(() => props.server.avatar, () => setFailed(false)));
  const initials = () =>
    props.server.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => Array.from(w)[0].toUpperCase())
      .join("") || "?";
  return (
    <span class="rail-icon" style={{ "--c": accentFromId(props.server.id) }}>
      <Show when={props.server.avatar && !failed()} fallback={<span class="rail-initials">{initials()}</span>}>
        <img src={props.server.avatar!} alt="" draggable={false} onError={() => setFailed(true)} />
      </Show>
    </span>
  );
}

// -------------------------------------------------------------- channels

export function ChannelList(props: {
  server: Server;
  /** null while loading. */
  categories: Category[] | null;
  /** Live unread counts by room ID (override what the list was loaded with). */
  unreads: Record<string, number>;
  /** Live unread mentions by room ID. */
  mentions?: Record<string, number>;
  currentId: string | undefined;
  /** You, for the voice channel you're in. */
  me: Room;
  onSelect: (channel: Channel) => void;
  /** Names and avatars for people in a voice channel. */
  people: (roomId: string, userIds: string[]) => Promise<Person[]>;
  error?: string | null;
  /** Shows a cog in the header (you can manage the server): opens its settings. */
  onSettings?: () => void;
  settingsOpen?: boolean;
  /** The Lobby row at the top: every channel, joined or not (Lobby.tsx). */
  lobbyOpen: boolean;
  onLobby: () => void;
}) {
  // Only channels you're in; the rest wait in the Lobby.
  const joined = () =>
    (props.categories ?? []).map((c) => ({ ...c, channels: c.channels.filter((ch) => ch.joined) })).filter((c) => c.channels.length);
  const notJoined = () => (props.categories ?? []).reduce((n, c) => n + c.channels.filter((ch) => !ch.joined).length, 0);
  return (
    <div class="channel-list">
      <header class="server-head" style={{ "--c": accentFromId(props.server.id) }}>
        <Show when={props.server.avatar}>
          <img class="server-head-bg" src={props.server.avatar!} alt="" draggable={false} />
        </Show>
        <span class="server-head-name">{props.server.name}</span>
        <Show when={props.onSettings}>
          <button
            class="icon glass server-head-settings"
            title="Server settings"
            aria-label="Server settings"
            aria-pressed={!!props.settingsOpen}
            data-room-settings-toggle
            onClick={() => props.onSettings!()}
          >
            <Icon name="settings" />
          </button>
        </Show>
      </header>
      <div class="channel-scroll">
        <Show when={props.categories} fallback={
            <Show when={props.error} fallback={<p class="muted pad loading-note"><span class="sync-spinner" aria-hidden="true" />Loading channels…</p>}>
              <p class="muted pad">{props.error}</p>
            </Show>
          }>
          <button
            class="channel lobby-entry"
            classList={{ active: props.lobbyOpen }}
            title="Every channel in this server"
            onClick={props.onLobby}
          >
            <span class="channel-icon"><Icon name="flag" /></span>
            <span class="channel-name">Lobby</span>
            <Show when={notJoined() > 0}>
              <span class="lobby-entry-count" title={`${notJoined()} channels you haven't joined`}>{notJoined()}</span>
            </Show>
          </button>
          <Show when={joined().length} fallback={<p class="muted pad lobby-hint">Join channels from the Lobby and they'll show here.</p>}>
            <For each={joined()}>
              {(cat) => (
                <section class="channel-cat">
                  <Show when={cat.name}>
                    <h4 class="channel-cat-name">{cat.name}</h4>
                  </Show>
                  <For each={cat.channels}>
                    {(ch, i) => (
                      <ChannelRow
                        channel={ch}
                        index={i()}
                        unread={props.unreads[ch.id] ?? ch.unread}
                        mentions={props.mentions?.[ch.id] ?? 0}
                        active={!props.lobbyOpen && props.currentId === ch.id}
                        me={props.me}
                        people={props.people}
                        onSelect={() => props.onSelect(ch)}
                      />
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

function ChannelRow(props: {
  channel: Channel;
  index: number;
  unread: number;
  mentions: number;
  active: boolean;
  me: Room;
  people: (roomId: string, userIds: string[]) => Promise<Person[]>;
  onSelect: () => void;
}) {
  const ch = () => props.channel;
  const voice = () => ch().kind === "voice";
  const count = () => alertCount({ id: ch().id, unread: props.unread, mentions: props.mentions });
  const title = () =>
    [ch().topic, ch().joined ? null : `Not joined yet: ${voice() ? "joins and connects" : "joins"} when you click`]
      .filter(Boolean)
      .join("\n") || undefined;
  return (
    <>
      <button
        class="channel"
        classList={{
          active: props.active,
          unread: alerts(ch().id, props.unread, props.mentions) && !props.active,
          "notify-off": isMuted(ch().id),
          unjoined: !ch().joined,
          voice: voice(),
          live: voice() && inCall(ch().id),
        }}
        style={{ "animation-delay": `${Math.min(props.index * 20, 240)}ms` }}
        title={title()}
        onClick={props.onSelect}
        onContextMenu={(e) =>
          ch().joined && openContextMenu(e, [notifyMenuItem(ch().id), ...unmuteMenuItems(ch().id, `#${ch().name}`)])
        }
      >
        <span class="channel-icon"><Icon name={voice() ? "volume" : "hashtag"} /></span>
        <span class="channel-name">{ch().name}</span>
        <Show when={!ch().joined}>
          <span class="channel-join">Join</span>
        </Show>
        <Show when={isMuted(ch().id)}>
          <span class="channel-muted" title="Muted"><Icon name="bellOff" /></span>
        </Show>
        <Show when={count() > 0 && !props.active && ch().joined}>
          <span class="channel-badge">{count() > 99 ? "99+" : count()}</span>
        </Show>
      </button>
      <Show when={voice()}>
        <VoicePeople roomId={ch().id} me={props.me} people={props.people} />
      </Show>
    </>
  );
}

/** Who's in a voice channel, under its row (you first, if you're in it). */
function VoicePeople(props: {
  roomId: string;
  me: Room;
  people: (roomId: string, userIds: string[]) => Promise<Person[]>;
}) {
  const ids = createMemo(() => callMembers(props.roomId), undefined, {
    equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]),
  });
  const [known, setKnown] = createSignal<Record<string, Person>>({});
  createEffect(
    on(ids, (list) => {
      const missing = list.filter((id) => !known()[id]);
      if (!missing.length) return;
      props
        .people(props.roomId, missing)
        .then((found) => setKnown((k) => ({ ...k, ...Object.fromEntries(found.map((p) => [p.userId, p])) })))
        .catch(() => {});
    }),
  );
  const here = () => inCall(props.roomId) && activeCall()?.stage === "connected";
  const list = createMemo((): Person[] => [
    ...(here() ? [{ userId: props.me.userId ?? props.me.id, name: props.me.name, avatar: props.me.avatar }] : []),
    ...ids().map((id) => known()[id] ?? { userId: id }),
  ]);
  return (
    <Show when={list().length}>
      <ul class="voice-people">
        <For each={list()}>
          {(p) => (
            <li
              class="voice-person"
              onContextMenu={(e) =>
                p.userId !== (props.me.userId ?? props.me.id) &&
                openPersonMenu(e, p.userId, p.name ?? p.userId.replace(/^@/, "").split(":")[0])
              }
            >
              <PersonFace person={p} />
              <span class="voice-person-name">{p.name ?? p.userId.replace(/^@/, "").split(":")[0]}</span>
              <Show when={screenOf(p.userId) || (here() && p.userId === (props.me.userId ?? props.me.id) && ownScreen())}>
                <span class="voice-person-live" title="Sharing their screen">LIVE</span>
              </Show>
              <Show when={videoOf(p.userId) || (here() && p.userId === (props.me.userId ?? props.me.id) && ownCamera())}>
                <span class="voice-person-camera" title="Camera on"><Icon name="video" /></span>
              </Show>
              <Show
                when={
                  p.userId === (props.me.userId ?? props.me.id)
                    ? here() && silenced()
                    : personMuted(props.roomId, p.userId) || personDeafened(props.roomId, p.userId)
                }
              >
                {(_) => {
                  const deaf = () =>
                    p.userId === (props.me.userId ?? props.me.id) ? deafenedNow() : personDeafened(props.roomId, p.userId);
                  return (
                    <span class="voice-person-state" title={deaf() ? "Deafened" : "Muted"}>
                      <Icon name={deaf() ? "headphone" : "micOff"} />
                    </span>
                  );
                }}
              </Show>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}

function PersonFace(props: { person: Person }) {
  const [failed, setFailed] = createSignal(false);
  const initial = () => Array.from((props.person.name ?? props.person.userId).replace(/^@/, "") || "?")[0].toUpperCase();
  return (
    <span
      class="voice-face"
      classList={{ speaking: isSpeaking(props.person.userId) }}
      style={{ "--face": accentFromId(props.person.userId) }}
    >
      <Show when={props.person.avatar && !failed()} fallback={initial()}>
        <img src={props.person.avatar!} alt="" draggable={false} onError={() => setFailed(true)} />
      </Show>
    </span>
  );
}

// ------------------------------------------------------------- voice bar

/**
 * Discord's "Voice Connected" strip at the bottom of the sidebar, while you're
 * in a voice channel: where you are (click to go there) and a disconnect
 * button. Voice channels never use the call stage; this is how you leave one.
 * A one-to-one call shows here too, so you can mute or hang up from anywhere.
 */
export function VoiceBar(props: {
  onOpen: (where: VoicePlace) => void;
  /** Go to the chat a one-to-one call is in. */
  onOpenChat: (roomId: string) => void;
  /** The name of the chat a one-to-one call is in. */
  chatName: (roomId: string) => string | undefined;
}) {
  // Shown for as long as you're in a call (not while it's still ringing for
  // you); where it is rides along with the call (it may be unknown, e.g. joined
  // from the header button). On hang up it folds away, still showing the call you left.
  const live = () => {
    const c = activeCall();
    return !!c && c.stage !== "incoming";
  };
  type Last = { place?: VoicePlace; connected: boolean; voice: boolean; roomId?: string; calling: boolean };
  const [last, setLast] = createSignal<Last>({ connected: false, voice: true, calling: false });
  createEffect(() => {
    const c = activeCall();
    if (c && c.stage !== "incoming")
      setLast({ place: c.place, connected: c.stage === "connected", voice: !!c.voice, roomId: c.roomId, calling: c.stage === "calling" });
  });
  const state = () =>
    last().voice
      ? last().connected
        ? "Voice connected"
        : "Connecting…"
      : last().connected
        ? "In a call"
        : last().calling
          ? "Calling…"
          : "Connecting…";
  const go = () => {
    const l = last();
    if (l.voice) return l.place && props.onOpen(l.place);
    if (l.roomId) props.onOpenChat(l.roomId);
  };
  const where = () => (last().voice ? (place() ? `Go to ${place()!.channel.name}` : undefined) : "Go to the call");
  const place = () => last().place;
  const [shown, setShown] = createSignal(live());
  const [leaving, setLeaving] = createSignal(false);
  let el: HTMLDivElement | undefined;
  let anim: Animation | undefined;
  createEffect(
    on(live, (on) => {
      if (on) {
        anim?.cancel(); // back in before it finished leaving
        setLeaving(false);
        setShown(true);
        return;
      }
      if (!shown()) return;
      if (!el?.isConnected || reducedMotion()) return void setShown(false);
      setLeaving(true);
      const mine = (anim = el.animate(
        [
          { height: `${el.offsetHeight}px`, opacity: 1, transform: "none" },
          { opacity: 0, transform: "translateY(8px)", offset: 0.6 },
          { height: "0px", paddingTop: "0px", paddingBottom: "0px", borderTopWidth: "0px", opacity: 0, transform: "translateY(8px)" },
        ],
        { duration: duration.channel, easing: EASE.inOut, fill: "forwards" },
      ));
      mine.finished
        .catch(() => {})
        .then(() => {
          if (anim !== mine || !leaving()) return;
          setShown(false);
          setLeaving(false);
        });
    }, { defer: true }),
  );
  return (
    <Show when={shown()}>
      {(_) => (
        <div
          class="voice-status"
          ref={el}
          classList={{ connecting: !last().connected, leaving: leaving() }}
          inert={leaving()}
        >
          <button
            class="voice-status-where"
            title={where()}
            disabled={last().voice && !place()}
            onClick={go}
          >
            <span class="voice-status-state">{state()}</span>
            <span class="voice-status-name">
              <Show
                when={last().voice && place()}
                fallback={last().voice ? "Voice channel" : (props.chatName(last().roomId ?? "") ?? "Call")}
              >
                {(p) => (
                  <>
                    <span class="voice-status-server">{p().server.name}</span>
                    <Icon name="chevronRight" />
                    <span class="voice-status-channel">{p().channel.name}</span>
                  </>
                )}
              </Show>
            </span>
          </button>
          <div class="voice-status-controls">
            <button
              class="icon voice-status-toggle"
              classList={{ on: silenced() }}
              title={silenced() ? "Unmute" : "Mute"}
              aria-label={silenced() ? "Unmute" : "Mute"}
              aria-pressed={silenced()}
              onClick={() => setMicMuted(!silenced())}
            >
              <Icon name={silenced() ? "micOff" : "mic"} />
            </button>
            <button
              class="icon voice-status-toggle deafen"
              classList={{ on: deafenedNow() }}
              title={deafenedNow() ? "Undeafen" : "Deafen"}
              aria-label={deafenedNow() ? "Undeafen" : "Deafen"}
              aria-pressed={deafenedNow()}
              onClick={() => setDeafened(!deafenedNow())}
            >
              <Icon name="headphone" />
            </button>
            <ShareButton class="icon voice-status-toggle share" />
            <CameraButton class="icon voice-status-toggle camera" />
            <button
              class="icon voice-status-leave"
              title={last().voice ? "Disconnect" : "Hang up"}
              aria-label={last().voice ? "Disconnect" : "Hang up"}
              onClick={() => void hangUp()}
            >
              <Icon name="phone" />
            </button>
          </div>
        </div>
      )}
    </Show>
  );
}
