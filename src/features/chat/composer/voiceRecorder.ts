// Voice notes: record from the microphone, then keep the clip for review
// (listen back, send or discard). WebView2 (Chromium) records Opus in WebM.
//
// While recording, the mic's loudness is sampled a dozen times a second for
// the live waveform; the same samples draw the clip's waveform afterwards.
//
// TODO: remux to Ogg/Opus in Rust and add MSC3245 voice + waveform metadata
// (the levels here) so Element iOS can play them and show the waveform.

import { createSignal, onCleanup } from "solid-js";
import { openMic, type Mic } from "@/features/calls/audio";

export type Clip = { blob: Blob; url: string; duration: number; name: string };
export type VoiceStage = "idle" | "recording" | "review";

const SAMPLE_MS = 80;

export function createVoiceRecorder(onError: (message: string) => void) {
  const [stage, setStage] = createSignal<VoiceStage>("idle");
  const [levels, setLevels] = createSignal<number[]>([]);
  const [elapsed, setElapsed] = createSignal(0);
  const [clip, setClip] = createSignal<Clip | null>(null);

  let rec: MediaRecorder | null = null;
  let mic: Mic | null = null;
  let sampler: number | undefined;
  let startedAt = 0;
  let keep = true; // false: the recording is thrown away when it stops

  function release() {
    clearInterval(sampler);
    mic?.stop();
    mic = null;
    rec = null;
  }

  async function start() {
    if (stage() !== "idle") return;
    // The chosen microphone at the chosen volume (Settings → Audio).
    try {
      mic = await openMic();
    } catch (e) {
      onError(`Microphone unavailable: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(mic.stream, { mimeType: "audio/webm;codecs=opus" });
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      const duration = (Date.now() - startedAt) / 1000;
      release();
      const blob = new Blob(chunks, { type: "audio/webm" });
      if (!keep || !blob.size) return setStage("idle");
      setClip({ blob, url: URL.createObjectURL(blob), duration, name: `voice-${Date.now()}.webm` });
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

    keep = true;
    setLevels([]);
    setElapsed(0);
    startedAt = Date.now();
    recorder.start();
    rec = recorder;
    setStage("recording");
  }

  /** Stop recording; the clip is then up for review. */
  function stop(): Promise<Clip | null> {
    if (!rec || rec.state === "inactive") return Promise.resolve(clip());
    const r = rec;
    return new Promise((done) => {
      r.addEventListener("stop", () => queueMicrotask(() => done(clip())), { once: true });
      r.stop();
    });
  }

  /** Throw the recording (or the clip) away and go back to typing. */
  function discard() {
    keep = false;
    if (rec && rec.state !== "inactive") rec.stop();
    else release();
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
