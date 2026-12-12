import { RoomEvent, type MatrixClient } from "matrix-js-sdk";
import {
  MatrixRTCSessionEvent as Event,
  MatrixRTCSessionManagerEvents as Manager,
  type MatrixRTCSession,
  isLivekitTransport,
} from "matrix-js-sdk/lib/matrixrtc";
import type { CallKey } from "@/types";
import { emit } from "./events";
import { client } from "./session";
import { room } from "./timeline";

let leave: (() => Promise<void>) | undefined;
export function bindCalls(c: MatrixClient) {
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
    session.on(Event.EncryptionKeyChanged, receive);
    leave = async () => {
      session.off(Event.EncryptionKeyChanged, receive);
      current = undefined;
      leave = undefined;
      await session.leave(3000);
    };
    try {
      session.join({ userId, deviceId, memberId: crypto.randomUUID() }, [focus], {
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
