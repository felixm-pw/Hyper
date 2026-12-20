// Voice notes: record from the microphone, then keep the clip for review
// (listen back, send or discard). WebView2 (Chromium) records Opus in WebM.
//
// While recording, the mic's loudness is sampled a dozen times a second for
// the live waveform; the same samples draw the clip's waveform afterwards.

import { createSignal, onCleanup } from "solid-js";
import { openMic, type Mic } from "@/features/calls/audio";

export type Clip = { blob: Blob; url: string; duration: number; name: string };
export type VoiceStage = "idle" | "recording" | "review";

const SAMPLE_MS = 80;

// Bound the Matrix waveform to 120 samples and preserve short peaks.
export function voiceWaveform(levels: number[]) {
  const count = Math.min(120, levels.length);
  if (!count) return [0];
  const peaks = Array<number>(count).fill(0);
  levels.forEach((level, index) => {
    const bin = Math.floor(index * count / levels.length);
    peaks[bin] = Math.max(peaks[bin], level);
  });
  return peaks;
}

export function createVoiceRecorder(onError: (message: string) => void) {
  const [stage, setStage] = createSignal<VoiceStage>("idle");
  const [levels, setLevels] = createSignal<number[]>([]);
  const [elapsed, setElapsed] = createSignal(0);
  const [clip, setClip] = createSignal<Clip | null>(null);

  let rec: MediaRecorder | null = null;
  let mic: Mic | null = null;
  let sampler: number | undefined;
  let startedAt = 0;
  let opening: symbol | undefined;

  function release() {
    clearInterval(sampler);
    mic?.stop();
    mic = null;
    rec = null;
  }

  async function start() {
    // Permission and device startup are asynchronous. Never let a second
    // click orphan a live microphone and its waveform sampler.
    if (opening || stage() !== "idle") return;
    const request = opening = Symbol();
    // The chosen microphone at the chosen volume (Settings → Audio).
    try {
      const source = await openMic();
      if (opening !== request) return source.stop();
      mic = source;
    } catch (e) {
      if (opening !== request) return;
      onError(`Microphone unavailable: ${e instanceof Error ? e.message : String(e)}`);
      return;
    } finally {
      if (opening === request) opening = undefined;
    }
    const chunks: Blob[] = [];
    let recorder: MediaRecorder;
    const type = MediaRecorder.isTypeSupported("audio/ogg;codecs=opus") ? "audio/ogg" : "audio/webm";
    try {
      recorder = new MediaRecorder(mic.stream, { mimeType: type + ";codecs=opus" });
    } catch {
      release();
      onError("This browser cannot record Opus voice notes.");
      return;
    }
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      if (rec !== recorder) return;
      const duration = (Date.now() - startedAt) / 1000;
      release();
      const blob = new Blob(chunks, { type });
      if (!blob.size) return setStage("idle");
      setClip({ blob, url: URL.createObjectURL(blob), duration, name: `voice-${Date.now()}.ogg` });
      setStage("review");
    };

    // Loudness for the waveform: RMS of the latest slice of sound.
    const analyser = mic.context.createAnalyser();
    analyser.fftSize = 1024;
    mic.output.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    sampler = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const level = Math.min(1, Math.sqrt(sum / buf.length) * 5) ** 0.7;
      setLevels((l) => [...l, level]);
      setElapsed((Date.now() - startedAt) / 1000);
    }, SAMPLE_MS);

    setLevels([]);
    setElapsed(0);
    startedAt = Date.now();
    try {
      recorder.start();
    } catch {
      release();
      onError("Could not start voice recording.");
      return;
    }
    rec = recorder;
    setStage("recording");
  }

  /** Stop recording; the clip is then up for review. */
  function stop(): Promise<Clip | null> {
    if (!rec || rec.state === "inactive") return Promise.resolve(clip());
    clearInterval(sampler);
    const r = rec;
    return new Promise((done) => {
      r.addEventListener("stop", () => queueMicrotask(() => done(clip())), { once: true });
      r.stop();
    });
  }

  /** Throw the recording (or the clip) away and go back to typing. */
  function discard() {
    opening = undefined;
    if (rec && rec.state !== "inactive") rec.stop();
    release();
    const c = clip();
    if (c) URL.revokeObjectURL(c.url);
    setClip(null);
    setStage("idle");
  }

  /** The clip has been sent: forget it. */
  function done() {
    const c = clip();
    if (c) setTimeout(() => URL.revokeObjectURL(c.url), 1000);
    setClip(null);
    setStage("idle");
  }

  onCleanup(discard);

  return { stage, levels, elapsed, clip, start, stop, discard, done };
}
