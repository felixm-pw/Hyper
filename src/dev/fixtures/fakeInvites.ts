// Dev tool (right-click → Add fake invite): a made-up invite to a DM, a group
// chat or a server, for trying the Notifications page. They exist only here:
// accepting or declining one just takes it away (the app never asks the server).

import type { Invite } from "@/types";

const PEOPLE = ["Nova", "Kai", "Robin", "Ezra", "Mila", "Juno", "Ash", "Wren", "Theo", "Sasha", "Remy", "Ivy"];
const GROUPS: [string, string][] = [
  ["Weekend plans", "Cabin trip, who's driving?"],
  ["Book club", "This month: Piranesi"],
  ["Flat 4B", "Bins go out Thursday"],
  ["Game night", "Friday 8pm, bring snacks"],
  ["Birthday surprise", "Don't tell Robin"],
];
const SERVERS: [string, string][] = [
  ["Pixel Pals", "Pixel art, game jams and memes"],
  ["Linux Lounge", "Distro wars welcome"],
  ["Synthwave Club", "Retro sounds, neon vibes"],
  ["Indie Devs", "Ship it, then fix it"],
  ["Coffee & Code", "Morning standups, no meetings"],
];

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
let n = 0;

/** Invites made by the dev tool start with this (so the app knows not to ask the server). */
export const FAKE_INVITE = "!fake-invite-";
export const isFakeInvite = (i: Invite) => i.roomId.startsWith(FAKE_INVITE);

export function randomInvite(): Invite {
  const who = pick(PEOPLE);
  const inviterId = `@${who.toLowerCase()}:matrix.org`;
  const at = Date.now() - Math.floor(Math.random() * 3 * 86400_000);
  const roomId = `${FAKE_INVITE}${++n}-${Math.random().toString(36).slice(2, 8)}`;
  const kind = pick(["dm", "group", "server"] as const);
  if (kind === "dm") return { roomId, name: who, kind, members: 1, inviterId, inviterName: who, at };
  const [name, topic] = pick(kind === "group" ? GROUPS : SERVERS);
  const members = kind === "group" ? 3 + Math.floor(Math.random() * 6) : 20 + Math.floor(Math.random() * 900);
  return { roomId, name, kind, topic, members, inviterId, inviterName: who, at };
}
