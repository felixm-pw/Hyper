// Notifications on a phone while Hyper is closed. The phone subscribes with its
// maker's push service and saves that address on your Matrix account as a
// "pusher"; your Matrix server then tells our relay (relay/push.js) about new
// messages, and the service worker (scripts/worker.js) shows them.
import { get, set } from "idb-keyval";
import type { MatrixClient } from "matrix-js-sdk";
import type { PushApi, PushState } from "../contracts";
import { APP_ID, syncQuiet } from "./pushRules";
import { client, isActive, store } from "./session";

const RELAY = "/_matrix/push/v1/notify";
const KEY = "hyper.push"; // on for this phone
const isOn = () => localStorage.getItem(KEY) === "1";
export const pushOn = () => isOn() && "Notification" in window && Notification.permission === "granted";

const servers = (c: MatrixClient) =>
  c.getRooms().filter((r) => r.getMyMembership() === "join" && r.isSpaceRoom()).map((r) => ({
    id: r.roomId,
    channels: r.currentState.getStateEvents("m.space.child")
      .filter((e) => e.getContent().via && c.getRoom(e.getStateKey()!)?.getMyMembership() === "join" && !c.getRoom(e.getStateKey()!)!.isSpaceRoom())
      .map((e) => e.getStateKey()!),
  }));

async function relayKey(): Promise<string> {
  const key = await fetch(RELAY, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((r) => r?.key).catch(() => null);
  if (typeof key !== "string") throw Error("Notifications aren't set up for this address yet.");
  return key;
}

const base64 = (b: ArrayBuffer | null) =>
  btoa(String.fromCharCode(...new Uint8Array(b!))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Subscribe (or keep the subscription) and save it on the account. */
async function signUp(c: MatrixClient) {
  const worker = await navigator.serviceWorker.getRegistration();
  if (!worker) throw Error("Notifications need Hyper's normal web address, with a trusted certificate.");
  if (!worker.active) await navigator.serviceWorker.ready;
  const key = await relayKey();
  let sub = await worker.pushManager.getSubscription();
  // Made for another key: it would never arrive.
  if (sub && base64(sub.options.applicationServerKey) !== key) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await c.setPusher({
    kind: "http",
    app_id: APP_ID,
    app_display_name: "Hyper",
    device_display_name: "Hyper on a phone",
    lang: navigator.language || "en",
    pushkey: base64(sub.getKey("p256dh")),
    // The Matrix server hands `data` to the relay with each notification.
    // "event_id_only": it leaves out names and message text.
    data: {
      url: location.origin + RELAY, format: "event_id_only", endpoint: sub.endpoint, auth: base64(sub.getKey("auth")),
    } as { url: string; format: string },
    append: false,
  });
}

let names = "";
/** Chat names, for the service worker: notifications arrive without any. */
async function saveNames(c: MatrixClient) {
  const channels = new Set(servers(c).flatMap((s) => s.channels));
  const next = Object.fromEntries(
    c.getRooms().filter((r) => ["join", "invite"].includes(r.getMyMembership()))
      .map((r) => [r.roomId, (channels.has(r.roomId) ? "#" : "") + r.name]),
  );
  if (JSON.stringify(next) === names) return;
  names = JSON.stringify(next);
  await set("pushNames", next, store);
}

/** After every change to the chats. */
export function pushUpdate(c: MatrixClient) {
  if (!isActive(c)) return;
  if (isOn()) void saveNames(c).catch(() => {});
  void syncQuiet(c, servers(c));
  arrived();
}

/** Once per start: the subscription can change or lapse while Hyper is closed. */
export async function pushStart(c: MatrixClient) {
  if (pushOn()) await signUp(c).catch((e) => console.warn("[push]", e));
}

// ------------------------------------------------------------ opening a chat

let openChat: ((roomId: string) => void) | undefined;
let waiting = location.hash.startsWith("#room=") ? decodeURIComponent(location.hash.slice(6)) : "";
if (waiting) history.replaceState(history.state, "", location.pathname + location.search);
let loaded = false;
function arrived() {
  loaded = true;
  openWaiting();
}
function openWaiting() {
  if (!loaded || !openChat || !waiting) return;
  const id = waiting;
  waiting = "";
  setTimeout(() => openChat?.(id)); // once the lists have drawn
}
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (typeof e.data?.openRoom !== "string") return;
  waiting = e.data.openRoom;
  openWaiting();
});

// ------------------------------------------------------------ the switch

const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
export const push: PushApi = {
  async state(): Promise<PushState> {
    // iPhones offer this only to sites opened from the Home Screen.
    if (!("PushManager" in window) || !("Notification" in window)) return iOS ? "install" : "unsupported";
    if (Notification.permission === "denied") return "blocked";
    return pushOn() ? "on" : "off";
  },
  async enable() {
    // First, while this still counts as your tap.
    if ((await Notification.requestPermission()) !== "granted")
      throw Error("Your phone is blocking notifications for Hyper. Allow them in its settings.");
    const c = client();
    await signUp(c);
    localStorage.setItem(KEY, "1");
    names = "";
    await saveNames(c);
    void syncQuiet(c, servers(c), true);
  },
  async disable() {
    const c = client();
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (sub) {
      await c.removePusher(base64(sub.getKey("p256dh")), APP_ID);
      await sub.unsubscribe();
    }
    localStorage.removeItem(KEY);
    void syncQuiet(c, servers(c), true);
  },
  onOpen(fn) {
    openChat = fn;
    openWaiting();
    return () => {
      if (openChat === fn) openChat = undefined;
    };
  },
};
