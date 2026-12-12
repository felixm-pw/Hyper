// Accent colours for contacts, picked from their avatar.
//
// The avatar is drawn into a tiny canvas and its pixels grouped by hue. The
// biggest *colourful* group wins (greys, near-black and near-white count for
// little), so a photo's subject colour beats a plain background. The result
// is then nudged into a lightness/saturation band that reads well on our dark
// UI. Results are cached in memory and in localStorage.
//
// No avatar: a stable colour is derived from the user ID instead.

const SIZE = 32;
const CACHE_KEY = "hc.accent.v1";
const memory = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

try {
  const saved = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, string>;
  for (const [k, v] of Object.entries(saved)) memory.set(k, v);
} catch {
  /* ignore a corrupt cache */
}

function persist() {
  const entries = [...memory.entries()].slice(-300); // keep it bounded
  localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
}

/** Cached accent for an avatar URL, if we've computed it before. */
export function cachedAccent(url: string | null | undefined): string | undefined {
  return url ? memory.get(url) : undefined;
}

/** Accent colour of an image, or null if it can't be read. */
export function accentFromImage(url: string): Promise<string | null> {
  const hit = memory.get(url);
  if (hit) return Promise.resolve(hit);
  let job = pending.get(url);
  if (!job) {
    job = load(url)
      .then((img) => {
        const colour = pick(img);
        if (colour) {
          memory.set(url, colour);
          persist();
        }
        return colour;
      })
      .catch(() => null)
      .finally(() => pending.delete(url));
    pending.set(url, job);
  }
  return job;
}

/** Stable fallback colour from any string (user ID). */
export function accentFromId(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return hsl(((h % 360) + 360) % 360, 0.62, 0.6);
}

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous"; // media scheme sends CORS headers
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function pick(img: HTMLImageElement): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, SIZE, SIZE);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);

  // 24 hue buckets, each accumulating weighted RGB.
  const buckets = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let greyW = 0, greyR = 0, greyG = 0, greyB = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue; // transparent
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const [h, s, l] = toHsl(r, g, b);
    if (s < 0.18 || l < 0.1 || l > 0.93) {
      greyW++; greyR += r; greyG += g; greyB += b;
      continue;
    }
    // Favour vivid, mid-lightness pixels: they're what the eye calls "the colour".
    const w = s * s * (1 - Math.abs(l - 0.55) * 1.4);
    if (w <= 0) continue;
    const bucket = buckets[Math.floor(h / 15) % 24];
    bucket.w += w; bucket.r += r * w; bucket.g += g * w; bucket.b += b * w;
  }

  // Merge each bucket with its neighbours so a hue split across two bins
  // isn't out-voted by a smaller, tighter one.
  let best = -1, bestW = 0;
  for (let i = 0; i < 24; i++) {
    const w = buckets[i].w + 0.5 * (buckets[(i + 23) % 24].w + buckets[(i + 1) % 24].w);
    if (w > bestW) { bestW = w; best = i; }
  }

  if (best < 0 || bestW < 1.5) {
    // Essentially greyscale: use a soft neutral based on the average.
    if (!greyW) return null;
    const [, , l] = toHsl(greyR / greyW, greyG / greyW, greyB / greyW);
    return hsl(230, 0.12, clamp(l, 0.45, 0.62));
  }

  const b = buckets[best];
  const [h, s, l] = toHsl(b.r / b.w, b.g / b.w, b.b / b.w);
  return hsl(h, clamp(s, 0.45, 0.85), clamp(l, 0.5, 0.66));
}

function toHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const hsl = (h: number, s: number, l: number) =>
  `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;

// ------------------------------------------------------------- glow colour
// The colour of a contact's blurred backdrop (.room-bg): what the eye sees
// there is the avatar's middle (it's scaled up 1.5x), averaged by the blur
// and then saturated. Matching that, not the avatar's most vivid detail,
// is what makes a name "the same colour as their glow". Lifted into a
// lightness band that reads as text on our dark UI.

const GLOW_KEY = "hc.glow.v1";
const glowMemory = new Map<string, string>();
const glowPending = new Map<string, Promise<string | null>>();
try {
  const saved = JSON.parse(localStorage.getItem(GLOW_KEY) ?? "{}") as Record<string, string>;
  for (const [k, v] of Object.entries(saved)) glowMemory.set(k, v);
} catch {
  /* ignore a corrupt cache */
}

/** Cached glow colour for an avatar URL, if we've worked it out before. */
export function cachedGlow(url: string | null | undefined): string | undefined {
  return url ? glowMemory.get(url) : undefined;
}

/** The colour of the avatar's blurred glow, as a text colour (null if unreadable). */
export function glowFromImage(url: string): Promise<string | null> {
  const hit = glowMemory.get(url);
  if (hit) return Promise.resolve(hit);
  let job = glowPending.get(url);
  if (!job) {
    job = load(url)
      .then((img) => {
        const colour = glow(img);
        if (colour) {
          glowMemory.set(url, colour);
          const entries = [...glowMemory.entries()].slice(-300);
          localStorage.setItem(GLOW_KEY, JSON.stringify(Object.fromEntries(entries)));
        }
        return colour;
      })
      .catch((e) => {
        console.warn("[accent] couldn't read avatar for its colour:", url, e);
        return null;
      })
      .finally(() => glowPending.delete(url));
    glowPending.set(url, job);
  }
  return job;
}

function glow(img: HTMLImageElement): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, SIZE, SIZE);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);

  // Average the middle two-thirds (what shows through the 1.5x scale), in
  // linear light like a blur mixes it.
  const lo = Math.floor(SIZE / 6), hi = SIZE - lo;
  const lin = (c: number) => (c / 255) ** 2.2;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = lo; y < hi; y++) {
    for (let x = lo; x < hi; x++) {
      const i = (y * SIZE + x) * 4;
      if (data[i + 3] < 128) continue;
      r += lin(data[i]); g += lin(data[i + 1]); b += lin(data[i + 2]);
      n++;
    }
  }
  if (!n) return null;
  const back = (c: number) => (c / n) ** (1 / 2.2) * 255;
  const [h, s, l] = toHsl(back(r), back(g), back(b));
  // The glow is saturated 1.6-1.9x; then make it legible as text.
  if (s < 0.06) return hsl(230, 0.1, clamp(l, 0.62, 0.78)); // a grey picture: a soft grey name
  return hsl(h, clamp(s * 1.7, 0.4, 0.85), clamp(l, 0.6, 0.72));
}
