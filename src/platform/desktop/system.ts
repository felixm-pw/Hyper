import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { SystemApi } from "../contracts";

export const system: SystemApi = {
  openUrl,
  version: getVersion,
  setCloseToTray: (on) => invoke<void>("set_close_to_tray", { on }),
  async enableNotifications(onClick) {
    const n = await import("@tauri-apps/plugin-notification");
    if (!(await n.isPermissionGranted()) && (await n.requestPermission()) !== "granted") return false;
    await n.onAction((e) => {
      void invoke("show_window").catch(() => {});
      const roomId = e.notification?.extra?.roomId;
      if (typeof roomId === "string") onClick(roomId);
    });
    return true;
  },
  async notify(title, body, roomId) {
    const n = await import("@tauri-apps/plugin-notification");
    n.sendNotification({ title, body, extra: roomId ? { roomId } : undefined });
  },
};
