// Playground: Mira is listening in every chat, in a second session that's
// synced with yours the way two Hypers would be (real videos, fake network).
// In the console, `hyperListen("!a")` is her side of a chat: .set(false)
// pauses for both of you, .add(["<video id>"]) queues, .leave() leaves.

import type { Backend } from "@/features/listen/listening";
import { createSession, type ListenSession, type PeerId } from "@/features/listen/sync";

const me: PeerId = { userId: "@me:matrix.org", deviceId: "ME" };
const mira: PeerId = { userId: "@mira:matrix.org", deviceId: "MIRA" };
/** Her clock is off, as clocks are. */
const now = () => Date.now() + 7300;
const wait = 120;

export async function fakeListenBackend(): Promise<Backend> {
  const hers = new Map<string, ListenSession>();
  let receive: Parameters<Backend["follow"]>[0] = () => {};
  const inRoom = (roomId: string) => {
    let s = hers.get(roomId);
    if (!s) {
      s = createSession({
        me: mira, now, changed() {},
        send: (content) => void setTimeout(() => receive({ roomId, ...mira, content: structuredClone(content) }), wait),
      });
      hers.set(roomId, s);
      s.join();
      s.add(["dQw4w9WgXcQ", "jNQXAC9IVRw", "9bZkp7q19f0", "kJQP7kiw5Fk"]);
    }
    return s;
  };
  const tick = setInterval(() => hers.forEach((s) => s.tick()), 5000);
  Object.assign(window, { hyperListen: inRoom });
  return {
    me,
    async send(roomId, content) {
      setTimeout(() => inRoom(roomId).receive(me, structuredClone(content)), wait);
    },
    follow(cb) {
      receive = cb;
      return () => clearInterval(tick);
    },
    people: async (_, ids) => ids.map((userId) => ({ userId, name: userId === mira.userId ? "Mira" : null })),
  };
}
