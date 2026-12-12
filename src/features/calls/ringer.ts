// Ring sounds, picked and set loud in Settings → Notifications:
//   "in":  while a call rings for us (the ringtone)
//   "out": while we're ringing someone (the calling tone)
// The sound loops for as long as it rings. A file that's gone (deleted) plays
// the default ringtone / calling tone instead.
//
// Also the settings page's test sounds (ringtone, calling tone, new message):
// one at a time, and stoppable (`previewing` says which is playing).

import { createSignal } from "solid-js";
import {
  loadSound,
  messageSound,
  ringbackSound,
  ringbackVolume,
  ringSound,
  ringVolume,
  soundContext,
} from "@/features/calls/audio";
import { DEFAULTS } from "@/features/notifications/sounds";

export type RingKind = "in" | "out";

const kinds = {
  in: { sound: ringSound, volume: ringVolume, fallback: DEFAULTS.ringIn },
  out: { sound: ringbackSound, volume: ringbackVolume, fallback: DEFAULTS.ringOut },
  message: { sound: messageSound, volume: () => 0, fallback: DEFAULTS.message },
};

/** Starts a sound (on repeat if `loop`); returns what stops it. Follows `volume` live.
 *  `onEnd`: it finished by itself (not when looping or stopped). */
function play(id: string, volume: () => number, loop: boolean, fallback: string, onEnd?: () => void): () => void {
  const ctx = soundContext();
  // Everything goes through this, so stopping cuts off notes already scheduled.
  const out = ctx.createGain();
  out.connect(ctx.destination);
  let stopped = false;
  let stopInner = () => {};
  const stop = () => {
    stopped = true;
    stopInner();
    out.disconnect();
  };
  const ended = () => {
    if (stopped) return;
    stop();
    onEnd?.();
  };

  loadSound(id).then(
    (buffer) => {
      if (stopped) return;
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = buffer;
      src.loop = loop;
      gain.gain.value = volume();
      src.connect(gain).connect(out);
      src.start();
      const follow = window.setInterval(() => (gain.gain.value = volume()), 200);
      src.onended = ended;
      stopInner = () => {
        clearInterval(follow);
        try {
          src.stop();
        } catch {
          /* already over */
        }
      };
    },
    () => {
      if (stopped) return;
      if (id === fallback || !fallback) return ended();
      stopInner = play(fallback, volume, loop, fallback, ended);
    },
  );
  return stop;
}

let stopRing: (() => void) | null = null;

export function startRinging(kind: RingKind) {
  stopRinging();
  const k = kinds[kind];
  stopRing = play(k.sound(), k.volume, true, k.fallback);
}

export function stopRinging() {
  stopRing?.();
  stopRing = null;
}

// ------------------------------------------------------------ test sounds

export type PreviewKind = RingKind | "message";
const [previewing, setPreviewing] = createSignal<PreviewKind | null>(null);
/** Which test sound is playing, if any. */
export { previewing };
let stopCurrentPreview: (() => void) | null = null;

/** A test sound, once, at the given volume (cutting off the last one). */
export function previewSound(kind: PreviewKind, volume: number, id = kinds[kind].sound()) {
  stopPreview();
  let stop: (() => void) | null = null;
  stop = play(id, () => volume, false, kinds[kind].fallback, () => {
    if (stopCurrentPreview !== stop) return;
    stopCurrentPreview = null;
    setPreviewing(null);
  });
  stopCurrentPreview = stop;
  setPreviewing(kind);
}

/** The stop button, or leaving the settings page. */
export function stopPreview() {
  stopCurrentPreview?.();
  stopCurrentPreview = null;
  setPreviewing(null);
}

/** Settings preview of a ring sound (kept for its callers). */
export const previewRing = (kind: RingKind, volume: number, id?: string) => previewSound(kind, volume, id);
export const stopRingPreview = stopPreview;
