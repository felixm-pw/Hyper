// Audio settings (kept in localStorage) and the microphone, shared by calls
// and voice notes: the chosen input device, cleaned up (voiceFilter.ts), through
// a volume (gain) stage.
// Also the chosen output device, which everything Hyper plays goes to.

import { createSignal } from "solid-js";
import {
  autoLevel, createGate, createStrong, echoCancel, onVoiceSettings, strongFailed, strongLoaded, usedMode, VOICE_RATE,
  voiceSettingsChanged, type Filter, type GateLevel,
} from "@/features/calls/voiceFilter";
import { saveSetting, synced } from "@/features/settings/settingsSync";
import { DEFAULTS, soundBytes, upgradeSoundId } from "@/features/notifications/sounds";

/** A number setting; `sync`: it follows your account (not for this computer's mic). */
function numberPref(key: string, fallback: number, sync = true) {
  const parse = (raw: string | null) => (raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : fallback);
  const [get, set] = createSignal(parse(localStorage.getItem(key)));
  if (sync) synced(key, (raw) => set(parse(raw)));
  return [
    get,
    (v: number) => {
      if (sync) saveSetting(key, String(v));
      else localStorage.setItem(key, String(v));
      set(v);
    },
  ] as const;
}

/** Microphone volume: 0 to 2 (1 = as captured). */
export const [micGain, setMicGainPref] = numberPref("hyper.audio.micGain", 1, false);
/** Volume of the people you're in a call with: 0 to 1. */
export const [callVolume, setCallVolumePref] = numberPref("hyper.audio.callVolume", 1);
/** Notification sounds, 0 (off) to 1. */
export const [ringVolume, setRingVolume] = numberPref("hyper.audio.ringVolume", 0.1);
export const [ringbackVolume, setRingbackVolume] = numberPref("hyper.audio.ringbackVolume", 0.1);
export const [messageVolume, setMessageVolume] = numberPref("hyper.audio.messageVolume", 0.1);

const MIC_DEVICE = "hyper.audio.micDevice";
const [micDevice, setMicDevicePref] = createSignal(localStorage.getItem(MIC_DEVICE) ?? "");
/** The chosen microphone's device ID ("" = the system default). */
export { micDevice };
export function setMicDevice(id: string) {
  localStorage.setItem(MIC_DEVICE, id);
  setMicDevicePref(id);
  voiceSettingsChanged(); // a call in progress moves over
}

// ------------------------------------------------------------ output device

const SPEAKER_DEVICE = "hyper.audio.speakerDevice";
const [speakerDevice, setSpeakerDevicePref] = createSignal(localStorage.getItem(SPEAKER_DEVICE) ?? "");
/** The chosen output's device ID ("" = the system default). */
export { speakerDevice };
/** WebView2 (Windows) can pick one; WebKitGTK (Linux) can't yet: there it's the system's. */
export const canPickSpeaker = "setSinkId" in HTMLMediaElement.prototype;

type Sinkable = { setSinkId?: (id: string) => Promise<void> };
/** Send something that plays to the chosen output; back to the default if it's gone (unplugged). */
function sink(target: Sinkable, id = speakerDevice()) {
  if (!canPickSpeaker || !target.setSinkId) return;
  target.setSinkId(id).catch(() => {
    if (id) target.setSinkId?.("").catch(() => {});
  });
}
const contexts = new Set<AudioContext>();
/** For sounds Hyper plays itself (ringtones, message sounds): an AudioContext on the chosen output. */
export function outputContext(): AudioContext {
  const c = new AudioContext();
  contexts.add(c);
  sink(c as Sinkable);
  return c;
}
/** Play a microphone back to its owner (the mic test), on the chosen output. */
export function hearMic(mic: Mic, on: boolean) {
  if (!on) return mic.output.disconnect(mic.context.destination);
  sink(mic.context as Sinkable);
  mic.output.connect(mic.context.destination);
}
/** For a player that isn't on the page (on the page, they're picked up as they play). */
export function routeOutput(el: HTMLMediaElement) {
  sink(el as Sinkable);
  el.addEventListener("play", () => sink(el as Sinkable));
}
// Everything on the page (calls, voice messages, videos) as it starts playing.
document.addEventListener("play", (e) => e.target instanceof HTMLMediaElement && sink(e.target as Sinkable), true);

export function setSpeakerDevice(id: string) {
  localStorage.setItem(SPEAKER_DEVICE, id);
  setSpeakerDevicePref(id);
  for (const c of contexts) sink(c as Sinkable, id);
  document.querySelectorAll<HTMLMediaElement>("audio, video").forEach((el) => sink(el as Sinkable, id));
}

/** Speakers and headphones to pick from. Names show only once mic access was granted. */
export async function listSpeakers(): Promise<{ id: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "audiooutput" && d.deviceId !== "default" && d.deviceId !== "communications")
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Output ${i + 1}` }));
}

// Open microphones follow the volume slider live.
const gains = new Set<GainNode>();
export function setMicGain(v: number) {
  setMicGainPref(v);
  for (const g of gains) g.gain.value = v;
}

// Playing calls follow the call volume live.
const callVolumeListeners = new Set<(v: number) => void>();
export function onCallVolume(fn: (v: number) => void): () => void {
  callVolumeListeners.add(fn);
  return () => callVolumeListeners.delete(fn);
}
export function setCallVolume(v: number) {
  setCallVolumePref(v);
  for (const fn of callVolumeListeners) fn(v);
}

export type Mic = {
  /** The microphone after everything below: what calls and recordings use. */
  stream: MediaStream;
  track: MediaStreamTrack;
  /** For level meters. */
  context: AudioContext;
  output: AudioNode;
  /** Its level where the voice gate listens, a few times a second (null: stop). */
  onLevel: (fn: ((l: GateLevel) => void) | null) => void;
  stop: () => void;
};

/** Open the chosen microphone. Falls back to the default if it's gone. */
async function capture(processing: MediaTrackConstraints): Promise<MediaStream> {
  const constraints = (deviceId?: string): MediaStreamConstraints => ({
    audio: { deviceId: deviceId ? { exact: deviceId } : undefined, ...processing },
  });
  const selected = micDevice();
  try {
    return await navigator.mediaDevices.getUserMedia(constraints(selected || undefined));
  } catch (e) {
    // Only retry if the saved device disappeared. Never retry a permission denial.
    if (!selected || !(e instanceof DOMException) || !["OverconstrainedError", "NotFoundError"].includes(e.name)) throw e;
    return navigator.mediaDevices.getUserMedia(constraints());
  }
}

/** What the browser itself should do to the sound. Strong does its own, better. */
const processing = (strong: boolean) => ({
  channelCount: 1,
  echoCancellation: echoCancel(),
  noiseSuppression: !strong && usedMode() !== "off",
  autoGainControl: !strong && autoLevel(),
});

/**
 * The microphone, cleaned up: noise suppression, the voice gate, your volume.
 * Settings apply while it's open. It opens at once: if Strong still has to
 * load, the browser's own suppression fills in until then.
 */
export async function openMic(): Promise<Mic> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw Error("Microphone access requires HTTPS or localhost and a browser with audio capture.");
  }
  // Start Web Audio during the click so activation survives the permission dialog.
  let context = new AudioContext({ sampleRate: VOICE_RATE });
  void context.resume().catch(() => {});
  let raw: MediaStream | undefined;
  try {
    let direct = usedMode() === "strong" && strongLoaded();
    let applied = processing(direct);
    let device = micDevice();
    raw = await capture(applied);
    let source: MediaStreamAudioSourceNode;
    let canStrong = true;
    try {
      source = context.createMediaStreamSource(raw);
    } catch {
      // Firefox can't change a microphone's sample rate: use the microphone's.
      void context.close().catch(() => {});
      context = new AudioContext();
      void context.resume().catch(() => {});
      source = context.createMediaStreamSource(raw);
      canStrong = context.sampleRate === VOICE_RATE;
      if (!canStrong && usedMode() === "strong") {
        strongFailed("Strong needs a 48 kHz microphone in this browser, so Standard is on.");
        direct = false;
      }
    }
    const gain = context.createGain();
    gain.gain.value = micGain();
    const out = context.createMediaStreamDestination();
    // Without the gate it still works, so that never stops a call.
    const gate = await createGate(context).catch((e) => (console.warn("[voice] no gate:", e), null));
    const entry: AudioNode = gate?.node ?? gain;
    gate?.node.connect(gain);
    gain.connect(out);
    gains.add(gain);
    source.connect(entry);

    let filter: Filter | null = null;
    let stopped = false;
    let running = false;
    let again = false;
    /** Bring what's open in line with the settings. One at a time; the last one wins. */
    async function retune() {
      gate?.follow(!!filter);
      if (running) return void (again = true);
      running = true;
      try {
        do {
          again = false;
          await apply();
        } while (again && !stopped);
      } catch (e) {
        console.warn("[voice] couldn't change the microphone:", e);
      } finally {
        running = false;
      }
    }
    async function apply() {
      let next = filter;
      const strong = canStrong && usedMode() === "strong";
      if (strong && !filter) {
        try {
          next = await createStrong(context);
        } catch (e) {
          if (stopped) return;
          console.warn("[voice]", e);
          return strongFailed("Strong couldn't be loaded, so Standard is on."); // which brings us back here
        }
      } else if (!strong) next = null;
      if (stopped) return next?.dispose();

      const want = processing(!!next);
      let fresh: MediaStream | null = null;
      const same = (a: MediaTrackConstraints) => (Object.keys(want) as (keyof typeof want)[]).every((k) => k === "channelCount" || a[k] === want[k]);
      if (device !== micDevice() || !same(applied)) {
        const track = raw!.getAudioTracks()[0];
        if (device === micDevice()) await track.applyConstraints(want).catch(() => {});
        // Not every browser changes these on an open microphone: open it again.
        if (device !== micDevice() || !same(track.getSettings())) fresh = await capture(want).catch((e) => (next !== filter && next?.dispose(), Promise.reject(e)));
      }
      if (stopped) {
        fresh?.getTracks().forEach((t) => t.stop());
        return next?.dispose();
      }
      const before = source;
      if (fresh) source = context.createMediaStreamSource(fresh);
      before.disconnect();
      if (filter !== next) filter?.dispose();
      if (next) {
        if (filter !== next) next.node.connect(entry);
        source.connect(next.node);
      } else source.connect(entry);
      if (fresh) {
        raw?.getTracks().forEach((t) => t.stop());
        raw = fresh;
      }
      filter = next;
      gate?.follow(!!filter);
      applied = want;
      device = micDevice();
    }
    const off = onVoiceSettings(() => void retune());
    if (direct || usedMode() === "strong") {
      const ready = retune();
      if (direct) await ready; // its files are here: it takes a moment, not a download
    }

    const track = out.stream.getAudioTracks()[0];
    const at = context;
    return {
      stream: out.stream,
      track,
      context,
      output: gain,
      onLevel: (fn) => gate?.onLevel(fn),
      stop: () => {
        stopped = true;
        off();
        gains.delete(gain);
        filter?.dispose();
        raw?.getTracks().forEach((t) => t.stop());
        track.stop();
        at.close().catch(() => {});
      },
    };
  } catch (e) {
    raw?.getTracks().forEach((t) => t.stop());
    void context.close().catch(() => {});
    if (import.meta.env.MODE === "web" && e instanceof DOMException) {
      if (e.name === "NotAllowedError") throw Error("Microphone blocked. Allow microphone access in the browser’s site settings and your system privacy settings, then try again.");
      if (e.name === "NotFoundError") throw Error("No microphone found. Connect a microphone and try again.");
      if (e.name === "NotReadableError") throw Error("Cannot open the microphone. Check whether another app is using it.");
    }
    throw e;
  }
}

/** Microphones to pick from. Names show only once mic access was granted. */
export async function listMics(): Promise<{ id: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications")
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
}

// ------------------------------------------------------------ message sound

let sfx: AudioContext | null = null;

/** One AudioContext, on the chosen output, for every sound Hyper plays itself. */
export function soundContext(): AudioContext {
  sfx ??= outputContext();
  void sfx.resume();
  return sfx;
}

/** Which sound each plays (ids from sounds.ts). */
function soundPref(key: string, fallback: string) {
  const [get, set] = createSignal(upgradeSoundId(localStorage.getItem(key) ?? fallback, fallback));
  synced(key, (raw) => set(upgradeSoundId(raw ?? fallback, fallback)));
  return [
    get,
    (id: string) => {
      saveSetting(key, id);
      set(id);
    },
  ] as const;
}
export const [messageSound, setMessageSound] = soundPref("hyper.audio.messageSound", DEFAULTS.message);
export const [ringSound, setRingSound] = soundPref("hyper.audio.ringSound", DEFAULTS.ringIn);
export const [ringbackSound, setRingbackSound] = soundPref("hyper.audio.ringbackSound", DEFAULTS.ringOut);

// Decoded once, then played from memory.
const decoded = new Map<string, Promise<AudioBuffer>>();
/** A sound file, decoded (cached). */
export function loadSound(id: string): Promise<AudioBuffer> {
  let buffer = decoded.get(id);
  if (!buffer) {
    const ctx = soundContext();
    buffer = soundBytes(id).then((bytes) => ctx.decodeAudioData(bytes));
    decoded.set(id, buffer);
    buffer.catch(() => decoded.delete(id));
  }
  return buffer;
}
/** Forget decoded sounds of yours (a file may have been swapped for another of the same name). */
export function forgetMySounds() {
  for (const id of decoded.keys()) if (id.startsWith("mine:")) decoded.delete(id);
}

/** The new-message sound (at the message volume). One that's gone (deleted) plays the default. */
export function playMessageSound(volume = messageVolume(), id = messageSound()) {
  if (volume <= 0 || !id) return;
  const ctx = soundContext();
  loadSound(id).then(
    (b) => {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = b;
      gain.gain.value = volume;
      src.connect(gain).connect(ctx.destination);
      src.start();
    },
    () => {
      if (id !== DEFAULTS.message) playMessageSound(volume, DEFAULTS.message);
    },
  );
}
