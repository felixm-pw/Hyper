import { RoomEvent, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import {
  MatrixRTCSessionEvent as Event,
  MatrixRTCSessionManagerEvents as Manager,
  type MatrixRTCSession,
  isLivekitTransport,
} from "matrix-js-sdk/lib/matrixrtc";
import type { CallKey } from "@/types";
import { sendToDevices, track, type Device } from "./devices";
import { emit } from "./events";
import { client } from "./session";
import { room } from "./timeline";

let leave: (() => Promise<void>) | undefined;
/** Wait this long before each new try at someone who didn't get our call's key. */
const RETRY_MS = [1500, 4000, 10_000, 20_000];

/**
 * Hyper for desktop shares its key the older way, as an event in the chat, and
 * only knows the others' from there too. (Its call memberships carry a session.)
 */
const KEYS_EVENT = "io.element.call.encryption_keys";
const isDesktop = (session: MatrixRTCSession | undefined, d: Device) =>
  !!session?.memberships.some((m) => m.userId === d.userId && m.deviceId === d.deviceId && m.applicationData["io.hyper.session"]);
/** Only in encrypted chats: anywhere else the server could read the key. */
async function postKey(c: MatrixClient, { room_id: roomId, keys }: Record<string, unknown>) {
  if (typeof roomId !== "string") return;
  if (!(await c.getCrypto()?.isEncryptionEnabledInRoom(roomId))) return console.warn("[call] this chat isn't encrypted, so Hyper for desktop can't hear you here");
  const content = { keys: [keys], device_id: c.getDeviceId(), call_id: "", sent_ts: Date.now() };
  await c.sendEvent(roomId, KEYS_EVENT as never, content as never);
}
/** Someone's key from an event in the chat, if it is one. */
async function keysIn(c: MatrixClient, ev: MatrixEvent): Promise<CallKey[]> {
  if (ev.isEncrypted()) await c.decryptEventIfNeeded(ev);
  const { device_id: device, keys } = ev.getContent();
  if (ev.getType() !== KEYS_EVENT || typeof device !== "string" || !Array.isArray(keys)) return [];
  const identity = `${ev.getSender()}:${device}`;
  if (identity === `${c.getUserId()}:${c.getDeviceId()}`) return [];
  return keys.filter((k) => typeof k?.key === "string" && Number.isInteger(k.index)).map((k) => ({ identity, index: k.index, key: k.key }));
}

/**
 * How the SDK hands out the key to our sound. Its own way sends to everyone in
 * the call at once, and if one can't be reached (say, a login that closed
 * mid-call, which stays listed for hours) nobody gets it, and it doesn't say so:
 * the call connects, in silence.
 */
async function sendKeys(c: MatrixClient, type: string, devices: Device[], payload: Record<string, unknown>) {
  const session = current ?? joining;
  await track(c, [...new Set(devices.map((d) => d.userId))]).catch((e) => console.warn("[call] couldn't look up devices:", e));
  if (devices.some((d) => isDesktop(session, d)))
    void postKey(c, payload).catch((e) => console.warn("[call] couldn't send Hyper for desktop our key:", e));
  let missed = await sendToDevices(c, type, devices, payload).catch(() => devices);
  void (async () => {
    for (const ms of RETRY_MS) {
      if (!missed.length) return;
      await new Promise((r) => setTimeout(r, ms));
      if (!session || (current ?? joining) !== session) return; // the call's over
      missed = await sendToDevices(c, type, missed, payload).catch(() => missed);
    }
    if (missed.length) console.warn("[call] can't be reached, so they can't hear you:", missed.map((d) => `${d.userId} ${d.deviceId}`).join(", "));
  })();
}

export function bindCalls(c: MatrixClient) {
  c.encryptAndSendToDevice = (type, devices, payload) => sendKeys(c, type, devices, payload);
  const watched = new WeakSet<MatrixRTCSession>();
  c.matrixRTC.on(Manager.SessionStarted, (roomId, session) => {
    if (watched.has(session)) return;
    watched.add(session);
    function publish() {
      const members = session.memberships;
      const status = (key: string) =>
        members.filter((m) => m.applicationData[key] === true).map((m) => m.userId);
      const others = members.filter((m) => m.userId !== c.getUserId());
      emit("callMembers", {
        roomId,
        others: [...new Set(others.map((m) => m.userId))],
        fresh: others.some((m) => Math.abs(Date.now() - m.createdTs()) < 10000),
        muted: status("io.hyper.muted"),
        deafened: status("io.hyper.deafened"),
      });
    }
    session.on(Event.MembershipsChanged, publish);
    publish();
  });
  c.on(RoomEvent.MyMembership, (r, m) => {
    if (m === "leave" || m === "ban") emit("callEnded", { roomId: r.roomId, removed: true });
  });
}
const status = (muted: boolean, deafened: boolean) => ({
  "io.hyper.muted": muted,
  "io.hyper.deafened": deafened,
});
let current: MatrixRTCSession | undefined;
/** The call being joined: not `current` until its key is there. */
let joining: MatrixRTCSession | undefined;
let generation = 0;
export const calls = {
  async callJoin(id: string, ring: boolean, muted: boolean, deafened: boolean) {
    const attempt = ++generation;
    const c = client();
    const session = c.matrixRTC.getRoomSession(room(id));
    const transports = await c.getRTCTransports().catch(() => []);
    let focus = transports.find(isLivekitTransport);
    if (!focus) {
      // The SDK does not poll .well-known by default.
      const config = c.getClientWellKnown() ?? (await c.waitForClientWellKnown().catch(() => undefined));
      const discovery = config?.["org.matrix.msc4143.rtc_foci"];
      if (Array.isArray(discovery)) focus = discovery.find(isLivekitTransport);
    }
    if (attempt !== generation) throw Error("Call cancelled");
    if (!focus || typeof focus.livekit_service_url !== "string")
      throw Error("No compatible LiveKit service advertised by your homeserver");
    const service = new URL(focus.livekit_service_url);
    if (service.protocol !== "https:") throw Error("Insecure call service");
    const deviceId = c.getDeviceId()!,
      userId = c.getSafeUserId();
    const response = await fetch(service.href.replace(/\/$/, "") + "/sfu/get", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      credentials: "omit",
      body: JSON.stringify({ room: id, device_id: deviceId, openid_token: await c.getOpenIdToken() }),
    });
    if (!response.ok) throw Error("Call service refused the request");
    const { url, jwt } = await response.json();
    if (new URL(url).protocol !== "wss:" || typeof jwt !== "string")
      throw Error("Invalid call service response");
    if (attempt !== generation) throw Error("Call cancelled");
    const identity = userId + ":" + deviceId;
    const keys: CallKey[] = [];
    let resolve!: (key: string) => void;
    const ready = new Promise<string>((done) => (resolve = done));
    const receive = (bytes: Uint8Array, index: number, m: { userId: string; deviceId: string }) => {
      const k = { key: btoa(String.fromCharCode(...bytes)), index, identity: m.userId + ":" + m.deviceId };
      if (k.identity === identity) resolve(k.key);
      if (current === session) emit("callKey", id, k);
      else keys.push(k);
    };
    const posted = (ev: MatrixEvent, r: Room | undefined, _toStart?: boolean, _removed?: boolean, data?: { liveEvent?: boolean }) => {
      if (r?.roomId !== id || !data?.liveEvent) return;
      void keysIn(c, ev).then((found) => {
        if (current !== session && joining !== session) return;
        for (const k of found) {
          if (current === session) emit("callKey", id, k);
          else keys.push(k);
        }
      });
    };
    session.on(Event.EncryptionKeyChanged, receive);
    c.on(RoomEvent.Timeline, posted);
    leave = async () => {
      session.off(Event.EncryptionKeyChanged, receive);
      c.off(RoomEvent.Timeline, posted);
      current = joining = undefined;
      leave = undefined;
      await session.leave(3000);
    };
    joining = session;
    try {
      // Our ID has to be the one the call list has us under: the others drop keys from any other.
      session.join({ userId, deviceId, memberId: identity }, [focus], {
        manageMediaKeys: true,
        notificationType: ring ? "ring" : undefined,
        callIntent: "m.audio",
        applicationData: status(muted, deafened),
      });
      session.reemitEncryptionKeys();
      const key = await Promise.race([
        ready,
        new Promise<never>((_, reject) => setTimeout(() => reject(Error("Media key unavailable")), 15000)),
      ]);
      if (attempt !== generation) throw Error("Call cancelled");
      current = session;
      return { url, jwt, key, identity, keys };
    } catch (e) {
      if (attempt === generation) await leave?.();
      throw e;
    }
  },
  async callSetStatus(muted: boolean, deafened: boolean) {
    await current?.updateApplicationData(status(muted, deafened));
  },
  async callLeave() {
    generation++;
    await leave?.();
  },
};
