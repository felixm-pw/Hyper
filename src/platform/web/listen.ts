// Listen Together's messages: encrypted device to device, so they never show
// up in the chat, count as unread or set off a phone.
import { ClientEvent, type MatrixClient } from "matrix-js-sdk";
import type { ClientApi } from "../contracts";
import { sendToDevices, track } from "./devices";
import { emit } from "./events";
import { client } from "./session";
import { room } from "./timeline";

const TYPE = "io.hyper.listen";
const MAX_PEOPLE = 50;

export function bindListen(c: MatrixClient) {
  c.on(ClientEvent.ReceivedToDeviceMessage, ({ message, encryptionInfo }) => {
    if (message.type !== TYPE || !encryptionInfo?.senderDevice) return;
    const { room_id: roomId, body } = message.content;
    if (typeof roomId !== "string" || c.getRoom(roomId)?.getMember(encryptionInfo.sender)?.membership !== "join") return;
    emit("listen", { roomId, userId: encryptionInfo.sender, deviceId: encryptionInfo.senderDevice, content: body });
  });
}

export const listen: Pick<ClientApi, "sendListen"> = {
  async sendListen(roomId, content, to) {
    const c = client();
    const r = room(roomId);
    await r.loadMembersIfNeeded();
    const members = r.getJoinedMembers().map((m) => m.userId);
    if (members.length > MAX_PEOPLE) throw Error(`Listen together works in chats with up to ${MAX_PEOPLE} people.`);
    const crypto = c.getCrypto()!;
    const users = to ? members.filter((u) => to.some((p) => p.userId === u)) : members;
    await track(c, users);
    const known = await crypto.getUserDeviceInfo(users);
    const devices = [...known].flatMap(([userId, list]) => [...list.keys()].map((deviceId) => ({ userId, deviceId })))
      .filter((d) => !(d.userId === c.getUserId() && d.deviceId === c.getDeviceId()))
      .filter((d) => !to || to.some((p) => p.userId === d.userId && p.deviceId === d.deviceId));
    if (!devices.length) return;
    const missed = await sendToDevices(c, TYPE, devices, { room_id: roomId, body: content });
    if (missed.length) console.warn(`[listen] ${missed.length} of ${devices.length} devices can't be reached`);
  },
};
