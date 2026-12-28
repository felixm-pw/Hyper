// Listen Together's state for the UI: a shared session (sync.ts) per chat
// that has one, the one you've joined, and the pane.

import { createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import { api, events } from "@/platform";
import type { Person } from "@/types";
import { errorText } from "@/utils/errorText";
import { createSession, type ListenSession, type PeerId } from "./sync";
import { loadPlaylist, lookUp, parseLink } from "./youtube";

export type Place = { id: string; name: string };
type Message = { roomId: string; userId: string; deviceId: string; content: unknown };
/** Where messages go and come from (the playground has a fake one). */
export type Backend = {
  me: PeerId;
  send: (roomId: string, content: Record<string, unknown>, to?: PeerId[]) => Promise<void>;
  follow: (receive: (m: Message) => void) => () => void;
  people: (roomId: string, userIds: string[]) => Promise<Person[]>;
};

let backend: Backend | undefined;
const sessions = new Map<string, ListenSession>();
const [version, setVersion] = createSignal(0);
const changed = () => setVersion((v) => v + 1);

const [joinedIn, setJoinedIn] = createSignal<Place | null>(null);
const [error, setError] = createSignal("");
export { joinedIn, error, setError };

function sessionIn(roomId: string): ListenSession | undefined {
  let s = sessions.get(roomId);
  if (s || !backend) return s;
  const { me, send } = backend;
  s = createSession({
    me,
    changed,
    send(content, to) {
      send(roomId, content, to).catch((e) => {
        // One person being out of reach isn't worth a message; nobody is.
        if (to) return console.warn("[listen]", errorText(e));
        setError(errorText(e));
        if (joinedIn()?.id === roomId) leave();
      });
    },
  });
  sessions.set(roomId, s);
  return s;
}
/** What a chat's session looks like now (tracked). */
export function look(roomId: string | undefined) {
  version();
  const s = roomId ? sessions.get(roomId) : undefined;
  return { play: s?.playing() ?? null, queue: s?.queue() ?? [], listeners: s?.listeners() ?? [], live: s?.live() ?? false };
}
/** The session you're in. */
export const mine = () => sessions.get(joinedIn()?.id ?? "");

// ---- names
const [people, setPeople] = createStore<Record<string, Person>>({});
const askedFor = new Set<string>();
export function person(roomId: string, userId: string): Person {
  const at = `${roomId} ${userId}`;
  if (!askedFor.has(at)) {
    askedFor.add(at);
    void backend?.people(roomId, [userId]).then(([p]) => p && setPeople(at, p)).catch(() => askedFor.delete(at));
  }
  const p = people[at];
  return { userId, name: userId === backend?.me.userId ? "You" : p?.name || userId.slice(1).split(":")[0], avatar: p?.avatar };
}

// ---- the pane: which chat it's about, open or not, and still on screen while it slides away
const [place, setPlace] = createSignal<Place>({ id: "", name: "" });
const [paneOpen, setPaneOpen] = createSignal(false);
const [paneShown, setPaneShown] = createSignal(false);
export { place, paneOpen, paneShown };

// During a call it's part of the call instead of a pane (ListenDock): the chat
// whose call is on screen, and whether the music shows in it.
const [callRoom, setCallRoom] = createSignal<string | null>(null);
const [dockOpen, setDockOpen] = createSignal(false);
export { callRoom, dockOpen };
export const dockedIn = (roomId: string) => callRoom() === roomId && dockOpen();
function setDock(open: boolean, roomId = callRoom()) {
  setDockOpen(open);
  if (roomId) sessionIn(roomId)?.watch(open);
}
/** A chat's call came on screen. Music you're playing there, or its open pane, moves into it. */
export function callShown(roomId: string) {
  const pane = paneOpen() && place().id === roomId;
  if (pane) closePane();
  setPaneShown(false);
  setCallRoom(roomId);
  setDock(pane || joinedIn()?.id === roomId);
}
export function callHidden(roomId: string) {
  if (callRoom() !== roomId) return;
  setDock(false);
  setCallRoom(null);
}
export function closePane() {
  setPaneOpen(false);
  sessions.get(place().id)?.watch(false);
}
export const paneGone = () => setPaneShown(false);
export function togglePane(at: Place) {
  if (callRoom() === at.id) {
    setError("");
    return setDock(!dockOpen());
  }
  if (paneOpen()) return closePane();
  setError("");
  setPlace(at);
  setPaneOpen(true); // first: a pane that mounts closed removes itself
  setPaneShown(true);
  sessionIn(at.id)?.watch(true);
}

// ---- what you can do
export function join(at = place()) {
  if (joinedIn()) leave();
  setError("");
  setJoinedIn(at);
  sessionIn(at.id)?.join();
  if (callRoom() === at.id) setDock(true);
}
export function leave() {
  mine()?.leave();
  setJoinedIn(null);
}
export function togglePlaying() {
  const s = mine();
  s?.set(!s.playing()?.playing);
}
export function playNext() {
  const s = mine();
  const song = s?.playing()?.song;
  if (song) s.next(song.id);
}

/** Add a pasted link. `more`: the playlist it's in, when only the song was added. */
export async function addLink(text: string): Promise<{ added: number; more?: string }> {
  const s = mine();
  const link = parseLink(text);
  if (!s || !link) throw Error("Paste a YouTube video or playlist link.");
  let videos: string[];
  if (link.video) {
    if (!(await lookUp(link.video))) throw Error("That video is private, gone, or can't be played outside YouTube.");
    videos = [link.video];
  } else videos = await loadPlaylist(link.list!);
  if (mine() !== s) return { added: 0 };
  const added = s.add(videos);
  if (!added) throw Error("The queue is full.");
  // YouTube's endless "mixes" (RD…) aren't a list anyone chose.
  return { added, more: link.video && link.list && !link.list.startsWith("RD") ? link.list : undefined };
}

// ---- your volume, yours alone
const KEY = "hyper-listen-volume";
const saved = Number(localStorage.getItem(KEY) ?? 0.5);
const [volume, setVolume] = createSignal(saved >= 0 && saved <= 1 ? saved : 0.5);
const [muted, setMuted] = createSignal(false);
export { muted, setMuted };
export const level = () => (muted() ? 0 : volume());
export function changeVolume(v: number) {
  setVolume(v);
  setMuted(v === 0);
  if (v) localStorage.setItem(KEY, String(v));
}
export const toggleMuted = () => (volume() ? setMuted(!muted()) : changeVolume(0.5));

// ---- starting up and shutting down
export const matrixBackend = async (): Promise<Backend> => {
  const me = await api.myProfile();
  return {
    me: { userId: me.userId, deviceId: me.deviceId ?? "" },
    send: api.sendListen,
    people: api.roomPeople,
    follow(receive) {
      const off = events.listen(receive);
      return () => void off.then((stop) => stop());
    },
  };
};
/** Follow sessions in your chats until the returned function is called. */
export function followListening(getBackend: () => Promise<Backend>): () => void {
  let stopped = false;
  let off = () => {};
  const tick = setInterval(() => sessions.forEach((s) => s.tick()), 5000);
  const bye = () => sessions.forEach((s) => s.bye());
  window.addEventListener("pagehide", bye);
  void getBackend().then((b) => {
    if (stopped) return;
    backend = b;
    off = b.follow((m) => sessionIn(m.roomId)?.receive({ userId: m.userId, deviceId: m.deviceId }, m.content));
    if (paneOpen()) sessionIn(place().id)?.watch(true);
  }).catch((e) => console.warn("[listen]", errorText(e)));
  return () => {
    stopped = true;
    clearInterval(tick);
    window.removeEventListener("pagehide", bye);
    off();
    bye();
    sessions.clear();
    backend = undefined;
    askedFor.clear();
    setPeople({});
    setJoinedIn(null);
    setPaneOpen(false);
    setPaneShown(false);
    changed();
  };
}
