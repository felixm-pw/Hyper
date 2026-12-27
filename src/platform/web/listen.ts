// Listen Together's messages: encrypted device to device, so they never show
// up in the chat, count as unread or set off a phone.
import { UserId, type OlmMachine } from "@matrix-org/matrix-sdk-crypto-wasm";
import { ClientEvent, type MatrixClient } from "matrix-js-sdk";
import type { ClientApi } from "../contracts";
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

/**
 * Know these people's devices. In an encrypted chat the SDK already does; for
 * others it only looks them up in passing, and then won't encrypt to them.
 * Its public API has no way to ask, hence the reach inside (these are the
 * steps its own shareRoomHistoryWithUser takes).
 */
async function track(c: MatrixClient, users: string[]) {
  const { olmMachine, outgoingRequestProcessor } = c.getCrypto() as unknown as {
    olmMachine: OlmMachine;
    outgoingRequestProcessor: { makeOutgoingRequest(request: unknown): Promise<void> };
  };
  const known = new Set([...(await olmMachine.trackedUsers())].map(String));
  const fresh = users.filter((u) => !known.has(u));
  if (!fresh.length) return;
  await outgoingRequestProcessor.makeOutgoingRequest(olmMachine.queryKeysForUsers(fresh.map((u) => new UserId(u))));
  await olmMachine.updateTrackedUsers(fresh.map((u) => new UserId(u))); // and hear about new devices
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
    // One at a time: given several, the SDK gives up on all of them if one can't
    // be reached, like an old login that has run out of keys. Those are skipped.
    const payload = { room_id: roomId, body: content };
    const sealed = await Promise.allSettled(devices.map((d) => crypto.encryptToDeviceMessages(TYPE, [d], payload)));
    const done = sealed.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
    const batch = done.flatMap((d) => d.batch);
    if (batch.length < devices.length) console.warn(`[listen] ${devices.length - batch.length} of ${devices.length} devices can't be reached`);
    if (batch.length) await c.queueToDevice({ eventType: done[0].eventType, batch });
  },
};
