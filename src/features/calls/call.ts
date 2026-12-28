// Voice calls: MatrixRTC with LiveKit, compatible with Element Call / Element X
// / Cinny. Rust (src-tauri/src/matrix/rtc.rs) does the Matrix side: membership, the
// LiveKit token, ringing, and sharing media keys. Here we connect to LiveKit,
// send the microphone (and camera, video.ts), play the others, and give
// LiveKit's end-to-end encryption worker everyone's keys.
//
// Stages:  incoming (they ring us) -> connecting -> connected
//          calling (we ring them)  ----------------> connected

import { createEffect, createRoot, createSignal, on } from "solid-js";
import {
  BaseKeyProvider,
  LocalVideoTrack,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type TrackPublication,
} from "livekit-client";
import E2EEWorker from "livekit-client/e2ee-worker?worker";
import { api, events } from "@/platform";
import { errorText } from "@/utils/errorText";
import type { CallMembers, Channel, Server } from "@/types";
import { callVolume, onCallVolume, openMic, outputContext, type Mic } from "@/features/calls/audio";
import { userVolume } from "@/features/calls/userVolumes";
import { fitScreen } from "@/features/calls/screenFit";
import { startFast } from "@/features/calls/shareSpeed";
import { recordCall } from "@/features/calls/callReport";
import { startRinging, stopRinging } from "@/features/calls/ringer";
import { followNode, followTrack, onTalking, stopAll as stopFollowing } from "@/features/calls/speech";
import { CAMERA, clearFeeds, fakeCamera, fakeScreen, openCamera, screenFeeds, setFeed, setScreen, stopStream, videoFeeds } from "@/features/calls/video";

export type CallStage = "incoming" | "calling" | "connecting" | "connected";

/** A voice channel and the server it's in. */
export type VoicePlace = { server: Server; channel: Channel };

export type Call = {
  roomId: string;
  stage: CallStage;
  /** When the call started (ringing), for a timer once connected. */
  startedAt: number;
  /** A voice channel: no ringing, and it stays up when you're alone in it. */
  voice?: boolean;
  /** Which voice channel and server (for the voice bar), when known. */
  place?: VoicePlace;
};

const [call, setCall] = createSignal<Call | null>(null);
/** Who else is in each room's call (user IDs), as Matrix says. */
const [members, setMembers] = createSignal<Record<string, string[]>>({});

/** The call in progress (or ringing), if any. */
export const activeCall = call;
/** Whether `roomId` has the call in progress (or ringing). */
export const inCall = (roomId: string) => call()?.roomId === roomId;
/** Others are in a call in `roomId` (that we may not be in). */
export const callGoingOn = (roomId: string) => (members()[roomId]?.length ?? 0) > 0;
/** Who else is in `roomId`'s call (user IDs). */
export const callMembers = (roomId: string): string[] => members()[roomId] ?? [];

// Who has their mic off / is deafened, per room's call: from their call
// membership (Hyper users; everyone sees it), plus, in your own call, LiveKit's
// own mic mute (so Element Call users show muted too).
const [statuses, setStatuses] = createSignal<Record<string, { muted: string[]; deafened: string[] }>>({});
const [lkMuted, setLkMuted] = createSignal<ReadonlySet<string>>(new Set());
/** `userId` is in `roomId`'s call with their mic off (or deafened). */
export const personMuted = (roomId: string, userId: string) =>
  !!statuses()[roomId]?.muted.includes(userId) || (inCall(roomId) && lkMuted().has(userId));
/** `userId` is in `roomId`'s call and deafened. */
export const personDeafened = (roomId: string, userId: string) => !!statuses()[roomId]?.deafened.includes(userId);
function setLk(userId: string, on: boolean) {
  setLkMuted((s) => {
    if (s.has(userId) === on) return s;
    const next = new Set(s);
    if (on) next.add(userId);
    else next.delete(userId);
    return next;
  });
}

/** Who is talking right now in your call (user IDs, you included). */
const [speakers, setSpeakers] = createSignal<ReadonlySet<string>>(new Set());
/** Whether `userId` is talking in your call right now. */
export const isSpeaking = (userId: string) => speakers().has(userId);
/** LiveKit identities are "@user:server:DEVICE": the user ID is all but the last part. */
const userOf = (identity: string) => identity.slice(0, identity.lastIndexOf(":"));
onTalking(setSpeakers);
/** Stops following each remote track's loudness. */
const unfollow = new Map<RemoteTrack, () => void>();

/** Ringing out for this long without an answer gives up, without a word. */
const NO_ANSWER_MS = 45_000;

let report: (message: string) => void = (m) => console.error(m);
/** Where call errors are shown. */
export function onCallError(fn: (message: string) => void) {
  report = fn;
}

// Playground: no backend, just walk through the stages.
let fake = false;
/** The call now is a made-up one (simulateIncoming), even in the real app. */
let fakeCall = false;
const isFake = () => fake || fakeCall;
let fakeMe = "";
/** `me`: your user ID, so the playground can pretend you talk too. */
export function useFakeCalls(me = "") {
  fake = true;
  fakeMe = me;
}
let fakeTalk: number | undefined;
/** Who's on the other end of a fake one-to-one call (for their test camera). */
let fakeOther: { userId: string; name: string } | null = null;
const fakePeople = (roomId: string) =>
  fakeOther ? [fakeOther] : callMembers(roomId).map((id) => ({ userId: id, name: id.replace(/^@/, "").split(":")[0] }));
/** Dev tool (fake calls): the other person's camera on or off. Off to start
 *  with: they show as their normal avatar until you switch it on. */
export function toggleFakeCamera() {
  const c = call();
  if (!c || !isFake()) return;
  const who = fakePeople(c.roomId)[0];
  if (!who) return;
  const on = videoFeeds()[who.userId];
  if (on) {
    stopStream(on);
    setFeed(who.userId, null);
  } else setFeed(who.userId, fakeCamera(who.userId, who.name));
}
/** Dev tool (fake calls): the other person shares their screen, or stops. */
export function toggleFakeScreen() {
  const c = call();
  if (!c || !isFake()) return;
  const who = fakePeople(c.roomId)[0];
  if (!who) return;
  const on = screenFeeds()[who.userId];
  if (on) {
    stopStream(on);
    setScreen(who.userId, null);
  } else setScreen(who.userId, fakeScreen(who.userId, `${who.name}'s screen`));
}
/** Whether the call now is a made-up one (dev tools). */
export const inFakeCall = () => !!call() && isFake();
/** Playground: people (you included) start and stop talking at random. */
function fakeSpeaking(roomId: string) {
  clearInterval(fakeTalk);
  fakeTalk = window.setInterval(() => {
    if (call()?.roomId !== roomId) return;
    const everyone = [...(silenced() ? [] : [fakeMe]), ...callMembers(roomId)].filter(Boolean);
    setSpeakers(new Set(everyone.filter(() => Math.random() < 0.35)));
  }, 700);
}
/** Playground: pretend these people are in `roomId`'s call (a voice channel). */
export function simulateMembers(roomId: string, userIds: string[], status: { muted?: string[]; deafened?: string[] } = {}) {
  setMembers((all) => ({ ...all, [roomId]: userIds }));
  setStatuses((all) => ({ ...all, [roomId]: { muted: status.muted ?? [], deafened: status.deafened ?? [] } }));
}
/** Pretend `roomId` is calling us (playground, and the Receive fake call dev
 *  tool). Answering it connects to nothing: you're in it alone until you hang up. */
export function simulateIncoming(roomId: string, from?: { userId: string; name: string }) {
  if (call()) return;
  fakeCall = true;
  fakeOther = from ?? null;
  setCall({ roomId, stage: "incoming", startedAt: Date.now() });
  startRinging("in");
}

// --------------------------------------------------------------- media keys

/** Per-participant keys, as Element Call uses them (not one shared key). */
class MatrixKeyProvider extends BaseKeyProvider {
  constructor() {
    super({ ratchetWindowSize: 10, keyringSize: 256 });
  }
  async setKey(identity: string, key: string, index: number) {
    const material = await crypto.subtle.importKey("raw", fromBase64(key), "HKDF", false, ["deriveBits", "deriveKey"]);
    this.onSetEncryptionKey(material, identity, index);
  }
}

function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const std = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// ------------------------------------------------------------- the session

let room: Room | null = null;
let keys: MatrixKeyProvider | null = null;
/**
 * Media keys that came in while we were still joining (the others resend
 * theirs the moment our membership lands, which can beat callJoin's answer
 * here). Dropping them meant silence: a rejoin after closing the app
 * couldn't hear anyone. Applied once the key provider is up.
 */
let earlyKeys: { roomId: string; identity: string; key: string; index: number }[] = [];
let worker: Worker | null = null;
let noAnswer: number | undefined;
/** Calls we declined: don't ring again for them while they last. */
const declined = new Set<string>();
/** Audio elements of the others' tracks (LiveKit plays them through mixContext). */
const players = new Set<HTMLMediaElement>();
/**
 * The others play through Web Audio (LiveKit's webAudioMix), so each person
 * can be turned up past 100%: call volume × their own volume (userVolumes.ts),
 * nothing while deafened. One context for every call, on the chosen output.
 */
let mixContext: AudioContext | null = null;
/** Web Audio can start suspended (no click yet since the app opened): wake it
 *  now, or else at the next click or key, so the others are heard. */
function resumeMix() {
  const c = mixContext;
  if (!c || c.state === "running") return;
  void c.resume().catch(() => {});
  const retry = () => void c.resume().catch(() => {});
  window.addEventListener("pointerdown", retry, { once: true, capture: true });
  window.addEventListener("keydown", retry, { once: true, capture: true });
}
function applyVolumes() {
  if (!room) return;
  for (const p of room.remoteParticipants.values()) {
    p.setVolume(deafened() ? 0 : callVolume() * userVolume(userOf(p.identity)));
  }
}
onCallVolume(() => applyVolumes());
// someone's volume changed (here, or synced from another device)
createRoot(() => {
  createEffect(() => {
    userVolume(""); // subscribe to the volumes even before there's a call
    applyVolumes();
  });
});
/** Our microphone, through the volume stage. */
let mic: Mic | null = null;
let callGeneration = 0;

// Mute and deafen (Discord style): they carry over from call to call.
// Deafening also mutes you; undeafening puts your mic back how it was.
const [muted, setMutedSignal] = createSignal(false);
const [deafened, setDeafenedSignal] = createSignal(false);
/** You chose to mute your mic. */
export const micMuted = muted;
/** You can't hear the others (and they can't hear you). */
export const deafenedNow = deafened;
/** Whether the others can't hear you right now (muted, or deafened). */
export const silenced = () => muted() || deafened();
// Your mute/deafen, shown to the others (in your call membership; a beat
// later, so quick toggling sends once).
let statusTimer: number | undefined;
createRoot(() =>
  createEffect(
    on([muted, deafened], ([m, d]) => {
      clearTimeout(statusTimer);
      if (!room || isFake()) return;
      statusTimer = window.setTimeout(() => void api.callSetStatus(m, d).catch(() => {}), 400);
    }, { defer: true }),
  ),
);

function applyMute() {
  const pub = room?.localParticipant.getTrackPublication(Track.Source.Microphone);
  if (pub) void (silenced() ? pub.mute() : pub.unmute()).catch(() => {});
  else if (mic) mic.track.enabled = !silenced();
}
function applyDeafen() {
  applyVolumes();
}
export function setMicMuted(on: boolean) {
  // Unmuting while deafened undeafens too (you'd expect to be heard).
  if (!on && deafened()) {
    setDeafenedSignal(false);
    applyDeafen();
  }
  setMutedSignal(on);
  applyMute();
}
export function setDeafened(on: boolean) {
  setDeafenedSignal(on);
  applyDeafen();
  applyMute();
}

// ------------------------------------------------------------------ camera

const [myCamera, setMyCamera] = createSignal<MediaStream | null>(null);
const [cameraBusy, setCameraBusy] = createSignal(false);
/** Your own camera while it's on (for your preview tile). */
export const ownCamera = myCamera;
/** The camera is opening or closing. */
export const cameraSwitching = cameraBusy;
let published: LocalVideoTrack | null = null;

/** Send your camera into the room (once connected). */
async function publishCamera() {
  const stream = myCamera();
  if (!room || !stream || published) return;
  const track = new LocalVideoTrack(stream.getVideoTracks()[0], undefined, true);
  published = track;
  await room.localParticipant.publishTrack(track, {
    source: Track.Source.Camera,
    name: "camera",
    simulcast: true,
    videoCodec: VIDEO_CODEC,
    // Full HD at a proper bitrate (LiveKit's h1080 preset is thin), plus
    // 360p and 720p copies for small tiles and slow connections.
    videoEncoding: { maxBitrate: 3_500_000, maxFramerate: 30, priority: "high" },
    videoSimulcastLayers: [VideoPresets.h360, VideoPresets.h720],
  });
}
async function unpublishCamera() {
  const track = published;
  published = null;
  if (track && room) await room.localParticipant.unpublishTrack(track, false).catch(() => {});
}

/** Turn your camera on or off in the call. Fake calls (and no camera at all
 *  in a fake call) use a test pattern, so it can be tried anywhere. */
export async function setCamera(on: boolean) {
  if (!call() || cameraBusy() || on === !!myCamera()) return;
  setCameraBusy(true);
  try {
    if (on) {
      let stream: MediaStream;
      try {
        stream = await openCamera();
      } catch (e) {
        if (!isFake()) throw e;
        stream = fakeCamera(fakeMe || "@me", "me", "You (no camera found)");
      }
      if (!call()) return stopStream(stream); // hung up meanwhile
      setMyCamera(stream);
      await publishCamera();
    } else {
      await unpublishCamera();
      stopStream(myCamera());
      setMyCamera(null);
    }
  } catch (e) {
    report(`Couldn't turn on your camera: ${errorText(e)}`);
  } finally {
    setCameraBusy(false);
  }
}

/** Someone's camera or shared screen arrived, or came back (unmuted). */
function videoIn(track: RemoteTrack | undefined, who: RemoteParticipant) {
  if (!track || track.kind !== Track.Kind.Video) return;
  const stream = new MediaStream([track.mediaStreamTrack]);
  if (track.source === Track.Source.Camera) setFeed(userOf(who.identity), stream);
  else if (track.source === Track.Source.ScreenShare) setScreen(userOf(who.identity), stream);
}
function videoOut(pub: TrackPublication, who: RemoteParticipant) {
  if (pub.kind !== Track.Kind.Video) return;
  if (pub.source === Track.Source.Camera) setFeed(userOf(who.identity), null);
  else if (pub.source === Track.Source.ScreenShare) setScreen(userOf(who.identity), null);
}

// ------------------------------------------------------------ screen share

/**
 * H.264, not VP8: Windows (and most GPUs) encode it in hardware, where VP8 is
 * encoded on the CPU, which can't keep up with 1440p60 and quietly drops
 * the resolution and frame rate. LiveKit's end-to-end encryption handles
 * H.264, and every client (Element Call, Element X) can play it.
 */
const VIDEO_CODEC = "h264" as const;

export type ShareQuality = "text" | "smooth" | "gaming" | "source";
/**
 * What sharing your screen sends. On a slow connection all of them drop frames
 * before size: Text always keeps every pixel, the others go down to 720p at
 * most (screenFit.ts). End-to-end encrypted, like the rest of the call.
 */
export const SHARE_QUALITY: Record<
  ShareQuality,
  { label: string; hint: string; width: number; height: number; fps: number; bitrate: number; content: "detail" | "motion" }
> = {
  text: { label: "Text & slides", hint: "1080p · 15 fps", width: 1920, height: 1080, fps: 15, bitrate: 3_000_000, content: "detail" },
  smooth: { label: "Smooth", hint: "1080p · 30 fps", width: 1920, height: 1080, fps: 30, bitrate: 6_000_000, content: "motion" },
  gaming: { label: "Gaming", hint: "1080p · 60 fps", width: 1920, height: 1080, fps: 60, bitrate: 9_000_000, content: "motion" },
  source: { label: "Source", hint: "Up to 1440p · 60 fps", width: 2560, height: 1440, fps: 60, bitrate: 14_000_000, content: "motion" },
};

const [myScreen, setMyScreen] = createSignal<MediaStream | null>(null);
const [screenBusy, setScreenBusy] = createSignal(false);
let shareQuality: ShareQuality = "smooth";
/** Your own shared screen while you share (for your preview). */
export const ownScreen = myScreen;
/** Starting or stopping a screen share. */
export const screenSwitching = screenBusy;
let publishedScreen: LocalVideoTrack | null = null;
let stopFitting: (() => void) | null = null;
let stopRecording: (() => void) | null = null;

async function publishScreen() {
  const stream = myScreen();
  if (!room || !stream || publishedScreen) return;
  const q = SHARE_QUALITY[shareQuality];
  const track = new LocalVideoTrack(stream.getVideoTracks()[0], undefined, true);
  publishedScreen = track;
  startFast(q.bitrate);
  await room.localParticipant.publishTrack(track, {
    source: Track.Source.ScreenShare,
    name: "screen",
    simulcast: false, // one full-quality picture: viewers want to read it
    videoCodec: VIDEO_CODEC,
    // LiveKit reads screenShareEncoding for screen shares and ignores
    // videoEncoding: without it every share went out at its 1080p default,
    // 15 fps and 2.5 Mbps, whatever quality was picked.
    screenShareEncoding: { maxBitrate: q.bitrate, maxFramerate: q.fps, priority: "high" },
    degradationPreference: "maintain-resolution",
  });
  if (publishedScreen === track && track.sender && q.content === "motion") stopFitting = fitScreen(track.sender);
}

/** Share your screen (or a window) at `quality`. The system's own picker
 *  chooses what. Fake calls fall back to a test screen if it can't open. */
export async function startScreenShare(quality: ShareQuality) {
  if (!call() || screenBusy() || myScreen()) return;
  setScreenBusy(true);
  shareQuality = quality;
  const q = SHARE_QUALITY[quality];
  try {
    let stream: MediaStream;
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen sharing isn't available here");
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.fps, max: q.fps } },
        audio: false,
      });
    } catch (e) {
      // you closed the picker: nothing to say
      if (e instanceof DOMException && e.name === "NotAllowedError" && !isFake()) return;
      if (!isFake()) throw e;
      stream = fakeScreen(fakeMe || "@me", "Your screen (test)", q.fps);
    }
    if (!call()) return stopStream(stream); // hung up meanwhile
    const track = stream.getVideoTracks()[0];
    track.contentHint = q.content;
    // "Stop sharing" in the system's own bar
    track.addEventListener("ended", () => void stopScreenShare());
    setMyScreen(stream);
    await publishScreen();
  } catch (e) {
    report(`Couldn't share your screen: ${errorText(e)}`);
  } finally {
    setScreenBusy(false);
  }
}

export async function stopScreenShare() {
  const stream = myScreen();
  if (!stream) return;
  const track = publishedScreen;
  publishedScreen = null;
  startFast(0);
  stopFitting?.();
  stopFitting = null;
  setMyScreen(null);
  if (track && room) await room.localParticipant.unpublishTrack(track, false).catch(() => {});
  stopStream(stream);
}

/**
 * Start a call in a room (or join the one going on there). `voice`: it's a
 * voice channel, which you just drop into: nobody is rung.
 */
export function startCall(roomId: string, opts: { voice?: boolean; place?: VoicePlace } = {}) {
  if (call()) return; // one call at a time
  const voice = !!opts.voice;
  const joining = voice || callGoingOn(roomId);
  setCall({ roomId, stage: joining ? "connecting" : "calling", startedAt: Date.now(), voice, place: opts.place });
  if (!joining) startRinging("out");
  void connect(roomId, !joining);
}

/** Answer the call that's ringing. */
export function answer() {
  const c = call();
  if (c?.stage !== "incoming") return;
  stopRinging();
  setCall({ ...c, stage: "connecting" });
  void connect(c.roomId, false);
}

/** Don't take the call that's ringing. */
export function decline() {
  const c = call();
  if (c?.stage !== "incoming") return;
  if (!fakeCall) declined.add(c.roomId);
  fakeCall = false;
  stopRinging();
  setCall(null);
}

export function hangUp(): Promise<void> {
  if (!call()) return Promise.resolve();
  stopRinging();
  clearTimeout(noAnswer);
  setCall(null);
  const down = teardown();
  const left = isFake() ? Promise.resolve() : api.callLeave().catch((e) => report(errorText(e)));
  fakeCall = false;
  return Promise.all([down, left]).then(() => {});
}

/** Drop into a voice channel, leaving the voice channel you're in first
 *  (Discord style). A ringing or one-to-one call elsewhere is left alone. */
export async function joinVoice(roomId: string, place?: VoicePlace) {
  const c = call();
  if (c?.roomId === roomId || (c && !c.voice)) return;
  if (c) await hangUp();
  if (!call()) startCall(roomId, { voice: true, place });
}

async function connect(roomId: string, ring: boolean) {
  if (isFake()) {
    noAnswer = window.setTimeout(() => {
      if (call()?.roomId === roomId) connected();
    }, 2500);
    fakeSpeaking(roomId);
    return;
  }
  const generation = ++callGeneration;
  const cancelled = () => generation !== callGeneration;
  async function capture() {
    const input = await openMic();
    if (cancelled()) {
      input.stop();
      return null;
    }
    mic = input;
    return input;
  }
  try {
    // Ask inside the browser's join gesture, before Matrix and LiveKit signaling.
    const early = import.meta.env.MODE === "web" ? await capture() : null;
    if (cancelled()) return;
    const joined = await api.callJoin(roomId, ring, muted(), deafened());
    if (cancelled()) {
      if (import.meta.env.MODE !== "web" && !call()) void api.callLeave();
      return;
    }

    keys = new MatrixKeyProvider();
    worker = new E2EEWorker();
    room = new Room({
      e2ee: { keyProvider: keys, worker },
      // only send the camera sizes someone is watching
      dynacast: true,
      webAudioMix: { audioContext: (mixContext ??= outputContext()) },
      videoCaptureDefaults: { resolution: { width: CAMERA.width, height: CAMERA.height, frameRate: CAMERA.frameRate } },
    });
    const provider = keys;
    await provider.setKey(joined.identity, joined.key, 0);
    for (const k of joined.keys) await provider.setKey(k.identity, k.key, k.index);
    for (const k of earlyKeys.filter((k) => k.roomId === roomId)) await provider.setKey(k.identity, k.key, k.index);
    if (cancelled()) return;
    earlyKeys = [];
    await room.setE2EEEnabled(true);
    if (cancelled()) return;

    room
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, who: RemoteParticipant) => {
        if (track.kind === Track.Kind.Video) return videoIn(track, who);
        if (track.kind !== Track.Kind.Audio) return;
        // Who's talking: read from the audio here (see speech.ts).
        unfollow.get(track)?.();
        unfollow.set(track, followTrack(`${userOf(who.identity)}|${track.sid}`, track.mediaStreamTrack));
        resumeMix();
        const el = track.attach(); // muted by LiveKit: the sound goes through mixContext
        el.hidden = true;
        document.body.append(el);
        players.add(el);
        applyVolumes();
      })
      .on(RoomEvent.TrackMuted, (pub, who) => {
        if (who === room?.localParticipant) return;
        if (pub.source === Track.Source.Microphone) return setLk(userOf(who.identity), true);
        videoOut(pub, who as RemoteParticipant);
      })
      .on(RoomEvent.TrackUnmuted, (pub, who) => {
        if (who === room?.localParticipant) return;
        if (pub.source === Track.Source.Microphone) return setLk(userOf(who.identity), false);
        videoIn(pub.track as RemoteTrack | undefined, who as RemoteParticipant);
      })
      .on(RoomEvent.TrackPublished, (pub, who) => {
        if (pub.source === Track.Source.Microphone) setLk(userOf(who.identity), pub.isMuted);
      })
      .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, pub: RemoteTrackPublication, who: RemoteParticipant) => {
        if (track.kind === Track.Kind.Video) return videoOut(pub, who);
        unfollow.get(track)?.();
        unfollow.delete(track);
        for (const el of track.detach()) {
          el.remove();
          players.delete(el);
        }
      })
      .on(RoomEvent.ParticipantConnected, () => connected())
      .on(RoomEvent.ParticipantDisconnected, () => {
        // In a one-to-one call, the other person leaving ends it (a voice
        // channel stays open with just you in it).
        if (room && room.remoteParticipants.size === 0 && call()?.stage === "connected" && !call()?.voice) hangUp();
      })
      .on(RoomEvent.Disconnected, () => {
        if (!cancelled()) hangUp();
      });

    await room.connect(joined.url, joined.jwt);
    if (cancelled()) return;
    stopRecording = recordCall(room, () => SHARE_QUALITY[shareQuality].label);
    const input = early ?? (await capture());
    if (!input || cancelled()) return;
    input.track.enabled = !silenced();
    await room.localParticipant.publishTrack(input.track, { source: Track.Source.Microphone, name: "microphone" });
    if (cancelled()) return;
    applyMute(); // muted or deafened before joining
    await publishCamera(); // turned on while it was still connecting
    await publishScreen();
    if (cancelled()) return;
    followNode(`${userOf(room.localParticipant.identity)}|mic`, input.context, input.output, () => !silenced());
    if (room.remoteParticipants.size > 0 || call()?.voice) connected();
    else if (ring) {
      noAnswer = window.setTimeout(() => {
        if (call()?.stage === "calling") hangUp();
      }, NO_ANSWER_MS);
    }
  } catch (e) {
    if (cancelled()) return;
    report(`Call failed: ${errorText(e)}`);
    hangUp();
  }
}

function connected() {
  const c = call();
  if (!c || c.stage === "connected") return;
  stopRinging();
  clearTimeout(noAnswer);
  setCall({ ...c, stage: "connected", startedAt: Date.now() });
}

async function teardown() {
  callGeneration++;
  clearInterval(fakeTalk);
  fakeOther = null;
  // cameras: yours goes off with the call (it doesn't carry over, unlike mute)
  published = null;
  stopStream(myCamera());
  setMyCamera(null);
  publishedScreen = null;
  startFast(0);
  stopFitting?.();
  stopFitting = null;
  stopStream(myScreen());
  setMyScreen(null);
  for (const s of [...Object.values(videoFeeds()), ...Object.values(screenFeeds())]) stopStream(s);
  clearFeeds();
  stopFollowing();
  unfollow.clear();
  setSpeakers(new Set<string>());
  stopRecording?.();
  stopRecording = null;
  const r = room;
  room = null;
  keys = null;
  earlyKeys = [];
  setLkMuted(new Set<string>());
  for (const el of players) el.remove();
  players.clear();
  mic?.stop();
  mic = null;
  const oldWorker = worker;
  worker = null;
  if (r) await r.disconnect().catch(() => {});
  oldWorker?.terminate();
}

// ------------------------------------------------------- what Matrix tells us

/**
 * Follow calls in your chats. `isChat`: whether a room is one of your chats
 * (only those ring). Returns a function that stops following.
 */
export function followCalls(isChat: (roomId: string) => boolean): () => void {
  const offMembers = events.callMembers((m) => onMembers(m, isChat));
  const offKey = events.callKey((roomId, k) => {
    if (call()?.roomId !== roomId) return;
    if (keys) void keys.setKey(k.identity, k.key, k.index);
    else earlyKeys.push({ roomId, identity: k.identity, key: k.key, index: k.index });
  });
  // The room is gone for you (its server deleted, or you were removed): the
  // media server would carry on, so hang up here.
  const offEnded = events.callEnded((e) => {
    if (call()?.roomId !== e.roomId) return;
    if (e.removed) report(e.reason ? `The call ended: ${e.reason}.` : "The call ended: you were removed from it.");
    void hangUp();
  });
  return () => {
    offMembers.then((off) => off());
    offKey.then((off) => off());
    offEnded.then((off) => off());
  };
}

function onMembers(m: CallMembers, isChat: (roomId: string) => boolean) {
  setMembers((all) => ({ ...all, [m.roomId]: m.others }));
  setStatuses((all) => ({ ...all, [m.roomId]: { muted: m.muted ?? [], deafened: m.deafened ?? [] } }));
  const c = call();
  if (m.others.length === 0) {
    declined.delete(m.roomId);
    // The caller gave up before we answered.
    if (c?.roomId === m.roomId && c.stage === "incoming") {
      stopRinging();
      setCall(null);
    }
    return;
  }
  if (!c && m.fresh && isChat(m.roomId) && !declined.has(m.roomId)) {
    setCall({ roomId: m.roomId, stage: "incoming", startedAt: Date.now() });
    startRinging("in");
  }
}

// ------------------------------------------------------------- call stats

/** One video in the call, as WebRTC really sends or plays it (dev tool). */
export type VideoStat = {
  who: string;
  what: "camera" | "screen";
  out: boolean;
  width?: number;
  height?: number;
  fps?: number;
  kbps?: number;
  codec?: string;
  /** "hardware" / "software", and the encoder or decoder's own name. */
  engine?: string;
  /** Why the sender is sending less than it was asked for ("cpu", "bandwidth"). */
  limited?: string;
  test?: boolean;
};
const lastBytes = new Map<string, { bytes: number; at: number }>();
function rate(key: string, bytes: number, at: number): number | undefined {
  const before = lastBytes.get(key);
  lastBytes.set(key, { bytes, at });
  if (!before || at <= before.at) return undefined;
  return Math.round(((bytes - before.bytes) * 8) / (at - before.at)); // bytes per ms → kbit/s
}
type Report = Record<string, unknown> & { type: string; id: string };
function readRtp(stats: RTCStatsReport, type: "outbound-rtp" | "inbound-rtp", key: string): Partial<VideoStat> {
  const all = [...stats.values()] as Report[];
  // simulcast: the biggest copy being sent
  const rtp = all
    .filter((r) => r.type === type && r.kind === "video")
    .sort((a, b) => ((b.frameWidth as number) ?? 0) - ((a.frameWidth as number) ?? 0))[0];
  if (!rtp) return {};
  const codec = all.find((r) => r.id === rtp.codecId)?.mimeType as string | undefined;
  const impl = (type === "outbound-rtp" ? rtp.encoderImplementation : rtp.decoderImplementation) as string | undefined;
  const efficient = (type === "outbound-rtp" ? rtp.powerEfficientEncoder : rtp.powerEfficientDecoder) as boolean | undefined;
  const bytes = all
    .filter((r) => r.type === type && r.kind === "video")
    .reduce((n, r) => n + (((type === "outbound-rtp" ? r.bytesSent : r.bytesReceived) as number) ?? 0), 0);
  const reason = rtp.qualityLimitationReason as string | undefined;
  return {
    width: rtp.frameWidth as number | undefined,
    height: rtp.frameHeight as number | undefined,
    fps: rtp.framesPerSecond as number | undefined,
    kbps: rate(key, bytes, rtp.timestamp as number),
    codec: codec?.replace(/^video\//, ""),
    engine: [efficient === undefined ? undefined : efficient ? "hardware" : "software", impl].filter(Boolean).join(" · ") || undefined,
    limited: reason && reason !== "none" ? reason : undefined,
  };
}
function testStat(who: string, what: VideoStat["what"], out: boolean, s: MediaStream): VideoStat {
  const t = s.getVideoTracks()[0]?.getSettings() ?? {};
  return { who, what, out, width: t.width, height: t.height, fps: t.frameRate, test: true };
}

/** Every video in your call now: yours going out, the others' coming in. */
export async function videoStats(): Promise<VideoStat[]> {
  const out: VideoStat[] = [];
  if (!room) {
    // fake call: the test pictures as they're drawn
    if (myCamera()) out.push(testStat("You", "camera", true, myCamera()!));
    if (myScreen()) out.push(testStat("You", "screen", true, myScreen()!));
    for (const [id, s] of Object.entries(videoFeeds())) out.push(testStat(id, "camera", false, s));
    for (const [id, s] of Object.entries(screenFeeds())) out.push(testStat(id, "screen", false, s));
    return out;
  }
  for (const [track, what] of [[published, "camera"], [publishedScreen, "screen"]] as const) {
    const stats = await track?.sender?.getStats().catch(() => undefined);
    if (stats) out.push({ who: "You", what, out: true, ...readRtp(stats, "outbound-rtp", `out:${what}`) });
  }
  for (const p of room.remoteParticipants.values()) {
    for (const pub of p.videoTrackPublications.values()) {
      const track = pub.track as RemoteTrack | undefined;
      const stats = await track?.receiver?.getStats().catch(() => undefined);
      if (!stats) continue;
      const what = pub.source === Track.Source.ScreenShare ? "screen" : "camera";
      out.push({ who: userOf(p.identity), what, out: false, ...readRtp(stats, "inbound-rtp", `in:${p.identity}:${pub.trackSid}`) });
    }
  }
  return out;
}
