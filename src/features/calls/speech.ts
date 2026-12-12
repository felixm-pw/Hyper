// Who's talking in a call, worked out here from the audio itself. LiveKit's
// own "active speakers" come from the server after smoothing, which lags
// about half a second behind; reading the levels locally reacts at once.
//
// Each voice (your mic, everyone you hear) gets an analyser. A short loop
// reads their loudness: loud enough means talking, straight away; going
// quiet ends it only after a short hold, so the ring doesn't flicker
// between words.

/** RMS level (0–1) that counts as talking: about -40 dBFS. Silence after
 *  noise suppression sits far below this; quiet speech is above it. */
const TALKING = 0.01;
/** Keep showing someone as talking this long after they go quiet. */
const HOLD_MS = 320;
const TICK_MS = 40;

type Voice = { analyser: AnalyserNode; buf: Float32Array<ArrayBuffer>; lastLoud: number; heard?: () => boolean; stop: () => void };

const voices = new Map<string, Voice>();
let loop: number | undefined;
let shared: AudioContext | null = null;
let report: (talking: Set<string>) => void = () => {};
let last = "";

/** Where changes go: the set of IDs talking right now. */
export function onTalking(fn: (talking: Set<string>) => void) {
  report = fn;
}

function analyserOn(context: AudioContext, node: AudioNode): AnalyserNode {
  const analyser = context.createAnalyser();
  analyser.fftSize = 512; // ~10 ms of audio per read: plenty for a level
  node.connect(analyser);
  return analyser;
}

function add(key: string, analyser: AnalyserNode, stop: () => void, heard?: () => boolean): () => void {
  voices.get(key)?.stop();
  const voice: Voice = { analyser, buf: new Float32Array(analyser.fftSize), lastLoud: 0, heard, stop };
  voices.set(key, voice);
  loop ??= window.setInterval(tick, TICK_MS);
  return () => {
    if (voices.get(key) !== voice) return;
    voice.stop();
    voices.delete(key);
    if (!voices.size) {
      clearInterval(loop);
      loop = undefined;
    }
    tick();
  };
}

/**
 * Follow a node in an existing graph (your mic, after its volume stage).
 * `heard`: whether it's going out at all (false while muted). `key` is
 * "<user ID>" or "<user ID>|<anything>" (several voices for one person).
 */
export function followNode(key: string, context: AudioContext, node: AudioNode, heard?: () => boolean) {
  const analyser = analyserOn(context, node);
  return add(key, analyser, () => node.disconnect(analyser), heard);
}

/** Follow a track someone else is sending. */
export function followTrack(key: string, track: MediaStreamTrack) {
  shared ??= new AudioContext();
  void shared.resume().catch(() => {});
  const source = shared.createMediaStreamSource(new MediaStream([track]));
  const analyser = analyserOn(shared, source);
  return add(key, analyser, () => {
    source.disconnect();
    analyser.disconnect();
  });
}

/** Stop following everyone (the call ended). */
export function stopAll() {
  for (const v of voices.values()) v.stop();
  voices.clear();
  clearInterval(loop);
  loop = undefined;
  tick();
}

function tick() {
  const now = performance.now();
  const talking = new Set<string>();
  for (const [key, v] of voices) {
    if (v.heard && !v.heard()) continue;
    v.analyser.getFloatTimeDomainData(v.buf);
    let sum = 0;
    for (const x of v.buf) sum += x * x;
    if (Math.sqrt(sum / v.buf.length) >= TALKING) v.lastLoud = now;
    if (now - v.lastLoud < HOLD_MS) talking.add(key.split("|")[0]);
  }
  const id = [...talking].sort().join(" ");
  if (id === last) return;
  last = id;
  report(talking);
}
