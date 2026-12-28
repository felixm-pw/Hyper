// Who's online, from Matrix presence. Many servers (matrix.org among them)
// have it switched off: then nobody's status is known, which isn't "offline".
import { ClientEvent, type MatrixClient } from "matrix-js-sdk";
import type { OnlineState, PresenceApi } from "../contracts";
import { client } from "./session";

const listeners = new Set<(userId: string, state: OnlineState) => void>();
const read = (presence: string | undefined): OnlineState =>
  presence === "online" ? "online" : presence === "unavailable" ? "away" : "offline";

export function bindPresence(c: MatrixClient) {
  // Not UserEvent.Presence: that skips someone's first news when it's "offline".
  c.on(ClientEvent.Event, (e) => {
    const userId = e.getSender();
    if (e.getType() === "m.presence" && userId) listeners.forEach((fn) => fn(userId, read(e.getContent().presence)));
  });
}
export const presence: PresenceApi = {
  follow(fn) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  async get(userId) {
    const p = await client().getPresence(userId);
    // A server with presence off says "offline" about everyone, without ever having seen them.
    if (p.presence === "offline" && p.last_active_ago === undefined) return null;
    return read(p.presence);
  },
};
