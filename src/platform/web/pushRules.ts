// Per-chat notification modes, as push rules on your Matrix account: the same
// ones the desktop app writes (src-tauri/src/matrix/notify.rs), so a mute
// counts everywhere, including for notifications sent to your phone.
//
// Servers start muted in Hyper, and channels follow their server. Matrix knows
// neither, so while a phone gets notifications, channels also have a "quiet"
// rule each. It names its channel by a pattern, not exactly, so that apps don't
// take it for a mode you chose for that channel.
import { ConditionKind, PushRuleActionName, PushRuleKind, TweakName, type IPushRule, type MatrixClient, type Room } from "matrix-js-sdk";
import { del, get, set } from "idb-keyval";
import type { NotifyMode } from "@/types";
import { emit } from "./events";
import { isActive, store } from "./session";

type Modes = Record<string, NotifyMode>;
const QUIET = "hyper.quiet.";
const MENTION = QUIET + "mention.";
export const APP_ID = "hyper.web.push";

const rules = (c: MatrixClient, kind: PushRuleKind): IPushRule[] => c.pushRules?.global?.[kind] ?? [];
const roomOf = (rule: IPushRule) =>
  rule.conditions?.map((x) => (x.kind === ConditionKind.EventMatch && x.key === "room_id" ? x.pattern : undefined)).find(Boolean);
const notifies = (rule: IPushRule) => rule.actions.includes(PushRuleActionName.Notify);

// Modes kept only in this browser by earlier versions, until they're on the account.
let leftover: Modes = {};
let loaded = false;
let changing = 0;

/** The chats you've set a mode for. */
function modes(c: MatrixClient): Modes {
  const out: Modes = { ...leftover };
  for (const r of rules(c, PushRuleKind.RoomSpecific)) if (r.enabled) out[r.rule_id] = notifies(r) ? "all" : "mentions";
  for (const r of rules(c, PushRuleKind.Override)) {
    const id = roomOf(r);
    if (id && r.enabled && !notifies(r) && !r.rule_id.startsWith(QUIET)) out[id] = "mute";
  }
  return out;
}

/** Tell the app, unless a change is on its way (the old modes would flash back). */
export function emitModes(c: MatrixClient) {
  if (c.pushRules && loaded && !changing) emit("notifyModes", modes(c));
}

async function write(c: MatrixClient, id: string, mode: NotifyMode | "default") {
  const old = [
    ...rules(c, PushRuleKind.Override).filter((r) => !r.rule_id.startsWith(QUIET) && (r.rule_id === id || roomOf(r) === id)).map((r) => [PushRuleKind.Override, r.rule_id] as const),
    ...rules(c, PushRuleKind.RoomSpecific).filter((r) => r.rule_id === id).map((r) => [PushRuleKind.RoomSpecific, r.rule_id] as const),
  ];
  const kind = mode === "mute" ? PushRuleKind.Override : PushRuleKind.RoomSpecific;
  if (mode === "mute")
    await c.addPushRule("global", kind, id, { conditions: [{ kind: ConditionKind.EventMatch, key: "room_id", pattern: id }], actions: [] });
  else if (mode !== "default")
    await c.addPushRule("global", kind, id, {
      actions: mode === "all" ? [PushRuleActionName.Notify, { set_tweak: TweakName.Sound, value: "default" }] : [],
    });
  for (const [k, rule] of old) if (mode === "default" || k !== kind || rule !== id) await c.deletePushRule("global", k, rule);
}

export async function setMode(c: MatrixClient, id: string, mode: NotifyMode | "default") {
  changing++;
  try {
    await write(c, id, mode);
    if (id in leftover) {
      delete leftover[id];
      await set("modes", leftover, store);
    }
    await c.getPushRules();
  } finally {
    changing--;
  }
  emitModes(c);
}

/** Once per start: put modes only this browser knew on the account. Ones already there win. */
export async function moveModes(c: MatrixClient) {
  leftover = (await get<Modes>("modes", store)) ?? {};
  loaded = true;
  if (!Object.keys(leftover).length || !c.pushRules) return;
  const local = leftover;
  leftover = {};
  const there = modes(c);
  leftover = local;
  try {
    for (const [id, mode] of Object.entries(local)) if (!there[id] && isActive(c)) await write(c, id, mode);
    await c.getPushRules();
    if (!isActive(c)) return;
    await del("modes", store);
    leftover = {};
  } catch (e) {
    console.warn("[push] couldn't save mutes to the account yet", e);
  }
}

// ------------------------------------------------------------ unread counts

/** A chat's unread count. Servers stop counting where a rule keeps them quiet, so count here. */
export function unreadCount(c: MatrixClient, room: Room): number {
  const count = room.getUnreadNotificationCount();
  if (count) return count;
  const mode = modes(c)[room.roomId];
  if (mode !== "mute" && mode !== "mentions" && !quiet(c).has(room.roomId)) return 0;
  const me = c.getSafeUserId();
  let n = 0;
  for (const e of room.getLiveTimeline().getEvents().slice().reverse()) {
    if (e.getSender() === me || room.hasUserReadEvent(me, e.getId()!)) break;
    if (["m.room.message", "m.room.encrypted", "m.sticker"].includes(e.getType()) && !e.isRedacted() && !e.isRelation("m.replace")) n++;
  }
  return n;
}

// ------------------------------------------------------------ quiet channels

/** Channels with a quiet rule, and what it does. */
function quiet(c: MatrixClient): Map<string, "mute" | "mentions"> {
  const out = new Map<string, "mute" | "mentions">();
  for (const { rule_id: id } of rules(c, PushRuleKind.Override)) {
    if (id.startsWith(MENTION)) out.set(id.slice(MENTION.length), "mentions");
    else if (id.startsWith(QUIET) && !out.has(id.slice(QUIET.length))) out.set(id.slice(QUIET.length), "mute");
  }
  return out;
}

function wanted(c: MatrixClient, servers: { id: string; channels: string[] }[]) {
  const set = modes(c);
  const out = new Map<string, "mute" | "mentions">();
  for (const s of servers)
    for (const id of s.channels) {
      const mode = set[s.id] ?? "mute"; // as in notifyModes.tsx
      if (set[id] || mode === "all") out.delete(id);
      else out.set(id, mode);
    }
  return out;
}

let phones: boolean | undefined; // whether any phone gets notifications; asked when it matters
let working = false;

/** Keep the quiet rules right. `check` asks again which phones there are. */
export async function syncQuiet(c: MatrixClient, servers: { id: string; channels: string[] }[], check = false) {
  if (working || !c.pushRules || changing) return;
  working = true;
  try {
    if (check || phones === undefined) phones = await hasPhones(c);
    const differs = () => {
      const have = quiet(c), want = phones ? wanted(c, servers) : new Map<string, "mute" | "mentions">();
      return [...new Set([...have.keys(), ...want.keys()])].filter((id) => have.get(id) !== want.get(id)).map((id) => [id, have.get(id), want.get(id)] as const);
    };
    if (!differs().length) return;
    if (!check) phones = await hasPhones(c); // a phone may have joined or left since
    const todo = differs();
    for (const [id, before, after] of todo) {
      if (!isActive(c)) return;
      if (before === "mentions") await c.deletePushRule("global", PushRuleKind.Override, MENTION + id);
      if (before && !after) await c.deletePushRule("global", PushRuleKind.Override, QUIET + id);
      if (!after) continue;
      const here = { kind: ConditionKind.EventMatch, key: "room_id", pattern: id.slice(0, -1) + "?" } as const;
      if (!before) await c.addPushRule("global", PushRuleKind.Override, QUIET + id, { conditions: [here], actions: [] });
      // New rules go first, so a mention is seen before the channel is silenced.
      if (after === "mentions")
        await c.addPushRule("global", PushRuleKind.Override, MENTION + id, {
          conditions: [here, { kind: ConditionKind.EventPropertyContains, key: "content.m\\.mentions.user_ids", value: c.getSafeUserId() }],
          actions: [PushRuleActionName.Notify, { set_tweak: TweakName.Sound, value: "default" }, { set_tweak: TweakName.Highlight }],
        });
    }
    if (todo.length) await c.getPushRules();
  } catch (e) {
    console.warn("[push] couldn't update quiet channels yet", e); // tried again on the next change
  } finally {
    working = false;
  }
}

async function hasPhones(c: MatrixClient) {
  return (await c.getPushers()).pushers.some((p) => p.app_id === APP_ID);
}
