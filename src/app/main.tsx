import { soundContext } from "@/features/calls/audio";
import { render } from "solid-js/web";
import "@/app/phone"; // one screen at a time on a phone, before anything draws
import App from "@/app/App";
import { devToolsPref } from "@/features/settings/prefs";
import "@/styles/global.css";
import "@/styles/theme"; // your colours, before anything draws

// No browser right-click menu (Back, Refresh, Print…) where we don't have our
// own. Text boxes keep it, for cut/copy/paste and spelling. With Developer
// Tools on, Shift+right-click still opens it (for Inspect).
window.addEventListener("contextmenu", (e) => {
  if (devToolsPref() && e.shiftKey) return;
  const el = e.target as HTMLElement | null;
  if (el?.closest?.('input, textarea, [contenteditable=""], [contenteditable="true"]')) return;
  e.preventDefault();
});

const root = document.getElementById("root")!;

if (import.meta.env.DEV && location.hash === "#playground") {
  // Motion playground with fake data; tree-shaken out of production builds.
  import("@/dev/playground/Playground").then(({ default: Playground }) => render(() => <Playground />, root));
} else {
  render(() => <App />, root);
}
if (import.meta.env.MODE === "web") {
  const unlock = () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
    soundContext();
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    void navigator.serviceWorker.register("/sw.js").catch(console.warn);
  }
}
