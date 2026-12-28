import { editContent, emojiHtml, textContent } from "./emoji";
import { EventStatus, EventType, MsgType, ReceiptType, RelationType, RoomEvent, type MatrixEvent, type Room } from "matrix-js-sdk";
import type { Item, Reaction, TimelinePatch } from "@/types";
import { GAME_FIELD } from "@/features/games/games";
import type { ClientApi } from "../contracts";
import { client } from "./session";
import { cachedImage, download } from "./media";
export function room(id: string) {
  const r = client().getRoom(id);
  if (!r) throw Error("Room unavailable");
  return r;
}
const text = (s: unknown) => (typeof s === "string" ? s : "");
const messages = (r: Room) => r.getLiveTimeline().getEvents();
// A message you send has a made-up id ("~…") until the server gives it one.
// On screen it keeps the first, so the row (and an edit you're typing in it)
// isn't replaced when that happens.
const shownIds = new WeakMap<MatrixEvent, string>();
const echoes = new Map<string, MatrixEvent>();
function shownId(e: MatrixEvent, id: string) {
  const known = shownIds.get(e);
  if (known) return known;
  shownIds.set(e, id);
  if (id.startsWith("~")) echoes.set(id, e);
  return id;
}
const failed = (e: MatrixEvent) => e.status === EventStatus.NOT_SENT || e.status === EventStatus.CANCELLED;
/** The server's id for a message, once it has one. */
function serverId(r: Room, target: string): Promise<string> {
  const e = echoes.get(target);
  if (!target.startsWith("~") || !e) return Promise.resolve(target);
  return new Promise((resolve, reject) => {
    const check = () => {
      const id = e.getId()!;
      if (id.startsWith("~") && !failed(e)) return false;
      r.off(RoomEvent.LocalEchoUpdated, check);
      id.startsWith("~") ? reject(Error("That message couldn't be sent.")) : resolve(id);
      return true;
    };
    if (!check()) r.on(RoomEvent.LocalEchoUpdated, check);
  });
}
function rows(r: Room) {
  const me = client().getUserId();
  const list: Item[] = [];
  const byId = new Map<string, Item>();
  const relations: MatrixEvent[] = [];
  for (const e of messages(r)) {
    const id = e.getId(),
      sender = e.getSender();
    if (!id || !sender) continue;
    if (e.getRelation()?.rel_type === RelationType.Replace || e.getType() === EventType.Reaction) {
      relations.push(e);
      continue;
    }
    if (!["m.room.message", "m.room.encrypted", "m.sticker"].includes(e.getType())) continue;
    const deleted = e.isRedacted();
    // As first sent for a /roll or /flip, or an edit could change the result.
    const original = deleted ? {} : e.getOriginalContent();
    const b = deleted ? {} : original[GAME_FIELD] ? original : e.getContent();
    const type = text(b.msgtype).slice(2);
    const kind: Item["kind"] = deleted
      ? "deleted"
      : e.getType() === "m.room.encrypted" || e.isDecryptionFailure()
        ? "utd"
        : e.getType() === "m.sticker"
          ? "sticker"
          : ((["image", "file", "audio", "video", "emote", "notice"] as const).find((k) => k === type) ??
            "text");
    const own = sender === me;
    const readable = kind !== "deleted" && kind !== "utd";
    const valid = !e.status && readable;
    const changeable = own && readable && !failed(e); // also while it's still being sent
    const reply = deleted ? undefined : e.replyEventId;
    const parent = reply ? byId.get(reply) : undefined;
    const body = text(b.body);
    const file = text(b.filename);
    const game = kind === "text" ? b[GAME_FIELD] : undefined;
    const item: Item = {
      id: shownId(e, id),
      target: id,
      sender,
      own,
      ts: e.getTs(),
      kind,
      body: deleted ? "Message deleted" : file || body,
      html: ["text", "notice", "emote"].includes(kind) ? emojiHtml(body, b, refreshImages) : undefined,
      caption: file && file !== body ? body : null,
      readBy: r
        .getReceiptsForEvent(e)
        .filter((x) => x.type === ReceiptType.Read && x.userId !== me)
        .map((x) => x.userId),
      senderName: e.sender?.name,
      game,
      editable: changeable && !game && ["text", "emote"].includes(kind),
      deletable: changeable,
      replyable: valid,
      width: Number(b.info?.w) || undefined,
      height: Number(b.info?.h) || undefined,
      size: Number(b.info?.size) || undefined,
      mime: text(b.info?.mimetype),
      replyTo: reply
        ? {
            target: reply,
            sender: parent?.sender,
            senderName: parent?.senderName,
            body: parent?.body,
            kind: parent?.kind,
          }
        : null,
    };
    byId.set(id, item);
    list.push(item);
  }
  for (const e of relations) {
    const rel = e.getRelation();
    const item = rel?.event_id ? byId.get(rel.event_id) : undefined;
    if (!rel || !item || item.kind === "deleted" || e.isRedacted()) continue;
    if (rel.rel_type === RelationType.Replace && item.sender === e.getSender()) {
      if (item.game) continue; // a roll stays as it fell
      const edit = e.getContent()["m.new_content"];
      item.body = text(edit?.body);
      item.html = emojiHtml(item.body, edit, refreshImages);
      item.edited = true;
    } else if (rel.rel_type === RelationType.Annotation && typeof rel.key === "string") {
      const reactions: Reaction[] = (item.reactions ??= []);
      let reaction = reactions.find((v) => v.key === rel.key);
      if (!reaction) {
        reaction = { key: rel.key, mine: false, count: 0, senders: [] };
        if (rel.key.startsWith("mxc://")) reaction.url = cachedImage(rel.key, refreshImages);
        reactions.push(reaction);
      }
      if (!reaction.senders.includes(e.getSender()!)) {
        reaction.senders.push(e.getSender()!);
        reaction.count++;
      }
      if (e.getSender() === me) reaction.mine = true;
    }
  }
  return list;
}
let current: { id: string; receive: (patch: TimelinePatch) => void; previous: Item[] } | undefined;
export const isOpen = (id?: string) => !!current && id === current.id;
function publish(next: Item[]) {
  if (!current) return;
  const { previous, receive } = current;
  let start = 0,
    end = 0;
  const same = (a: Item, b: Item) => a.id === b.id && JSON.stringify(a) === JSON.stringify(b);
  const n = Math.min(previous.length, next.length);
  while (start < n && same(previous[start], next[start])) start++;
  while (end < n - start && same(previous[previous.length - end - 1], next[next.length - end - 1])) end++;
  current.previous = next;
  if (!previous.length || start + end !== Math.max(previous.length, next.length))
    receive({ start, remove: previous.length - start - end, items: next.slice(start, next.length - end) });
}
let imageFrame = 0;
function refreshImages() {
  if (imageFrame) return;
  imageFrame = requestAnimationFrame(() => {
    imageFrame = 0;
    refresh();
  });
}
export function refresh(id?: string) {
  if (!current || (id && current.id !== id)) return;
  const target = current,
    r = room(target.id),
    items = rows(r);
  const oldItems = new Map(target.previous.map((v) => [v.id, v]));
  for (const [index, item] of items.entries()) {
    const event = r.findEventById(item.target!)!;
    if (!event) continue;
    const b = event.getContent();
    const old = oldItems.get(item.id);
    // Event senders are historical snapshots. Respect explicit avatar removal too.
    const member = r.getMember(item.sender) ?? event.sender;
    item.senderAvatar = cachedImage(member?.getMxcAvatarUrl(), refreshImages);
    if (item.kind === "deleted") continue;
    item.mediaUrl = old?.mediaUrl;
    const attachment = ["image", "video", "audio", "sticker", "file"].includes(item.kind);
    if (!attachment || item.mediaUrl) continue;
    const media = download(b.file?.url ?? b.url, b.file, item.mime ?? undefined);
    void media?.then((mediaUrl) => {
      if (!mediaUrl || current !== target || target.previous !== items) return;
      const updated = { ...item, mediaUrl };
      items[index] = updated;
      target.receive({ start: index, remove: 1, items: [updated] });
    });
  }
  publish(items);
}
export const timeline: Pick<
  ClientApi,
  | "openRoom"
  | "closeRoom"
  | "loadOlder"
  | "sendText"
  | "sendGame"
  | "sendReply"
  | "editMessage"
  | "toggleReaction"
  | "markRead"
  | "sendTyping"
  | "deleteMessage"
  | "latestMessage"
> = {
  async openRoom(id, receive) {
    current = { id, receive, previous: [] };
    refresh();
  },
  async closeRoom() {
    current = undefined;
  },
  async loadOlder(id) {
    const r = room(id);
    const token = r.oldState.paginationToken;
    if (!token) return true;
    await client().scrollback(r, 40);
    refresh(id);
    return !r.oldState.paginationToken || token === r.oldState.paginationToken;
  },
  async latestMessage(id) {
    const r = room(id),
      m = rows(r).at(-1);
    return m ? { room: r.name, sender: m.senderName || m.sender, body: m.body, mine: m.own } : null;
  },
  async sendText(id, body) {
    await client().sendMessage(id, textContent(body));
  },
  async sendGame(id, body, game, replyTo) {
    const content = {
      msgtype: MsgType.Text as const,
      body,
      [GAME_FIELD]: game,
      ...(replyTo ? { "m.relates_to": { "m.in_reply_to": { event_id: replyTo } } } : {}),
    };
    await client().sendMessage(id, content);
  },
  async sendReply(id, target, body) {
    await client().sendMessage(id, {
      ...textContent(body),
      "m.relates_to": { "m.in_reply_to": { event_id: target } },
    });
  },
  async editMessage(id, target, body) {
    const event_id = await serverId(room(id), target);
    await client().sendMessage(id, {
      ...editContent(body),
      "m.relates_to": { rel_type: RelationType.Replace, event_id },
    });
  },
  async toggleReaction(id, target, key) {
    const c = client(),
      existing = messages(room(id)).find(
        (e) =>
          e.getSender() === c.getUserId() &&
          e.getRelation()?.event_id === target &&
          e.getRelation()?.key === key,
      );
    if (existing) await c.redactEvent(id, existing.getId()!);
    else
      await c.sendEvent(id, EventType.Reaction, {
        "m.relates_to": { rel_type: RelationType.Annotation, event_id: target, key },
      });
  },
  async markRead(id, pub) {
    const e = messages(room(id))
      .filter((e) => !e.status)
      .at(-1);
    if (e) await client().sendReadReceipt(e, pub ? ReceiptType.Read : ReceiptType.ReadPrivate);
  },
  async sendTyping(id, on) {
    await client().sendTyping(id, on, 30000);
  },
  async deleteMessage(id, target) {
    await client().redactEvent(id, await serverId(room(id), target));
  },
};
