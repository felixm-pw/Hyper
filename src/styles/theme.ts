// Your colours (Settings → Appearance → Colour): dark or light, one hue, and a
// brightness. themes.css works the whole palette out from them: the accent is
// a strong colour of the hue, the backgrounds, panels, borders and text are
// near-grey tints of it, and brightness lifts or darkens the backgrounds and
// panels (text stays as it is). Synced to your account.

import { createSignal } from "solid-js";
import { saveSetting, synced } from "@/features/settings/settingsSync";

/** Hyper's own purple. */
export const DEFAULT_HUE = 285;
/** Brightness steps either side of the default (0). */
export const BRIGHTNESS_STEPS = 10;
/** OKLCH lightness. Light starts near white, so its steps are smaller. */
const LIFT_PER_STEP = { dark: 0.012, light: 0.008 };

export type Mode = "dark" | "light";
const MODE = "hyper.theme.mode";
const HUE = "hyper.theme.hue";
const BRIGHTNESS = "hyper.theme.brightness";

const num = (raw: string | null, fallback: number, min: number, max: number) => {
  const n = Number(raw);
  return raw !== null && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const parseMode = (raw: string | null): Mode => (raw === "light" ? "light" : "dark");
const parseHue = (raw: string | null) => num(raw, DEFAULT_HUE, 0, 360);
const parseBrightness = (raw: string | null) => num(raw, 0, -BRIGHTNESS_STEPS, BRIGHTNESS_STEPS);

const [mode, setModeSignal] = createSignal(parseMode(localStorage.getItem(MODE)));
const [hue, setHueSignal] = createSignal(parseHue(localStorage.getItem(HUE)));
const [brightness, setBrightnessSignal] = createSignal(parseBrightness(localStorage.getItem(BRIGHTNESS)));
export { brightness, hue, mode };

/** The accent at a hue: for the colour slider's track and swatches. */
export const accentAt = (h: number) => `oklch(0.615 0.1937 ${h})`;

function apply() {
  const root = document.documentElement;
  root.dataset.theme = mode();
  root.style.setProperty("--hue", String(hue()));
  root.style.setProperty("--lift", (brightness() * LIFT_PER_STEP[mode()]).toFixed(3));
}
apply();

export function setMode(m: Mode) {
  saveSetting(MODE, m);
  setModeSignal(m);
  apply();
}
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

synced(MODE, (raw) => {
  setModeSignal(parseMode(raw));
  apply();
});
synced(HUE, (raw) => {
  setHueSignal(parseHue(raw));
  apply();
});
synced(BRIGHTNESS, (raw) => {
  setBrightnessSignal(parseBrightness(raw));
  apply();
});
