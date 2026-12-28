// The voice gate: silence unless you're talking. Runs on the audio thread. It
// also evens out your volume, going by your voice alone: levelling the sound
// before the gate would turn a voice behind you up to yours.
//
// With a threshold you set, anything quieter is cut. On automatic, the
// threshold follows your own voice: it sits a fixed distance under how loud you
// usually are, so a quieter voice or a TV behind you stays out. Until it has
// heard you it lets nearly everything through, so it can't cut you off.

const db = (v) => 20 * Math.log10(v + 1e-9);
const BLOCK = 128;
const MS = BLOCK / (sampleRate / 1000);
const LOOKAHEAD = Math.round(sampleRate * 0.01); // hold the sound back 10 ms, so a word's start isn't clipped
const HOLD_MS = 260;
const UNDER_VOICE = 17; // dB, to open
const STAY = 10; // and this much less to stay open, so the quiet ends of words survive
const UNHEARD = -45; // before it knows your voice
const TARGET = -17; // where levelling brings a voice
const REPORT_MS = 50;

class VoiceGate extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.set(processorOptions);
    this.delay = new Float32Array(LOOKAHEAD);
    this.at = 0;
    this.level = -90; // now, over about 15 ms
    this.steady = -90; // over about 120 ms: talking, not a click
    this.voice = UNHEARD; // how loud you usually are
    this.boost = 1;
    this.peak = 0; // the loudest lately: over the delay
    this.quietFor = 1e9;
    this.gain = 0;
    this.sinceReport = 0;
    this.port.onmessage = (e) => this.set(e.data);
  }
  /** threshold: dB, "auto", or null (off). report: send levels, for the settings page. */
  set(o) {
    if ("threshold" in o) this.threshold = o.threshold;
    if ("leveling" in o) this.leveling = o.leveling;
    if ("report" in o) this.report = o.report;
  }
  process([input], [output]) {
    const from = input[0];
    const to = output[0];
    let sum = 0;
    if (from) for (const v of from) sum += v * v;
    const power = sum / BLOCK;
    const mix = (was, ms) => {
      const k = Math.min(1, MS / ms);
      return db(Math.sqrt(10 ** (was / 10) * (1 - k) + power * k));
    };
    this.level = mix(this.level, 15);
    this.steady = mix(this.steady, 120);
    if (this.steady > this.voice) this.voice += (this.steady - this.voice) * Math.min(1, MS / 200);
    // Something's there, but quieter: maybe you moved back. Slowly come down to
    // it. (Silence says nothing about your voice.)
    else if (this.steady > -65) this.voice = Math.max(UNHEARD, this.voice - (0.3 * MS) / 1000);

    const auto = this.threshold === "auto";
    const open = auto ? Math.min(-38, Math.max(-65, this.voice - UNDER_VOICE)) : this.threshold;
    const need = this.quietFor < HOLD_MS ? open - (auto ? STAY : 5) : open;
    this.quietFor = this.level >= need ? 0 : this.quietFor + MS;
    const want = this.threshold === null || this.quietFor < HOLD_MS ? 1 : 0;
    const step = 1 / (sampleRate * (want ? 0.006 : 0.12)); // in fast, out gently
    let boost = this.leveling && this.voice > UNHEARD ? 10 ** (Math.min(18, Math.max(-6, TARGET - this.voice)) / 20) : 1;
    this.peak *= 0.98;
    if (from) for (const v of from) this.peak = Math.max(this.peak, Math.abs(v));
    if (this.peak * boost > 0.85) boost = 0.85 / this.peak; // seen 10 ms before it's heard
    const glide = (boost - this.boost) * Math.min(1, MS / (boost < this.boost ? 3 : 400)) / BLOCK;
    for (let i = 0; i < to.length; i++) {
      this.boost += glide;
      this.gain = want ? Math.min(1, this.gain + step) : Math.max(0, this.gain - step);
      const v = this.delay[this.at];
      this.delay[this.at] = from ? from[i] : 0;
      this.at = (this.at + 1) % LOOKAHEAD;
      to[i] = v * this.gain * this.gain * this.boost;
    }
    if (this.report && (this.sinceReport += MS) >= REPORT_MS) {
      this.sinceReport = 0;
      this.port.postMessage({ level: this.level, threshold: open, open: want === 1 });
    }
    return true;
  }
}
registerProcessor("hyper-voice-gate", VoiceGate);
