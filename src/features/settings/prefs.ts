import { system } from "@/platform";
// App preferences, kept in localStorage and synced to your account (settingsSync.ts).

import { createSignal } from "solid-js";
import { saveSetting, synced } from "@/features/settings/settingsSync";

const REDUCE_MOTION = "hyperchat.reduceMotion";

const [reduceMotionPref, setReduceMotionPref] = createSignal(localStorage.getItem(REDUCE_MOTION) === "1");

// A class on <html> switches CSS animations off; motion.ts checks it too.
const apply = () => document.documentElement.classList.toggle("reduce-motion", reduceMotionPref());
apply();

export { reduceMotionPref };

export function setReduceMotion(on: boolean) {
  saveSetting(REDUCE_MOTION, on ? "1" : "0");
  setReduceMotionPref(on);
  apply();
}
synced(REDUCE_MOTION, (raw) => {
  setReduceMotionPref(raw === "1");
  apply();
});

// Read receipts: public (others see "Seen") or private (only your devices).
const READ_RECEIPTS = "hyper.readReceipts";
const [readReceiptsPref, setReadReceiptsPref] = createSignal(localStorage.getItem(READ_RECEIPTS) !== "0");
export { readReceiptsPref };
export function setReadReceipts(on: boolean) {
  saveSetting(READ_RECEIPTS, on ? "1" : "0");
  setReadReceiptsPref(on);
}
synced(READ_RECEIPTS, (raw) => setReadReceiptsPref(raw !== "0"));

// Enhanced embeds: cards for links to supported sites (contacts those sites).
const EMBEDS = "hyper.embeds";
const embedsEnabled = (raw: string | null) => import.meta.env.MODE === "web" ? raw === "1" : raw !== "0";
const [embedsPref, setEmbedsPref] = createSignal(embedsEnabled(localStorage.getItem(EMBEDS)));
export { embedsPref };
export function setEmbeds(on: boolean) {
  saveSetting(EMBEDS, on ? "1" : "0");
  setEmbedsPref(on);
}
synced(EMBEDS, (raw) => setEmbedsPref(embedsEnabled(raw)));

// Developer tools: testing helpers in the app itself (Settings → Developer Tools).
// Dev builds only (tauri dev): in a release build they're always off and the
// Settings category is hidden, even if your synced settings say on.
const DEV_BUILD = import.meta.env.DEV;
const DEV_TOOLS = "hyper.devTools";
const [devToolsPref, setDevToolsPref] = createSignal(DEV_BUILD && localStorage.getItem(DEV_TOOLS) === "1");
export { devToolsPref };
export function setDevTools(on: boolean) {
  saveSetting(DEV_TOOLS, on ? "1" : "0");
  setDevToolsPref(DEV_BUILD && on);
}
synced(DEV_TOOLS, (raw) => setDevToolsPref(DEV_BUILD && raw === "1"));

// The line under the picture on the welcome screen. Empty means the default.
export const DEFAULT_WELCOME_TEXT = "Pick a conversation";
const WELCOME_TEXT = "hyper.welcomeText";
const [welcomeTextPref, setWelcomeTextPref] = createSignal(localStorage.getItem(WELCOME_TEXT) ?? "");
export { welcomeTextPref };
/** What the welcome screen shows (the default when nothing is set). */
export const welcomeText = () => welcomeTextPref().trim() || DEFAULT_WELCOME_TEXT;
export function setWelcomeText(text: string) {
  saveSetting(WELCOME_TEXT, text);
  setWelcomeTextPref(text);
}
synced(WELCOME_TEXT, (raw) => setWelcomeTextPref(raw ?? ""));

/** A whole number picked on a slider, handed to the styles as a CSS variable. */
function sliderPref(key: string, property: string, min: number, max: number, initial: number, unit = "px", changed?: (n: number) => void) {
  const [value, setValue] = createSignal(initial);
  function apply(raw: string | null) {
    const px = Number(raw);
    const next = raw?.trim() && Number.isInteger(px) && px >= min && px <= max ? px : initial;
    setValue(next);
    document.documentElement.style.setProperty(property, next + unit);
    changed?.(next);
  }
  apply(localStorage.getItem(key));
  synced(key, apply);
  function set(px: number) {
    apply(String(px));
    saveSetting(key, String(value()));
  }
  return { min, max, initial, value, set };
}

export const messageFont = sliderPref("hyper.messageFont", "--message-font", 12, 22, 14);
export const messageSpacing = sliderPref("hyper.messageSpacing", "--message-spacing", 0, 16, 2);

// The floating papers (papers.css): how much of the picture shows through them,
// and how blurred that picture is.
export const paperTransparency = sliderPref("hyper.paperTransparency", "--paper-clear", 0, 80, 0, "%",
  (n) => document.documentElement.classList.toggle("see-through", n > 0));
export const backdropBlur = sliderPref("hyper.backdropBlur", "--backdrop-blur", 0, 60, 26);

// How messages are drawn: compact lines (Discord style), always. (Chat
// bubbles were an option once; the setting is gone.)
export type ChatStyle = "bubbles" | "compact";
export const chatStyle = (): ChatStyle => "compact";

// matrix.org accounts: Free (10 MB a file) or Premium (100 MB). matrix.org
// doesn't tell apps which plan you're on (its plan service only answers its
// own web page), so you pick it in Account settings; attachments.tsx uses it.
export type MatrixOrgPlan = "free" | "premium";
const MATRIX_ORG_PLAN = "hyper.matrixOrgPlan";
const readPlan = (raw: string | null): MatrixOrgPlan => (raw === "premium" ? "premium" : "free");
const [matrixOrgPlanPref, setMatrixOrgPlanPref] = createSignal(readPlan(localStorage.getItem(MATRIX_ORG_PLAN)));
export { matrixOrgPlanPref };
export function setMatrixOrgPlan(plan: MatrixOrgPlan) {
  saveSetting(MATRIX_ORG_PLAN, plan);
  setMatrixOrgPlanPref(plan);
}
synced(MATRIX_ORG_PLAN, (raw) => setMatrixOrgPlanPref(readPlan(raw)));

// Close to tray: the window's close button hides Hyper to the system tray
// (src-tauri/src/system/tray.rs) instead of quitting. On by default. Kept on this
// device only, not synced: it's about this computer.
const CLOSE_TO_TRAY = "hyper.closeToTray";
const [closeToTrayPref, setCloseToTrayPref] = createSignal(localStorage.getItem(CLOSE_TO_TRAY) !== "0");
export { closeToTrayPref };
const sendCloseToTray = (on: boolean) => {
  system.setCloseToTray(on)
    .catch(() => {}); // the playground has no Tauri
};
sendCloseToTray(closeToTrayPref());
export function setCloseToTray(on: boolean) {
  localStorage.setItem(CLOSE_TO_TRAY, on ? "1" : "0");
  setCloseToTrayPref(on);
  sendCloseToTray(on);
}
