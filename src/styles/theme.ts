// Your colours (Settings → Appearance → Colour). The whole palette comes from
// one hue: the accent is a strong colour of it, and the backgrounds, panels,
// borders and text are near-grey tints of it. Brightness lifts or darkens the
// backgrounds and panels (text stays as it is). Synced to your account.
//
// The defaults give exactly the colours in styles.css :root, which stay there
// as the starting point before this runs.

import { createSignal } from "solid-js";
import { saveSetting, synced } from "@/features/settings/settingsSync";

/** Hyper's own purple. */
export const DEFAULT_HUE = 285;
/** Brightness steps either side of the default (0). */
export const BRIGHTNESS_STEPS = 10;
const LIFT_PER_STEP = 0.012; // OKLCH lightness

const HUE = "hyper.theme.hue";
const BRIGHTNESS = "hyper.theme.brightness";

const num = (raw: string | null, fallback: number, min: number, max: number) => {
  const n = Number(raw);
  return raw !== null && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const parseHue = (raw: string | null) => num(raw, DEFAULT_HUE, 0, 360);
const parseBrightness = (raw: string | null) => num(raw, 0, -BRIGHTNESS_STEPS, BRIGHTNESS_STEPS);

const [hue, setHueSignal] = createSignal(parseHue(localStorage.getItem(HUE)));
const [brightness, setBrightnessSignal] = createSignal(parseBrightness(localStorage.getItem(BRIGHTNESS)));
export { brightness, hue };

/** The accent at a hue: for the colour slider's track and swatches. */
export const accentAt = (h: number) => `oklch(0.615 0.1937 ${h})`;

function apply() {
  const h = hue();
  const lift = brightness() * LIFT_PER_STEP;
  const at = (dh: number) => (((h + dh) % 360) + 360) % 360;
  /** A tint of the hue: lightness, chroma, and how far its hue sits from the accent's (as Hyper's own greys do). */
  const tint = (l: number, c: number, dh: number, lifted = true) =>
    `oklch(${(lifted ? l + lift : l).toFixed(3)} ${c} ${at(dh).toFixed(1)})`;
  const root = document.documentElement.style;
  root.setProperty("--theme-h", at(-10).toFixed(1));
  root.setProperty("--bg", tint(0.201, 0.0081, -10));
  root.setProperty("--panel", tint(0.236, 0.0119, -14));
  root.setProperty("--panel-2", tint(0.273, 0.0155, -16));
  root.setProperty("--border", tint(0.317, 0.0187, -17));
  root.setProperty("--menu", tint(0.241, 0.0134, -6));
  root.setProperty("--deep", tint(0.193, 0.0262, 9));
  root.setProperty("--tint-panel", tint(0.283, 0.049, 6));
  root.setProperty("--text", tint(0.931, 0.0084, -14, false));
  root.setProperty("--muted", tint(0.657, 0.0233, -17, false));
  root.setProperty("--accent", accentAt(at(0)));
  root.setProperty("--accent-bright", `oklch(0.794 0.1111 ${at(4).toFixed(1)})`);
  root.setProperty("--accent-glow", `oklch(0.615 0.1937 ${at(0)} / 0.45)`);
}
apply();

export function setHue(h: number) {
  saveSetting(HUE, String(Math.round(h)));
  setHueSignal(parseHue(String(h)));
  apply();
}
export function setBrightness(step: number) {
  saveSetting(BRIGHTNESS, String(Math.round(step)));
  setBrightnessSignal(parseBrightness(String(step)));
  apply();
}
export function resetTheme() {
  setHue(DEFAULT_HUE);
  setBrightness(0);
}

synced(HUE, (raw) => {
  setHueSignal(parseHue(raw));
  apply();
});
synced(BRIGHTNESS, (raw) => {
  setBrightnessSignal(parseBrightness(raw));
  apply();
});
