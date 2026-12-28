// Cleaning up your microphone: which noise suppression, and the voice gate.
//
// "Strong" is DeepFilterNet3, a neural network that picks the voice out of
// everything else (typing, fans, traffic). It runs here, on the audio thread;
// nothing leaves the computer. Its files (about 11 MB to download) come with
// Hyper and load the first time a microphone opens with it on.
// "Standard" is what the browser or WebView has built in.

import { createSignal } from "solid-js";
import gateUrl from "./gate.worklet.js?url&no-inline";

export type NoiseMode = "strong" | "standard" | "off";
/** "auto", or the level in dB under which nothing is sent. */
export type Sensitivity = "auto" | number;

/** About this computer's microphone, so none of it follows your account. */
function pref<T>(key: string, fallback: T, ok: (v: unknown) => v is T) {
  let saved: unknown;
  try { saved = JSON.parse(localStorage.getItem(key) ?? "null"); } catch { /* not ours */ }
  const [get, set] = createSignal<T>(ok(saved) ? saved : fallback);
  return [get, (v: T) => {
    localStorage.setItem(key, JSON.stringify(v));
    set(() => v);
    changed.forEach((fn) => fn());
  }] as const;
}
const changed = new Set<() => void>();
/** Open microphones follow these settings live. */
export function onVoiceSettings(fn: () => void): () => void {
  changed.add(fn);
  return () => changed.delete(fn);
}
export const voiceSettingsChanged = () => changed.forEach((fn) => fn());
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
export const [noiseMode, setNoiseModePref] = pref<NoiseMode>("hyper.audio.noise", "strong", (v): v is NoiseMode => ["strong", "standard", "off"].includes(v as string));
export const [echoCancel, setEchoCancel] = pref("hyper.audio.echoCancel", false, isBool);
export const [autoLevel, setAutoLevel] = pref("hyper.audio.autoLevel", false, isBool);
export const [sensitivity, setSensitivity] = pref<Sensitivity>("hyper.audio.sensitivity", "auto", (v): v is Sensitivity => v === "auto" || (typeof v === "number" && v >= -80 && v <= 0));

/** Why Strong isn't running although it's chosen, if it isn't (until you choose again). */
const [strongProblem, setStrongProblem] = createSignal("");
export { strongProblem };
export function setNoiseMode(mode: NoiseMode) {
  setStrongProblem("");
  setNoiseModePref(mode);
}
/** What to use: Strong unless it turned out not to work here. */
export const usedMode = (): NoiseMode => (noiseMode() === "strong" && strongProblem() ? "standard" : noiseMode());
export function strongFailed(why: string) {
  if (strongProblem()) return;
  console.warn("[voice]", why);
  setStrongProblem(why);
  changed.forEach((fn) => fn());
}

/** The sample rate Strong needs. */
export const VOICE_RATE = 48000;

/** Its files are here already, so a microphone can open with it straight away. */
let loaded = false;
export const strongLoaded = () => loaded;

export type Filter = { node: AudioNode; dispose: () => void };
export async function createStrong(context: AudioContext): Promise<Filter> {
  const { createDeepFilterNetAudioWorklet } = await import("@workadventure/noise-suppression/deepfilternet");
  const filter = await createDeepFilterNetAudioWorklet(context, {
    // How far down noise goes: under your voice, and in the pauses. (Without a
    // limit, voices get a metallic edge.)
    speechAttenuationDb: 32,
    pauseAttenuationDb: 60,
    pauseGateLookaheadFrames: 2,
    onOverload: () => strongFailed("This computer can't keep up with Strong right now, so Standard is on."),
  });
  try {
    await filter.ready;
  } catch (e) {
    filter.dispose();
    throw e;
  }
  loaded = true;
  return filter;
}

export type GateLevel = { level: number; threshold: number; open: boolean };
export type Gate = {
  node: AudioWorkletNode;
  /** strong: the browser isn't evening out the volume, so the gate does. */
  follow: (strong: boolean) => void;
  onLevel: (fn: ((l: GateLevel) => void) | null) => void;
};
export async function createGate(context: AudioContext): Promise<Gate> {
  await context.audioWorklet.addModule(gateUrl);
  // Turned off with noise suppression off and nothing set by hand: your microphone as it is.
  const threshold = () => (sensitivity() !== "auto" ? sensitivity() : usedMode() === "off" ? null : "auto");
  const node = new AudioWorkletNode(context, "hyper-voice-gate", {
    channelCount: 1, channelCountMode: "explicit", numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
    processorOptions: { threshold: threshold(), leveling: false, report: false },
  });
  return {
    node,
    follow: (strong) => node.port.postMessage({ threshold: threshold(), leveling: strong && autoLevel() }),
    onLevel(fn) {
      node.port.onmessage = fn && ((e) => fn(e.data));
      node.port.postMessage({ report: !!fn });
    },
  };
}
