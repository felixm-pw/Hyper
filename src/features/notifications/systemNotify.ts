// System notifications (Windows' toasts, Linux's notification daemon) for new
// messages and incoming calls, shown only when Hyper isn't the focused window:
// minimised, behind other windows, or hidden in the tray. The in-app sound
// rules decide which chats count (muted and mentions-only chats, see Chat.tsx).
//
// Settings → Notifications → "Show notifications". Kept on this device only.

import { createSignal } from "solid-js";
import { api, system } from "@/platform";

const KEY = "hyper.systemNotifications";
const [systemNotifyPref, setPref] = createSignal(localStorage.getItem(KEY) !== "0");
export { systemNotifyPref };
export function setSystemNotify(on: boolean) {
  localStorage.setItem(KEY, on ? "1" : "0");
  setPref(on);
  if (on && import.meta.env.MODE === "web") { permission = null; void allowed(); }
}

/** Hyper is in front: the window has focus and isn't hidden. */
export const hyperFocused = () => document.hasFocus() && document.visibilityState === "visible";

// Clicking a notification brings Hyper to the front and opens its chat. The
// plugin only reports clicks on notifications shown while a listener exists,
// so the listener goes in before the first one is shown. (Windows reports a
// click only while the toast is on screen, not from the Action Center.)
let openChat: ((roomId: string) => void) | null = null;
/** Chat.tsx: open this chat when one of its notifications is clicked. */
export function onNotificationClick(fn: (roomId: string) => void) {
  openChat = fn;
  return () => {
    if (openChat === fn) openChat = null;
  };
}

let permission: Promise<boolean> | null = null;
async function allowed(): Promise<boolean> {
  permission ??= system.enableNotifications((id) => openChat?.(id)).catch(() => false);
  const result = await permission;
  if (!result) permission = null;
  return result;
}

async function show(title: string, body: string, roomId?: string) {
  if (!systemNotifyPref() || hyperFocused() || !(await allowed())) return;
  await system.notify(title, body, roomId);
}

/** A new message in `roomId`: the newest message's sender and text. Server
 *  channels pass no name and get "#channel" from the message lookup. */
export async function notifyMessage(roomId: string, chatName?: string, oneToOne = false) {
  if (!systemNotifyPref() || hyperFocused()) return;
  const m = await api.latestMessage(roomId).catch(() => null);
  if (m?.mine) return;
  const where = chatName ?? (m ? `#${m.room}` : "");
  const title = !m ? where || "Hyper" : oneToOne ? m.sender : `${m.sender} · ${where}`;
  await show(title, m?.body ?? "New message", roomId);
}

/** Someone is calling. */
export function notifyCall(chatName: string, roomId: string) {
  void show(chatName, "Incoming call", roomId);
}

/** Developer tools: show a sample notification now, even with Hyper in front
 *  and the setting off. Resolves to an error message, or null when shown. */
export async function testNotification(kind: "message" | "call"): Promise<string | null> {
  if (!(await allowed())) return "Notifications aren't available (blocked by the system, or not running in the app).";
  if (kind === "message") await system.notify("Mira · Weekend plans", "Are we still on for Saturday? 🎉");
  else await system.notify("Mira", "Incoming call");
  return null;
}
