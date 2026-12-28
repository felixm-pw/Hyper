// The call view: the chat header's coloured bar grows down over the top half
// of the chat, their avatar travels from the header's corner to the middle,
// dims with a spinner while it rings, and yours joins beside it.
//
// Screen share: whoever shares takes the big space (the stage grows to most
// of the chat), the faces shrink to a strip under it; more than one share,
// click a small one to swap it in. Fullscreen from the corner.
//
// Cameras (video.ts): a face with its camera on opens out into a 16:9 tile,
// and anyone else with a camera on gets a tile beside them. In a voice
// channel the stage only comes down while someone's camera is on.
//
// It starts exactly the size of the header with the same glow behind it, so
// it reads as the header itself growing. It sits over the messages (they don't
// move). Closing plays it all back the other way, then calls onGone.

import { createEffect, createSignal, For, on, onCleanup, onMount, Show, untrack } from "solid-js";
import type { Room } from "@/types";
import {
  activeCall,
  answer,
  callGoingOn,
  cameraSwitching,
  decline,
  hangUp,
  inCall,
  isSpeaking,
  joinVoice,
  ownCamera,
  ownScreen,
  personDeafened,
  personMuted,
  screenSwitching,
  setCamera,
  setMicMuted,
  silenced,
  SHARE_QUALITY,
  startCall,
  startScreenShare,
  stopScreenShare,
  type CallStage as Stage,
  type ShareQuality,
  type VideoStat,
  videoStats,
} from "@/features/calls/call";
import { isTestCamera, screenFeeds, videoFeeds, videoOf } from "@/features/calls/video";
import CallInfo from "@/features/calls/CallInfo";
import { openContextMenu } from "@/components/overlays/ContextMenu";
import { MAX_USER_VOLUME, setUserVolume, userVolume } from "@/features/calls/userVolumes";
import { devToolsPref } from "@/features/settings/prefs";
import { callStatsShown } from "@/dev/previews/devPreviews";
import { Avatar, Backdrop, createAvatar, fallbackColor } from "@/features/chat/sidebar/RoomFace";
import Icon from "@/components/icons/Icon";
import { ListenDock } from "@/features/listen/ListenTogether";
import { callHidden, callShown, dockedIn } from "@/features/listen/listening";
import { duration, EASE, reducedMotion } from "@/motion";


export default function CallStage(props: {
  room: Room;
  me: Room;
  stage: Stage;
  /** Showing (true) or closing (false): it calls onGone once it has closed. */
  open: boolean;
  /** Appear already open (coming back to a chat with a call on). */
  instant?: boolean;
  onHangUp: () => void;
  onGone: () => void;
}) {
  // Call length, once connected.
  const [now, setNow] = createSignal(Date.now());
  const tick = window.setInterval(() => setNow(Date.now()), 1000);
  onCleanup(() => clearInterval(tick));
  const elapsed = () => {
    const s = Math.max(0, Math.floor((now() - (activeCall()?.startedAt ?? now())) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  // Music you're listening to together sits in the call, beside the faces.
  const talking = () => props.open && props.stage === "connected";
  createEffect(() => {
    if (!talking()) return;
    const id = props.room.id;
    untrack(() => callShown(id));
    onCleanup(() => callHidden(id));
  });
  const docked = () => talking() && dockedIn(props.room.id);
  const [dockShown, setDockShown] = createSignal(false); // stays while it slides away
  createEffect(on(docked, (on) => {
    if (on) return setDockShown(true);
    const timer = setTimeout(() => setDockShown(false), reducedMotion() ? 0 : 420);
    onCleanup(() => clearTimeout(timer));
  }));
  const them = createAvatar(() => props.room);
  const mine = createAvatar(() => props.me);
  let el!: HTMLDivElement;
  let face: HTMLDivElement | undefined;

  // Cameras. A voice channel has no "them": just whoever has a camera on.
  const voice = () => props.room.channel === "voice";
  // a DM: the other person (a fake call without one stands in with the chat ID)
  const themId = () => props.room.userId ?? props.room.id;
  const themVideo = () => (voice() ? undefined : videoOf(themId()));
  /** Cameras on besides theirs (a group call, a voice channel). */
  const others = () => Object.entries(videoFeeds()).filter(([id]) => voice() || id !== themId());
  const tiles = () => (voice() ? 0 : 1) + others().length + 1;
  const anyVideo = () => !!themVideo() || others().length > 0 || !!ownCamera();

  // Shared screens: theirs first, then yours. One is big; any more sit in the strip.
  /** They can't be heard: muted, or deafened (which mutes too). */
  const quiet = (id: string) => talking() && (personMuted(props.room.id, id) || personDeafened(props.room.id, id));
  const nameOf = (id: string) => (id === themId() ? props.room.name : id.replace(/^@/, "").split(":")[0]);
  type Spot = { id: string; stream: MediaStream; label: string; mirror?: boolean; camera?: string };
  const shares = (): Spot[] => [
    ...Object.entries(screenFeeds()).map(([id, stream]) => ({ id, stream, label: `${nameOf(id)}'s screen` })),
    ...(ownScreen() ? [{ id: "me", stream: ownScreen()!, label: "Your screen" }] : []),
  ];
  // Every camera on, by who: theirs, the others', yours.
  const cameras = (): Spot[] => [
    ...(themVideo() ? [{ id: "cam:them", stream: themVideo()!, label: props.room.name, camera: themId() }] : []),
    ...others().map(([id, stream]) => ({ id: `cam:${id}`, stream, label: nameOf(id), camera: id })),
    ...(ownCamera()
      ? [{ id: "cam:me", stream: ownCamera()!, label: "You", mirror: !isTestCamera(ownCamera()!), camera: "me" }]
      : []),
  ];
  // The spotlight, the same for everyone in the call: a shared screen, or else
  // the one camera that's on (two or more cameras: tiles side by side).
  const spots = (): Spot[] => (shares().length > 0 ? shares() : cameras().length === 1 ? cameras() : []);
  const [focus, setFocus] = createSignal<string | null>(null);
  const big = () => spots().find((s) => s.id === focus()) ?? spots()[0];
  const smallShares = () => shares().filter((s) => s.id !== big()?.id);
  const sharing = () => !!big();
  /** Whose camera is in the spotlight (their tile shows their avatar instead). */
  const spotCam = () => big()?.camera;
  let screenBox: HTMLDivElement | undefined;
  const [full, setFullscreen] = createSignal(false);
  const onFullscreen = () => setFullscreen(!!document.fullscreenElement && document.fullscreenElement === screenBox);
  document.addEventListener("fullscreenchange", onFullscreen);
  onCleanup(() => document.removeEventListener("fullscreenchange", onFullscreen));
  const toggleFullscreen = () =>
    document.fullscreenElement ? void document.exitFullscreen() : void screenBox?.requestFullscreen().catch(() => {});

  /** The small avatar in the header, which the big one travels from/to. */
  const headerAvatar = () => el.parentElement?.querySelector<HTMLElement>(".room-header .avatar") ?? null;
  const header = () => el.parentElement?.querySelector<HTMLElement>(".room-header") ?? null;
  const headerHeight = () => header()?.offsetHeight ?? 56;
  // The header hands its glow and avatar over to the stage while it's up.
  const setHeaderInCall = (on: boolean) => header()?.classList.toggle("in-call", on);
  // The name slides over into the avatar's spot while the avatar is away, and
  // back as it returns. `instant` skips the slide (already mid-call).
  const shiftName = (on: boolean, instant = false) => {
    const h = header();
    const name = h?.querySelector<HTMLElement>(".room-name");
    if (!h) return;
    if (instant && name) name.style.transition = "none";
    h.classList.toggle("call-shift", on);
    if (instant && name) {
      void name.offsetWidth;
      name.style.transition = "";
    }
  };
  const gone = () => {
    setHeaderInCall(false);
    shiftName(false);
    props.onGone();
  };
  onCleanup(() => {
    setHeaderInCall(false);
    shiftName(false, true);
  });

  /** The transform that puts the big face exactly over the header avatar. */
  function overHeaderAvatar(): string | null {
    const small = headerAvatar()?.getBoundingClientRect();
    const big = face?.getBoundingClientRect();
    if (!small || !big?.width) return null;
    const dx = small.left + small.width / 2 - (big.left + big.width / 2);
    const dy = small.top + small.height / 2 - (big.top + big.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${small.width / big.width})`;
  }

  // The content is laid out for the finished size (half the chat), so the
  // faces don't drift while the bar grows; it's revealed as the bar grows.
  // (Sharing a screen: most of it.)
  // (With music in it: as much as its card needs.)
  const chatHeight = () => el.parentElement?.clientHeight ?? 0;
  const fraction = () => (sharing() ? 0.72 : docked() ? Math.max(0.5, Math.min(0.68, 440 / (chatHeight() || 1))) : 0.5);
  const setFull = () => {
    el.style.setProperty("--full", `${Math.round(chatHeight() * fraction())}px`);
    el.style.setProperty("--stage", `${fraction() * 100}%`);
  };
  createEffect(on([sharing, () => docked()], () => setFull(), { defer: true }));
  const resize = new ResizeObserver(setFull);
  onCleanup(() => resize.disconnect());

  // Played from the header before the first paint.
  const grow = () => {
    const from = overHeaderAvatar();
    el.animate([{ height: `${headerHeight()}px` }, { height: `${fraction() * 100}%` }], {
      duration: duration.callIn,
      easing: EASE.outQuint,
    });
    if (from) face?.animate([{ transform: from }, { transform: "none" }], { duration: duration.callIn, easing: EASE.outQuint });
  };
  onMount(() => {
    if (el.parentElement) resize.observe(el.parentElement);
    setFull();
    const start = () => {
      setHeaderInCall(true);
      shiftName(true, props.instant || reducedMotion());
      if (!props.instant && !reducedMotion()) grow();
    };
    if (el.isConnected) start();
    else queueMicrotask(() => el.isConnected && start());
  });

  createEffect(
    on(
      () => props.open,
      (open) => {
        if (open) return;
        if (reducedMotion()) return gone();
        el.classList.add("closing"); // fades the extras out (CSS)
        shiftName(false);
        const to = overHeaderAvatar();
        if (to) {
          face?.animate([{ transform: "none" }, { transform: to }], {
            duration: duration.callOut,
            easing: EASE.outQuint,
            fill: "forwards",
          });
        }
        el.animate([{ height: `${el.offsetHeight}px` }, { height: `${headerHeight()}px` }], {
          duration: duration.callOut,
          easing: EASE.outQuint,
          fill: "forwards",
        }).finished.then(gone, gone);
      },
      { defer: true },
    ),
  );

  return (
    <div
      class="call-stage"
      ref={el}
      style={{ "--c": fallbackColor(props.room) }}
      classList={{ ringing: props.stage !== "connected", video: anyVideo(), voice: voice(), sharing: sharing(), docked: docked() }}
      role="region"
      aria-label={`Call with ${props.room.name}`}
    >
      <Show when={devToolsPref() && callStatsShown() && props.stage === "connected"}>
        <CallStats nameOf={nameOf} />
      </Show>
      <Backdrop room={props.room} has={them.has()} />
      <Show when={props.stage === "connected"}><CallInfo /></Show>
      <div class="call-inner">
      <Show when={big()}>
        {(s) => (
          <div class="call-screen" ref={screenBox} onDblClick={toggleFullscreen}>
            <Show when={s().stream} keyed>
              {(stream) => <Feed stream={stream} mirror={s().mirror} />}
            </Show>
            <span class="call-face-name">{s().label}</span>
            <button
              class="call-screen-full"
              title={full() ? "Exit full screen (Esc)" : "Full screen"}
              aria-label={full() ? "Exit full screen" : "Full screen"}
              onClick={toggleFullscreen}
            >
              <Icon name={full() ? "fullscreenExit" : "fullscreen"} />
            </button>
          </div>
        )}
      </Show>
      <div class="call-people" style={{ "--tiles": tiles() + smallShares().length }}>
        <For each={smallShares()}>
          {(s) => (
            <button class="call-face screen-thumb video" title={`Show ${s.label}`} onClick={() => setFocus(s.id)}>
              <Feed stream={s.stream} />
              <span class="call-face-name">{s.label}</span>
            </button>
          )}
        </For>
        <Show when={!voice()}>
          <div
            class="call-face them"
            classList={{ video: !!themVideo() && spotCam() !== themId(), speaking: talking() && !quiet(themId()) && isSpeaking(themId()) }}
            ref={face}
            onContextMenu={(e) => openPersonMenu(e, themId(), props.room.name)}
          >
            <Avatar room={props.room} has={them.has()} onError={them.fail} />
            <Show when={spotCam() !== themId() && themVideo()} keyed>
              {(s) => <Feed stream={s} />}
            </Show>
            <MutedMark on={quiet(themId())} />
            <span class="call-dim" aria-hidden="true" />
            <span class="call-spinner" aria-hidden="true" />
          </div>
        </Show>
        <For each={others().filter(([id]) => id !== spotCam())}>
          {([id, s]) => (
            <div
              class="call-face other video"
              classList={{ speaking: !quiet(id) && isSpeaking(id) }}
              style={{ "--c": fallbackColor({ id, name: id }) }}
              onContextMenu={(e) => openPersonMenu(e, id, nameOf(id))}
            >
              <Feed stream={s} />
              <MutedMark on={quiet(id)} />
              <span class="call-face-name">{id.replace(/^@/, "").split(":")[0]}</span>
            </div>
          )}
        </For>
        <div class="call-face me" classList={{ video: !!ownCamera() && spotCam() !== "me", speaking: talking() && !silenced() && isSpeaking(props.me.userId ?? props.me.id) }} style={{ "--c": fallbackColor(props.me) }}>
          <Avatar room={props.me} has={mine.has()} onError={mine.fail} />
          <Show when={spotCam() !== "me" && ownCamera()} keyed>
            {(s) => <Feed stream={s} mirror={!isTestCamera(s)} />}
          </Show>
          <MutedMark on={silenced()} />
        </div>
      </div>
      <p class="call-status">
        {
          {
            incoming: `${props.room.name} is calling…`,
            calling: `Calling ${props.room.name}…`,
            connecting: "Connecting…",
            connected: elapsed(),
          }[props.stage]
        }
      </p>
      <Show
        when={props.stage === "incoming"}
        fallback={
          <div class="call-controls">
            <button
              class="call-camera"
              classList={{ muted: silenced() }}
              title={silenced() ? "Unmute" : "Mute"}
              aria-label={silenced() ? "Unmute" : "Mute"}
              aria-pressed={silenced()}
              onClick={() => setMicMuted(!silenced())}
            >
              <Icon name={silenced() ? "micOff" : "mic"} />
            </button>
            <ShareButton />
            <CameraButton />
            <button class="call-hangup" title="Hang up" onClick={props.onHangUp}>
              <Icon name="phone" />
            </button>
          </div>
        }
      >
        <div class="call-answer-row">
          <button class="call-hangup" title="Decline" onClick={decline}>
            <Icon name="phone" />
          </button>
          <button class="call-answer" title="Answer" onClick={answer}>
            <Icon name="phone" />
          </button>
        </div>
      </Show>
      </div>
      <Show when={dockShown()}><ListenDock at={{ id: props.room.id, name: props.room.name }} open={docked()} /></Show>
    </div>
  );
}

/** Over someone who muted: dark with a red mic (a small one in the corner of a camera). */
function MutedMark(props: { on: boolean }) {
  return (
    <span class="call-muted" classList={{ on: props.on }} role="img" aria-label="Muted" aria-hidden={!props.on}>
      <Icon name="micOff" />
    </span>
  );
}

/** A camera picture. `mirror`: you, as in a mirror (others see you the right way round). */
function Feed(props: { stream: MediaStream; mirror?: boolean }) {
  return (
    <video
      class="call-video"
      classList={{ mirror: props.mirror }}
      autoplay
      playsinline
      muted // sound comes through the call's audio, not here
      ref={(v) => (v.srcObject = props.stream)}
    />
  );
}

/** Dev tool (Show call stats): every video in the call as WebRTC really
 *  handles it, once a second. */
function CallStats(props: { nameOf: (id: string) => string }) {
  const [list, setList] = createSignal<VideoStat[]>([]);
  let alive = true;
  const tick = async () => {
    const s = await videoStats().catch(() => []);
    if (alive) setList(s);
  };
  void tick();
  const timer = window.setInterval(() => void tick(), 1000);
  onCleanup(() => {
    alive = false;
    clearInterval(timer);
  });
  const num = (n?: number, unit = "") => (n === undefined ? "–" : `${Math.round(n)}${unit}`);
  return (
    <div class="call-stats" aria-label="Call stats">
      <Show when={list().length > 0} fallback={<span class="call-stats-none">No video in the call</span>}>
        <For each={list()}>
          {(s) => (
            <div class="call-stats-row">
              <strong>
                {s.out ? "↑" : "↓"} {s.who === "You" ? "You" : props.nameOf(s.who)} · {s.what}
                <Show when={s.test}> (test)</Show>
              </strong>
              <span>
                {s.width && s.height ? `${s.width}×${s.height}` : "–"} · {num(s.fps, " fps")} · {num(s.kbps === undefined ? undefined : s.kbps / 1000, "")}
                {s.kbps === undefined ? "" : " Mbps"}
              </span>
              <Show when={s.codec || s.engine}>
                <span class="muted">{[s.codec, s.engine].filter(Boolean).join(" · ")}</span>
              </Show>
              <Show when={s.limited}>
                <span class="call-stats-limited">Held back by {s.limited}</span>
              </Show>
            </div>
          )}
        </For>
      </Show>
    </div>
  );
}

/** Right-click someone in a call: how loud they are for you (remembered, synced). */
export function openPersonMenu(e: MouseEvent, userId: string, name: string) {
  openContextMenu(
    e,
    userVolume(userId) !== 1
      ? [{ label: "Reset volume", icon: "volume", hint: "Back to 100%", run: () => setUserVolume(userId, 1) }]
      : [],
    { header: () => <PersonVolume userId={userId} name={name} /> },
  );
}

function PersonVolume(props: { userId: string; name: string }) {
  const pct = () => Math.round(userVolume(props.userId) * 100);
  return (
    <div class="person-volume">
      <div class="person-volume-head">
        <span class="person-volume-name">{props.name}</span>
        <span class="person-volume-value" classList={{ changed: pct() !== 100 }}>{pct()}%</span>
      </div>
      <label class="person-volume-label">
        <span>User volume</span>
        <input
          type="range"
          min={0}
          max={MAX_USER_VOLUME * 100}
          step={5}
          value={pct()}
          style={{ "--fill": `${(pct() / (MAX_USER_VOLUME * 100)) * 100}%` }}
          onInput={(e) => setUserVolume(props.userId, e.currentTarget.valueAsNumber / 100)}
        />
      </label>
    </div>
  );
}

/** Share your screen (a menu of qualities first), or stop sharing. */
export function ShareButton(props: { class?: string }) {
  return (
    <button
      class={props.class ?? "call-camera"}
      classList={{ on: !!ownScreen(), live: !!ownScreen() }}
      title={ownScreen() ? "Stop sharing" : "Share your screen"}
      aria-label={ownScreen() ? "Stop sharing" : "Share your screen"}
      aria-pressed={!!ownScreen()}
      disabled={screenSwitching()}
      onClick={(e) =>
        ownScreen()
          ? void stopScreenShare()
          : openContextMenu(
              e,
              (Object.keys(SHARE_QUALITY) as ShareQuality[]).map((k) => ({
                label: SHARE_QUALITY[k].label,
                hint: SHARE_QUALITY[k].hint,
                icon: "share" as const,
                run: () => void startScreenShare(k),
              })),
            )
      }
    >
      <Icon name="share" />
    </button>
  );
}

/** Camera on/off (the call stage and the voice bar). */
export function CameraButton(props: { class?: string }) {
  return (
    <button
      class={props.class ?? "call-camera"}
      classList={{ on: !!ownCamera() }}
      title={ownCamera() ? "Turn off camera" : "Turn on camera"}
      aria-label={ownCamera() ? "Turn off camera" : "Turn on camera"}
      aria-pressed={!!ownCamera()}
      disabled={cameraSwitching()}
      onClick={() => void setCamera(!ownCamera())}
    >
      <Icon name={ownCamera() ? "video" : "videoOff"} />
    </button>
  );
}

/** The header's call button: a call (DMs), or connect/disconnect (`voice`: a voice channel). */
export function CallButton(props: { roomId: string; voice?: boolean }) {
  const here = () => inCall(props.roomId);
  // a call in another chat (another voice channel: you just move over)
  const busy = () => !!activeCall() && !here() && !(props.voice && activeCall()!.voice);
  const join = () => !here() && callGoingOn(props.roomId); // they're in a call here
  return (
    <button
      class="icon glass"
      classList={{ "call-live": join() }}
      title={
        props.voice
          ? here() ? "Disconnect" : busy() ? "You're in another call" : "Join voice"
          : here() ? "Hang up" : busy() ? "You're in another call" : join() ? "Join call" : "Call"
      }
      aria-pressed={here()}
      disabled={busy()}
      onClick={() => (here() ? void hangUp() : props.voice ? void joinVoice(props.roomId) : startCall(props.roomId))}
    >
      <Icon name="phone" />
    </button>
  );
}

/** Put in a chat's .room-view: shows the call stage while that chat has the
 *  call, and plays it closing after a hang-up. */
export function CallHost(props: { room: Room; me: Room }) {
  // Voice channels have no stage (you show under the channel in the list,
  // with the voice bar at the bottom of the sidebar) until a camera is on.
  const here = () =>
    inCall(props.room.id) &&
    (props.room.channel !== "voice" ||
      !!ownCamera() ||
      !!ownScreen() ||
      Object.keys(videoFeeds()).length > 0 ||
      Object.keys(screenFeeds()).length > 0);
  // Coming back to a chat mid-call shows it already open; a new call grows.
  let instant = here();
  const [shown, setShown] = createSignal(here());
  createEffect(on(here, (on) => on && setShown(true), { defer: true }));
  return (
    <Show when={shown()}>
      <CallStage
        room={props.room}
        me={props.me}
        stage={activeCall()?.stage ?? "calling"}
        open={here()}
        instant={instant}
        onHangUp={hangUp}
        onGone={() => {
          instant = false;
          setShown(false);
        }}
      />
    </Show>
  );
}
