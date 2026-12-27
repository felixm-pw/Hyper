// Listen Together's shared session: who's listening, the queue, and what's
// playing. No Matrix, YouTube or UI in here: messages go out through `send`
// and come in through `receive`, so two of these can be tested against each
// other (tests/integration/listen.test.mjs).
//
// There's no host. Everyone holds the whole session, and it's built so that
// messages can cross, repeat or arrive late and all copies still end up alike:
//  * Songs are only ever added (`songs`) or finished with (`gone`). The queue
//    is what's left, so merging two copies is a union.
//  * What's playing is one value; the highest (rev, author) wins.
//  * Positions are "this many seconds in, at this moment", and each person's
//    clock is compared with yours by timing a message there and back.
// A session lives as long as someone is listening.

export type PeerId = { userId: string; deviceId: string };
export type Song = { id: string; video: string; by: string };
export type Play = {
  rev: number;
  author: string;
  song: Song | null;
  playing: boolean;
  /** Seconds in, at the local time `at`. */
  position: number;
  at: number;
};
type Peer = PeerId & { joined: boolean; seen: number; rtt: number; offset: number };
type Queued = Song & { order: number };
type SongWire = [id: string, video: string, by: string, order: number];

type Wire = {
  v: 1;
  /** The sender's clock. */
  sent: number;
  joined: boolean;
  bye?: true;
  /** "all": send me the session. "time": just answer, to compare clocks. */
  ask?: "all" | "time";
  /** The `sent` of the message this answers. */
  echo?: number;
  add?: SongWire[];
  gone?: string[];
  play?: { rev: number; author: string; song: SongWire | null; playing: boolean; position: number };
  /** How much the sender knows; a mismatch means one of you missed something. */
  size?: string;
};

export const MAX_QUEUE = 500;
const MAX_KNOWN = 5000;
const CHUNK = 150;
export const BEAT_MS = 30_000;
/** Browsers slow a hidden tab's timers to once a minute. */
const GONE_MS = 150_000;
const STALE_MS = 120_000;
/** A message's usual trip, until the clocks have been compared. */
const GUESS_MS = 150;

const VIDEO = /^[\w-]{11}$/;
const ID = /^[a-z0-9]{6,24}$/;
const USER = /^@[^\s]{1,254}$/;
const key = (p: PeerId) => `${p.userId}|${p.deviceId}`;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const newer = (a: { rev: number; author: string }, b: { rev: number; author: string } | null) =>
  !b || a.rev > b.rev || (a.rev === b.rev && a.author > b.author);
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join("");

function readSong(raw: unknown): Queued | null {
  if (!Array.isArray(raw)) return null;
  const [id, video, by, order] = raw;
  if (typeof id !== "string" || !ID.test(id) || typeof video !== "string" || !VIDEO.test(video)) return null;
  if (typeof by !== "string" || !USER.test(by) || !finite(order)) return null;
  return { id, video, by, order };
}

export function createSession(opts: {
  me: PeerId;
  /** To these devices, or to everyone in the chat. */
  send: (content: Record<string, unknown>, to?: PeerId[]) => void;
  changed: () => void;
  now?: () => number;
}) {
  const now = opts.now ?? Date.now;
  const me = key(opts.me);
  const songs = new Map<string, Queued>();
  const gone = new Set<string>();
  const peers = new Map<string, Peer>();
  const hinted = new Map<string, number>();
  let play: Play | null = null;
  let joined = false;
  let watching = false;
  let lastBeat = 0;

  const size = () => `${songs.size}/${gone.size}`;
  const wireSong = (s: Queued): SongWire => [s.id, s.video, s.by, s.order];
  const position = (p = play) => (!p ? 0 : Math.max(0, p.position + (p.playing ? (now() - p.at) / 1000 : 0)));
  const queue = (): Song[] =>
    [...songs.values()]
      .filter((s) => !gone.has(s.id) && s.id !== play?.song?.id)
      .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  const wirePlay = (): Wire["play"] => play ? {
    rev: play.rev, author: play.author, playing: play.playing, position: position(),
    song: play.song && [play.song.id, play.song.video, play.song.by, songs.get(play.song.id)?.order ?? 0],
  } : undefined;

  const post = (body: Partial<Wire>, to?: PeerId[]) => {
    if (to && !to.length) return;
    opts.send({ v: 1, sent: now(), joined, ...body }, to);
  };
  const everyone = () => [...peers.values()].map(({ userId, deviceId }) => ({ userId, deviceId }));
  const others = () => [...peers.values()].filter((p) => p.joined);

  /** The whole session, in pieces that fit in a message. */
  function sendAll(to: PeerId[], first: Partial<Wire>) {
    const add = [...songs.values()].filter((s) => !gone.has(s.id)).map(wireSong);
    const done = [...gone];
    post({ ...first, play: wirePlay(), add: add.slice(0, CHUNK), gone: done.slice(0, CHUNK) }, to);
    for (let i = CHUNK; i < Math.max(add.length, done.length); i += CHUNK)
      post({ add: add.slice(i, i + CHUNK), gone: done.slice(i, i + CHUNK) }, to);
  }

  function setPlay(song: Song | null, playing: boolean, at: number) {
    play = { rev: (play?.rev ?? 0) + 1, author: me, song, playing, position: at, at: now() };
  }
  function clear() {
    songs.clear();
    gone.clear();
    play = null;
  }
  /** Nobody's left: the session is over. */
  function maybeOver() {
    if (!joined && !others().length) clear();
  }

  function mergeSongs(add: unknown, done: unknown) {
    if (Array.isArray(done)) for (const id of done.slice(0, MAX_KNOWN))
      if (typeof id === "string" && ID.test(id) && gone.size < MAX_KNOWN) gone.add(id);
    if (Array.isArray(add)) for (const raw of add.slice(0, MAX_QUEUE)) {
      const song = readSong(raw);
      if (song && !songs.has(song.id) && songs.size < MAX_KNOWN) songs.set(song.id, song);
    }
    // Finished songs aren't sent in full, so count them the same everywhere.
    for (const id of gone) songs.delete(id);
  }

  function mergePlay(raw: unknown, sentAt: number, from: string) {
    const p = raw as NonNullable<Wire["play"]> | undefined;
    if (!p || typeof p !== "object" || !Number.isSafeInteger(p.rev) || p.rev < 1 || p.rev > 1e9) return;
    if (typeof p.author !== "string" || p.author.length > 600 || !finite(p.position) || p.position < 0) return;
    const song = p.song ? readSong(p.song) : null;
    if (p.song && !song) return;
    // The same change again: only from whoever made it, whose timing is right.
    const again = play?.rev === p.rev && play.author === p.author;
    if (again ? from !== p.author : !newer(p, play)) return;
    if (song && !songs.has(song.id) && !gone.has(song.id)) songs.set(song.id, song);
    play = {
      rev: p.rev, author: p.author, playing: p.playing === true && !!song, position: p.position, at: sentAt,
      song: song && { id: song.id, video: song.video, by: song.by },
    };
  }

  function beat() {
    lastBeat = now();
    for (const p of peers.values())
      post({ play: joined ? wirePlay() : undefined, size: size(), ask: p.rtt > 400 ? "time" : undefined }, [p]);
    // Nobody has answered yet: they may have been offline when we asked.
    if (watching && !others().length) post({ ask: "all" });
  }

  function change(body: Partial<Wire>) {
    post({ ...body, size: size() }, everyone());
    opts.changed();
  }

  return {
    joined: () => joined,
    /** Someone else is listening. */
    live: () => others().length > 0,
    listeners: () => [...new Set([...(joined ? [opts.me.userId] : []), ...others().map((p) => p.userId)])],
    playing: () => play,
    position: () => position(),
    queue,

    receive(from: PeerId, raw: unknown) {
      const m = raw as Wire;
      const id = key(from);
      if (id === me || !m || typeof m !== "object" || m.v !== 1 || !finite(m.sent)) return;
      const t = now();
      let peer = peers.get(id);
      const answered = finite(m.echo) && m.echo <= t && t - m.echo < STALE_MS;
      const age = t - (m.sent - (peer?.rtt !== Infinity ? (peer?.offset ?? 0) : 0));
      if (!answered && Math.abs(age) > STALE_MS) {
        // Held back while we were offline (or their clock is off): it says
        // nothing about now, but they may still be there. Ask, and answer:
        // an answer proves it's current whatever the clocks say.
        if (m.ask === "all" && joined) sendAll([from], { echo: m.sent, ask: "time" });
        else if (m.ask) post({ echo: m.sent, ask: "time" }, [from]);
        if (m.joined && !m.bye && t - (hinted.get(id) ?? -Infinity) > 60_000) {
          hinted.set(id, t);
          post({ ask: "all" }, [from]);
        }
        return;
      }
      if (m.bye) {
        peers.delete(id);
        maybeOver();
        return opts.changed();
      }
      const met = !peer;
      if (!peer) {
        if (peers.size >= 200) return;
        peers.set(id, (peer = { ...from, joined: false, seen: t, rtt: Infinity, offset: 0 }));
      }
      peer.seen = t;
      peer.joined = m.joined === true;
      if (answered) {
        const rtt = t - m.echo!;
        if (rtt <= peer.rtt * 1.2) {
          peer.rtt = rtt;
          peer.offset = m.sent - (m.echo! + rtt / 2);
        }
      }
      if (peer.joined) {
        mergeSongs(m.add, m.gone);
        const sentAt = Number.isFinite(peer.rtt) ? m.sent - peer.offset : t - GUESS_MS;
        mergePlay(m.play, Math.min(t, sentAt), id);
      }
      // Answer. Someone new also gets asked back, so both know both clocks.
      const askBack = peer.rtt === Infinity ? "time" as const : undefined;
      const missed = joined && typeof m.size === "string" && m.size !== size();
      if ((m.ask === "all" || missed) && joined) sendAll([from], { echo: m.sent, ask: askBack });
      else if (m.ask) post({ echo: m.sent, ask: askBack }, [from]);
      else if (met && peer.joined) post({ ask: "all" }, [from]); // just started: follow along
      if (!peer.joined) maybeOver();
      opts.changed();
    },

    /** Call every few seconds. */
    tick() {
      const t = now();
      let lost = false;
      for (const [id, p] of peers) if (t - p.seen > GONE_MS) lost = peers.delete(id) || lost;
      if (lost) {
        maybeOver();
        opts.changed();
      }
      if (t - lastBeat >= BEAT_MS) beat();
    },
    /** The pane is open: find out whether anyone's listening. */
    watch(on: boolean) {
      if (on && !watching) post({ ask: "all" });
      watching = on;
    },
    join() {
      if (joined) return;
      joined = true;
      lastBeat = now();
      post({ ask: "all", play: wirePlay() });
      opts.changed();
    },
    leave() {
      if (!joined) return;
      joined = false;
      // Still following along with whoever's left.
      if (others().length) post({}, everyone());
      else {
        post({ bye: true }, everyone());
        clear();
      }
      opts.changed();
    },
    /** Closing Hyper. */
    bye() {
      if (joined || peers.size) post({ joined: false, bye: true }, everyone());
      joined = watching = false;
      peers.clear();
      clear();
    },

    /** Returns how many fit. */
    add(videos: string[]) {
      const room = Math.max(0, MAX_QUEUE - queue().length);
      let order = Math.max(0, ...[...songs.values()].map((s) => s.order));
      const added = videos.filter((v) => VIDEO.test(v)).slice(0, room)
        .map((video): Queued => ({ id: newId(), video, by: opts.me.userId, order: ++order }));
      if (!added.length) return 0;
      for (const s of added) songs.set(s.id, s);
      if (!play?.song) {
        const { id, video, by } = added[0];
        setPlay({ id, video, by }, true, 0);
      }
      for (let i = 0; i < added.length; i += CHUNK) {
        const last = i + CHUNK >= added.length;
        post({ add: added.slice(i, i + CHUNK).map(wireSong), ...(last && { play: wirePlay(), size: size() }) }, everyone());
      }
      opts.changed();
      return added.length;
    },
    remove(id: string) {
      gone.add(id);
      songs.delete(id);
      change({ gone: [id] });
    },
    /** On from `from` (if that's still what's playing), to `to` or the next in line. */
    next(from: string, to?: string) {
      if (play?.song?.id !== from) return;
      const list = queue();
      const song = (to ? list.find((s) => s.id === to) : list[0]) ?? null;
      if (to && !song) return;
      gone.add(from);
      songs.delete(from);
      setPlay(song && { id: song.id, video: song.video, by: song.by }, !!song, 0);
      change({ gone: [from], play: wirePlay() });
    },
    start(id: string) {
      if (play?.song) return this.next(play.song.id, id);
      const song = queue().find((s) => s.id === id);
      if (!song) return;
      setPlay({ id: song.id, video: song.video, by: song.by }, true, 0);
      change({ play: wirePlay() });
    },
    /** Play, pause or seek, for everyone. */
    set(playing: boolean, seconds = position()) {
      if (!play?.song) return;
      setPlay(play.song, playing, Math.max(0, seconds));
      change({ play: wirePlay() });
    },
  };
}
export type ListenSession = ReturnType<typeof createSession>;
