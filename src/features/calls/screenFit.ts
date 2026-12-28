// Keeps a shared screen readable on a slow connection.
//
// Left to itself, the browser holds the frame rate by shrinking the picture:
// at 1 Mbps a 1080p screen went out at 480×270, too blurry to read. So shares
// ask it to keep the size and drop frames instead, and this steps the size
// down when that gets too choppy, but never under 720p.

/** Smallest height a screen is sent at (smaller screens go out as they are). */
const FLOOR = 720;
const CHECK_MS = 2000;
/** Connections start slow and speed up: don't judge them by that. */
const WARM_UP_MS = 8000;
/** Checks in a row before a smaller picture. */
const CHOPPY_CHECKS = 2;
/** How long it has to go well before trying a bigger one; doubles when that fails. */
const RETRY_MS = 10_000;
const RETRY_MAX_MS = 160_000;

/** What to divide the size by, biggest picture first. */
export const sizesFor = (height: number): number[] =>
  [1, 4 / 3, 1.5, 2, 3].filter((by) => by === 1 || height / by >= FLOOR);

/** Follow `sender` until the returned function is called. */
export function fitScreen(sender: RTCRtpSender): () => void {
  let step = 0;
  let choppy = 0;
  let goodSince = performance.now();
  let retry = RETRY_MS;
  let triedBigger = false;
  const started = performance.now();
  let last: { frames: number; source: number; at: number } | null = null;
  let busy = false;

  async function resize(sizes: number[], to: number) {
    const p = sender.getParameters();
    if (!p.encodings?.length) return;
    p.encodings[0].scaleResolutionDownBy = sizes[to];
    await sender.setParameters(p);
    step = to;
    choppy = 0;
    last = null;
    goodSince = performance.now();
  }

  async function check() {
    if (busy || performance.now() - started < WARM_UP_MS) return;
    busy = true;
    try {
      // Nobody is watching, so nothing is sent: that isn't choppy.
      if (sender.getParameters().encodings?.[0]?.active === false) return void (last = null);
      const all = [...(await sender.getStats()).values()] as Record<string, unknown>[];
      const out = all.find((r) => r.type === "outbound-rtp" && r.kind === "video");
      const source = all.find((r) => r.type === "media-source" && r.kind === "video");
      const height = sender.track?.getSettings().height;
      if (typeof out?.framesEncoded !== "number" || typeof source?.frames !== "number" || !height) return;
      const now = { frames: out.framesEncoded, source: source.frames, at: performance.now() };
      const before = last;
      last = now;
      if (!before) return;
      const secs = (now.at - before.at) / 1000;
      const sent = (now.frames - before.frames) / secs;
      const drawn = (now.source - before.source) / secs;
      const sizes = sizesFor(height);
      if (step >= sizes.length) return await resize(sizes, sizes.length - 1); // now a smaller window
      // A still screen hardly draws anything: only frames that got lost count.
      if (drawn > 5 && sent < Math.min(drawn, 30) * 0.6) {
        goodSince = now.at;
        if (++choppy < CHOPPY_CHECKS || step === sizes.length - 1) return;
        if (triedBigger) retry = Math.min(retry * 2, RETRY_MAX_MS);
        triedBigger = false;
        await resize(sizes, step + 1);
      } else {
        choppy = 0;
        if (step > 0 && now.at - goodSince > retry) {
          await resize(sizes, step - 1);
          triedBigger = true;
        }
      }
    } catch {
      /* the share is ending, or this browser can't resize: leave it be */
    } finally {
      busy = false;
    }
  }

  const timer = window.setInterval(() => void check(), CHECK_MS);
  return () => clearInterval(timer);
}
