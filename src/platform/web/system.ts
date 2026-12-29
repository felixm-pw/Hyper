import type { SystemApi } from "../contracts";
import { push, pushOn } from "./push";
let clicked: ((id: string) => void) | undefined;
export const system: SystemApi = {
  push,
  async openUrl(raw) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return;
    }
    if (!["https:", "http:", "mailto:"].includes(url.protocol)) return;
    window.open(url, "_blank", "noopener,noreferrer");
  },
  async version() {
    return "Web";
  },
  async setCloseToTray() {},
  async enableNotifications(click) {
    clicked = click;
    if (!("Notification" in window)) return false;
    if (Notification.permission === "default" && navigator.userActivation?.isActive)
      await Notification.requestPermission();
    return Notification.permission === "granted";
  },
  async notify(title, body, id) {
    if (pushOn()) return; // the same message comes through the relay
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const notification = new Notification(title, { body, silent: true });
      notification.onclick = () => {
        window.focus();
        if (id) clicked?.(id);
        notification.close();
      };
    } catch {
      await (
        await navigator.serviceWorker?.getRegistration()
      )?.showNotification(title, { body, silent: true });
    }
  },
};
