// What a call's video is really doing, for tracking down a bad picture: how big
// it was captured, how big it left, how big it arrived, and what was in the way.
//
// It records from the first video on, so what happened early is there even if
// the panel (CallInfo.tsx) is opened late. The report has no names, addresses
// or keys in it, so it can be pasted anywhere.

import { createSignal } from "solid-js";
import type { LocalVideoTrack, RemoteTrackPublication, Room } from "livekit-client";

type Stat = Record<string, unknown> & { id: string; type: string };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const SAMPLE_MS = 2000;

export type VideoLine = {
  key: string;
  title: string;
  out: boolean;
  /** What went in: captured (yours), or what the sender said they share (theirs). */
  from?: { w: number; h: number };
  size?: { w: number; h: number };
  fps?: number;
  /** Frames a second the screen or camera itself gives. */
  sourceFps?: number;
  kbps?: number;
  /** How coarse the picture is, 0 (perfect) to 51 (mush) for H.264. */
  qp?: number;
  codec?: string;
  engine?: string;
  limited?: string;
  scale?: number;
  loss?: number;
  details: string[];
};
export type Link = { way: "sending" | "receiving"; how: string; rttMs?: number; roomKbps?: number };
export type Snapshot = { at: number; videos: VideoLine[]; links: Link[]; findings: string[] };

const [snapshot, setSnapshot] = createSignal<Snapshot | null>(null);
/** The latest look at your call (null: not in one, or nothing measured yet). */
export { snapshot as callSnapshot };

let changes: string[] = [];
let lastSize = new Map<string, string>();
let before = new Map<string, { at: number; bytes: number; frames: number; qp: number; lost: number; got: number }>();
let info: string[] = [];
let started = 0;

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const dims = (d?: { w: number; h: number }) => (d ? `${d.w}×${d.h}` : "?");
const mbps = (k?: number) => (k === undefined ? "?" : `${(k / 1000).toFixed(1)} Mbps`);
const sized = (w?: number, h?: number) => (w && h ? { w, h } : undefined);

function measure(key: string, all: Stat[], out: boolean): Omit<VideoLine, "key" | "title" | "out" | "details"> & { rtp?: Stat } {
  // simulcast: the biggest copy
  const rtp = all
    .filter((r) => r.type === (out ? "outbound-rtp" : "inbound-rtp") && r.kind === "video")
    .sort((a, b) => (num(b.frameWidth) ?? 0) - (num(a.frameWidth) ?? 0))[0];
  if (!rtp) return {};
  const report = all.find((r) => r.type === "remote-inbound-rtp" && r.localId === rtp.id);
  const now = {
    at: num(rtp.timestamp) ?? 0,
    bytes: num(out ? rtp.bytesSent : rtp.bytesReceived) ?? 0,
    frames: num(out ? rtp.framesEncoded : rtp.framesDecoded) ?? 0,
    qp: num(rtp.qpSum) ?? 0,
    lost: num(out ? report?.packetsLost : rtp.packetsLost) ?? 0,
    got: num(out ? rtp.packetsSent : rtp.packetsReceived) ?? 0,
  };
  const was = before.get(key);
  before.set(key, now);
  const ms = was ? now.at - was.at : 0;
  const frames = was ? now.frames - was.frames : 0;
  const packets = was ? now.got - was.got : 0;
  const efficient = out ? rtp.powerEfficientEncoder : rtp.powerEfficientDecoder;
  const reason = rtp.qualityLimitationReason;
  return {
    rtp,
    size: sized(num(rtp.frameWidth), num(rtp.frameHeight)),
    fps: was && ms > 0 ? Math.round((frames * 1000) / ms) : num(rtp.framesPerSecond),
    kbps: was && ms > 0 ? Math.round(((now.bytes - was.bytes) * 8) / ms) : undefined,
    qp: was && frames > 0 && rtp.qpSum !== undefined ? Math.round((now.qp - was.qp) / frames) : undefined,
    codec: (all.find((r) => r.id === rtp.codecId)?.mimeType as string | undefined)?.replace(/^video\//, ""),
    engine:
      [efficient === undefined ? "" : efficient ? "hardware" : "software", (out ? rtp.encoderImplementation : rtp.decoderImplementation) as string]
        .filter(Boolean).join(" · ") || undefined,
    limited: typeof reason === "string" && reason !== "none" ? reason : undefined,
    loss: was && packets > 0 ? Math.max(0, Math.round(((now.lost - was.lost) / packets) * 1000) / 10) : undefined,
  };
}

/** How one direction gets to the call server. Kinds only, never addresses. */
function linkOf(way: Link["way"], all: Stat[]): Link | null {
  const transport = all.find((r) => r.type === "transport" && r.selectedCandidatePairId);
  const pair = all.find((r) => r.type === "candidate-pair" && (transport ? r.id === transport.selectedCandidatePairId : r.selected || (r.nominated && r.state === "succeeded")));
  if (!pair) return null;
  const mine = all.find((r) => r.id === pair.localCandidateId);
  const relay = mine?.candidateType === "relay" ? ` through a relay (${String(mine.relayProtocol ?? "?")})` : "";
  const rtt = num(pair.currentRoundTripTime);
  const free = num(way === "sending" ? pair.availableOutgoingBitrate : pair.availableIncomingBitrate);
  return {
    way,
    how: `${String(mine?.protocol ?? "?").toUpperCase()}${relay}`,
    rttMs: rtt === undefined ? undefined : Math.round(rtt * 1000),
    roomKbps: free === undefined ? undefined : Math.round(free / 1000),
  };
}

/** Plain words for whatever looks wrong. */
export function findingsOf(videos: VideoLine[], links: Link[]): string[] {
  const out: string[] = [];
  for (const v of videos) {
    if (!v.title.includes("screen")) continue;
    const { from, size } = v;
    if (v.out) {
      if (from && from.h < 720) out.push(`Your browser only captured ${dims(from)}, so it can't be sharper than that. Share the whole screen, or make the window bigger.`);
      if (from && size && size.h < from.h * 0.95) {
        const why = v.limited === "cpu" ? "your computer can't keep up" : v.limited === "bandwidth" ? "the browser thinks the connection is too slow" : (v.scale ?? 1) > 1.01 ? "Hyper made it smaller because it was too choppy" : "no reason given";
        out.push(`Your screen is made smaller before it leaves: ${dims(from)} → ${dims(size)} (${why}).`);
      }
      if (!size) out.push("Your screen is shared, but no picture is leaving yet.");
    } else {
      if (from && size && size.h < from.h * 0.95) out.push(`${v.title} arrives at ${dims(size)} but was shared at ${dims(from)}: it's made smaller on their side, before it reaches you.`);
      if (from && from.h < 720) out.push(`${v.title} was only captured at ${dims(from)} on their side.`);
      if (!size) out.push(`${v.title}: no picture is arriving.`);
    }
    if (v.codec === "H264" && (v.qp ?? 0) > 36) out.push(`${v.title} is squeezed hard (coarseness ${v.qp} of 51), so it looks smeared even at ${dims(size)}.`);
    if ((v.loss ?? 0) >= 3) out.push(`${v.title}: ${v.loss}% of it is getting lost on the way.`);
  }
  for (const l of links) {
    if (/^TCP|relay/.test(l.how)) out.push(`You're ${l.way} over ${l.how}, which is slower than a direct UDP connection. A VPN, firewall or browser privacy setting can cause that.`);
    if ((l.rttMs ?? 0) > 250) out.push(`The call server is slow to answer (${l.rttMs} ms).`);
  }
  return [...new Set(out)];
}

async function look(room: Room, quality: () => string) {
  const videos: VideoLine[] = [];
  const read = async (from: { getStats: () => Promise<RTCStatsReport> | undefined } | undefined) =>
    [...((await from?.getStats()) ?? new Map()).values()] as Stat[];

  for (const pub of room.localParticipant.videoTrackPublications.values()) {
    const track = pub.track as LocalVideoTrack | undefined;
    if (!track?.sender) continue;
    const what = pub.source === "screen_share" ? "screen" : "camera";
    const all = await read(track.sender);
    const { rtp, ...m } = measure(`out:${what}`, all, true);
    const set = track.mediaStreamTrack.getSettings();
    const p = track.sender.getParameters();
    const asked = p.encodings?.[0];
    const source = all.find((r) => r.type === "media-source" && r.kind === "video");
    videos.push({
      key: `out:${what}`, title: `Your ${what}`, out: true, ...m,
      from: sized(set.width, set.height),
      sourceFps: num(source?.framesPerSecond),
      scale: asked?.scaleResolutionDownBy,
      details: [
        ...(what === "screen" ? [`quality picked: ${quality()}`] : []),
        `sharing: ${(set as { displaySurface?: string }).displaySurface ?? "?"} · hint: ${track.mediaStreamTrack.contentHint || "none"} · prefers: ${(p as { degradationPreference?: string }).degradationPreference ?? "?"}`,
        `asked for: ${(p.encodings ?? []).map((e) => `${e.active === false ? "off" : "on"} ÷${(e.scaleResolutionDownBy ?? 1).toFixed(2)} max ${mbps(e.maxBitrate === undefined ? undefined : e.maxBitrate / 1000)} ${e.maxFramerate ?? "?"} fps`).join(" | ") || "nothing"}`,
        `aiming for: ${mbps(num(rtp?.targetBitrate) === undefined ? undefined : num(rtp?.targetBitrate)! / 1000)} · held back (seconds): ${JSON.stringify(rtp?.qualityLimitationDurations ?? {})}`,
        `resent packets: ${num(rtp?.retransmittedPacketsSent) ?? "?"} · picture requests: ${num(rtp?.pliCount) ?? "?"} · size changes: ${num(rtp?.qualityLimitationResolutionChanges) ?? "?"}`,
      ],
    });
  }

  let n = 0;
  for (const person of room.remoteParticipants.values()) {
    n++;
    for (const p of person.videoTrackPublications.values()) {
      const pub = p as RemoteTrackPublication;
      const what = pub.source === "screen_share" ? "screen" : "camera";
      const key = `in:${n}:${what}`;
      const track = pub.track as unknown as { receiver?: RTCRtpReceiver; streamState?: string } | undefined;
      const all = await read(track?.receiver);
      const { rtp, ...m } = measure(key, all, false);
      videos.push({
        key, title: `${room.remoteParticipants.size > 1 ? `Person ${n}'s` : "Their"} ${what}`, out: false, ...m,
        from: sized(pub.dimensions?.width, pub.dimensions?.height),
        details: [
          `subscribed: ${pub.isSubscribed} · muted: ${pub.isMuted} · stream: ${track?.streamState ?? "?"} · several sizes: ${pub.simulcasted ?? "?"}`,
          `freezes: ${num(rtp?.freezeCount) ?? "?"} (${num(rtp?.totalFreezesDuration) ?? "?"} s) · dropped frames: ${num(rtp?.framesDropped) ?? "?"} · jitter: ${rtp?.jitter ?? "?"} s · resend requests: ${num(rtp?.nackCount) ?? "?"} · picture requests: ${num(rtp?.pliCount) ?? "?"}`,
        ],
      });
    }
  }

  // (LiveKit keeps the connections themselves to itself.)
  const engine = (room as unknown as { engine?: { pcManager?: Record<"publisher" | "subscriber", { getStats: () => Promise<RTCStatsReport> | undefined } | undefined> } }).engine;
  const [up, down] = await Promise.all([read(engine?.pcManager?.publisher), read(engine?.pcManager?.subscriber)]);
  const links = [linkOf("sending", up), linkOf("receiving", down)].filter((l): l is Link => !!l);

  const at = Date.now();
  for (const v of videos) {
    const now = `${dims(v.size)}`;
    if (lastSize.get(v.key) === now) continue;
    lastSize.set(v.key, now);
    changes.push(`${clock(at - started)} ${v.title}: ${now} · ${v.fps ?? "?"} fps · ${mbps(v.kbps)}${v.limited ? ` · held back by ${v.limited}` : ""}`);
    if (changes.length > 60) changes.splice(10, 1); // the start matters most
  }
  const server = room.serverInfo;
  info = [
    `call server: LiveKit ${server?.version ?? "?"}${server?.region ? ` (${server.region})` : ""} · people: ${room.remoteParticipants.size + 1} · state: ${room.state}`,
  ];
  return { at, videos, links, findings: findingsOf(videos, links) };
}

/** Record `room` until the returned function is called. */
export function recordCall(room: Room, quality: () => string): () => void {
  changes = [];
  info = [];
  lastSize = new Map();
  before = new Map();
  started = Date.now();
  let busy = false;
  let over = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const s = await look(room, quality);
      if (!over) setSnapshot(s);
    } catch (e) {
      console.warn("[call] couldn't read the call's statistics", e);
    } finally {
      busy = false;
    }
  };
  const timer = window.setInterval(() => void tick(), SAMPLE_MS);
  void tick();
  return () => {
    over = true;
    clearInterval(timer);
    setSnapshot(null);
  };
}

/** Which build this is: the website's main script is named after its contents. */
const build = () =>
  [...document.scripts].map((s) => s.src.match(/index-([\w-]+)\.js/)?.[1]).find(Boolean) ?? (import.meta.env.DEV ? "dev server" : "?");

/** Everything, as text to paste. */
export function callReport(s: Snapshot | null = snapshot()): string {
  const lines = [
    "Hyper call report",
    `${new Date().toISOString()} · build ${build()} · ${import.meta.env.MODE === "web" ? "website" : "desktop"}`,
    `${navigator.userAgent}`,
    `processor threads: ${navigator.hardwareConcurrency ?? "?"} · screen: ${screen.width}×${screen.height} at ${devicePixelRatio}x · window ${document.visibilityState}`,
    ...info,
  ];
  if (!s) return [...lines, "", "Nothing measured yet."].join("\n");
  lines.push(`into the call: ${clock(s.at - started)}`, "", "FINDINGS", ...(s.findings.length ? s.findings.map((f) => `- ${f}`) : ["- nothing stands out"]), "", "CONNECTION");
  lines.push(...(s.links.length ? s.links.map((l) => `- ${l.way}: ${l.how} · ${l.rttMs ?? "?"} ms · room for ${mbps(l.roomKbps)}`) : ["- unknown"]), "", "VIDEO");
  for (const v of s.videos) {
    lines.push(
      `- ${v.title} (${v.out ? "sending" : "receiving"})`,
      `    ${v.out ? "captured" : "shared at"} ${dims(v.from)}${v.sourceFps === undefined ? "" : ` at ${Math.round(v.sourceFps)} fps`} → ${v.out ? "leaving" : "arriving"} ${dims(v.size)} at ${v.fps ?? "?"} fps, ${mbps(v.kbps)}`,
      `    ${v.codec ?? "?"} · ${v.engine ?? "?"} · coarseness ${v.qp ?? "?"} · lost ${v.loss ?? "?"}% · held back by ${v.limited ?? "nothing"}`,
      ...v.details.map((d) => `    ${d}`),
    );
  }
  if (!s.videos.length) lines.push("- none");
  return [...lines, "", "SIZE CHANGES (time in the call)", ...(changes.length ? changes.map((c) => `- ${c}`) : ["- none"])].join("\n");
}
