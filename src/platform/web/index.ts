import { personal, listEmojis } from "./emoji";
import { sevenTv } from "./sevenTv";
import { calls, bindCalls } from "./calls";
import { listen, bindListen } from "./listen";
import { bindPresence } from "./presence";
export { presence } from "./presence";
import {
  ClientEvent,
  EventType,
  RoomEvent,
  RoomMemberEvent,
  RoomStateEvent,
  MatrixEventEvent,
  NotificationCountType,
  type MatrixClient,
  type MatrixEvent,
} from "matrix-js-sdk";
import { CryptoEvent } from "matrix-js-sdk/lib/crypto-api";
import { get, set, keys } from "idb-keyval";
import type { ClientApi, EmojiPackApi } from "../contracts";
import { emitModes, moveModes, setMode, unreadCount } from "./pushRules";
import { pushStart, pushUpdate } from "./push";
import { sessions, store, client, logout, isActive } from "./session";
import { security, watch, refreshRecovery } from "./security";
import { rooms, joined, channelIds, onAvatar } from "./rooms";
import { events, emit } from "./events";
import { system } from "./system";
import { timeline, refresh, isOpen } from "./timeline";
import { attachments, clearMedia, loadImage, retryFailedMedia } from "./media";
export { events, system };
export const openUrl = system.openUrl;

function bind(c: MatrixClient) {
  bindCalls(c);
  bindListen(c);
  let ready = false; // mutes are on the account and the first sync is in
  let timer = 0,
    revision = 0;
  function update() {
    if (timer) return;
    timer = window.setTimeout(async () => {
      timer = 0;
      const seq = ++revision;
      if (!isActive(c)) return;
      const ids = channelIds();
      const all = joined().filter((r) => ids.has(r.roomId));
      emitModes(c);
      emit("unreads", Object.fromEntries(all.map((r) => [r.roomId, unreadCount(c, r)])));
      emit(
        "mentions",
        Object.fromEntries(
          all.map((r) => [r.roomId, r.getUnreadNotificationCount(NotificationCountType.Highlight)]),
        ),
      );
      const [list, spaces, invites] = await Promise.all([
        rooms.listRooms(),
        rooms.listSpaces(),
        rooms.listInvites(),
      ]);
      if (seq !== revision || !isActive(c)) return;
      emit("rooms", list);
      emit("spaces", spaces);
      emit("invites", invites);
      if (ready) pushUpdate(c);
    }, 80);
  }
  onAvatar(update);
  let frame = 0;
  const render = (event: MatrixEvent) => renderRoom(event.getRoomId());
  function renderRoom(id?: string) {
    if (!isOpen(id)) return;
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (isActive(c)) refresh();
      });
  }
  c.on(ClientEvent.Sync, (state, prev) => {
    update();
    if (state === "SYNCING" && (prev === "ERROR" || prev === "RECONNECTING")) {
      retryFailedMedia();
      refresh();
    }
    if (state === "PREPARED" && !ready)
      void moveModes(c).finally(() => {
        ready = true;
        update();
        void pushStart(c);
      });
    if (state === "PREPARED" || (state === "SYNCING" && prev !== "SYNCING")) {
      refreshRecovery();
    }
  });
  c.on(ClientEvent.AccountData, (event) => {
    if (event.getType() === EventType.PushRules) update();
    if (["m.secret_storage.default_key", "m.megolm_backup.v1"].includes(event.getType())) refreshRecovery();
  });
  c.on(CryptoEvent.KeyBackupDecryptionKeyCached, refreshRecovery);
  c.on(CryptoEvent.KeyBackupStatus, refreshRecovery);
  c.on(CryptoEvent.KeysChanged, refreshRecovery);
  c.on(CryptoEvent.UserTrustStatusChanged, (id) => {
    if (id === c.getUserId()) refreshRecovery();
  });
  c.on(CryptoEvent.DevicesUpdated, (ids) => {
    if (ids.includes(c.getSafeUserId())) refreshRecovery();
  });
  c.on(RoomStateEvent.Members, (event) => {
    update();
    render(event);
  });
  c.on(RoomEvent.Receipt, (_, r) => renderRoom(r.roomId)); // receipts don't say which room they're in
  c.on(RoomEvent.Timeline, render);
  c.on(RoomEvent.LocalEchoUpdated, render);
  c.on(RoomEvent.Redaction, render);
  c.on(MatrixEventEvent.Decrypted, render);
  c.on(CryptoEvent.VerificationRequestReceived, watch);
  bindPresence(c);
  c.on(RoomMemberEvent.Typing, (_, m) => {
    const people = c.getRoom(m.roomId)?.getMembers() ?? [];
    emit(
      "typing",
      m.roomId,
      people.filter((p) => p.typing && p.userId !== c.getUserId()).map((p) => p.name),
    );
  });
}
const desktopOnly = async (): Promise<never> => {
  throw Error("This feature currently requires Hyper Desktop.");
};
export const api: ClientApi = {
  ...sessions(bind),
  ...timeline,
  ...rooms,
  ...attachments,
  ...security,
  async logout() {
    await calls.callLeave().catch(() => {});
    await timeline.closeRoom();
    clearMedia();
    await logout();
    location.replace("/");
  },
  async loadDraft(u, id) {
    return (await get(["draft", u, id], store)) ?? "";
  },
  async saveDraft(u, id, text) {
    if (client().getUserId() === u) await set(["draft", u, id], text, store);
  },
  async setNotifyMode(id, mode) {
    const c = client();
    await setMode(c, id, mode);
    pushUpdate(c); // channels follow their server
  },
  async getSyncedSettings() {
    return get("settings", store);
  },
  async setSyncedSettings(content) {
    // A debounced preference write may fire after local sign-out.
    if (isActive()) await set("settings", content, store);
  },
  async listSounds() {
    return (await keys(store))
      .filter((k) => typeof k === "string" && k.startsWith("sound:"))
      .map((k) => String(k).slice(6));
  },
  async readSound(name) {
    const bytes = await get<ArrayBuffer>("sound:" + name, store);
    if (!bytes) throw Error("Sound missing");
    return bytes;
  },
  async openSoundsFolder() {
    const owner = client();
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "audio/*";
    await new Promise<void>((resolve, reject) => {
      input.oncancel = () => resolve();
      input.onchange = async () => {
        try {
          const file = input.files?.[0];
          if (file) {
            const bytes = await file.arrayBuffer();
            if (isActive(owner)) await set("sound:" + file.name, bytes, store);
          }
          resolve();
        } catch (e) {
          reject(e);
        }
      };
      input.click();
    });
  },
  async sendSticker(roomId, content) {
    await client().sendEvent(roomId, EventType.Sticker, content);
  },
  resolveEmoji: loadImage,
  listEmojis,
  deleteServer: desktopOnly,
  ...calls,
  ...listen,
  recoveryResetKey: desktopOnly,
};
export const emojiPacks: EmojiPackApi = {
  ...personal,
  ...sevenTv,
};
