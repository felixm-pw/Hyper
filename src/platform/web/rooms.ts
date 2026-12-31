import { EventType, NotificationCountType, Preset, RoomType, type Room } from "matrix-js-sdk";
import type { ClientApi } from "../contracts";
import { client } from "./session";
import { unreadCount } from "./pushRules";
import { cachedImage, loadImage, download, upload } from "./media";
import { room } from "./timeline";

export const joined = () =>
  client()
    .getRooms()
    .filter((r) => r.getMyMembership() === "join");
const children = (r: Room) =>
  r.currentState
    .getStateEvents(EventType.SpaceChild)
    .filter((e) => e.getContent().via)
    .map((e) => e.getStateKey()!);
export const channelIds = () =>
  new Set(
    joined()
      .filter((r) => r.isSpaceRoom())
      .flatMap(children),
  );
const directs = (): Record<string, string[]> => client().getAccountData(EventType.Direct)?.getContent() ?? {};
const dm = (user: string) =>
  directs()[user]?.find((id) => client().getRoom(id)?.getMyMembership() === "join");
const state = (r: Room, type: EventType) => r.currentState.getStateEvents(type, "")?.getContent();
// A slow avatar must never hold up room lists or unread notifications.
let updateAvatars = () => {};
export function onAvatar(update: () => void) {
  updateAvatars = update;
}
function avatar(r: Room) {
  const uri = state(r, EventType.RoomAvatar)?.url ?? r.getAvatarFallbackMember()?.getMxcAvatarUrl();
  return cachedImage(uri, updateAvatars);
}
const counts = (r: Room) => ({
  unread: unreadCount(client(), r),
  mentions: r.getUnreadNotificationCount(NotificationCountType.Highlight),
});
/** When its newest message was sent. Reactions, edits and people's changes don't count. */
function activity(r: Room) {
  const events = r.getLiveTimeline().getEvents();
  const message = events.slice().reverse().find(
    (e) =>
      ["m.room.message", "m.room.encrypted", "m.sticker"].includes(e.getType()) &&
      !e.isRedacted() &&
      !e.isRelation("m.replace"),
  );
  // None loaded: it's older than everything that is.
  return (message ?? events[0])?.getTs() ?? 0;
}
async function profile(userId: string) {
  const p = await client().getProfileInfo(userId);
  return {
    userId,
    displayName: p.displayname,
    avatar: await download(p.avatar_url),
    existingRoom: dm(userId),
  };
}
export const rooms = {
  async listRooms() {
    const all = joined();
    const channels = channelIds();
    const users = new Map(Object.entries(directs()).flatMap(([u, ids]) => ids.map((id) => [id, u] as const)));
    return Promise.all(
      all
        .filter((r) => !r.isSpaceRoom() && !channels.has(r.roomId))
        .sort((a, b) => activity(b) - activity(a))
        .map(async (r) => {
          const userId = users.get(r.roomId);
          return {
            id: r.roomId,
            name: r.name,
            userId,
            group: !userId,
            members: r.getJoinedMemberCount(),
            ...counts(r),
            activity: activity(r),
            avatar: avatar(r),
          };
        }),
    );
  },
  async listInvites() {
    return Promise.all(
      client()
        .getRooms()
        .filter((r) => r.getMyMembership() === "invite")
        .map(async (r) => {
          const e = r.getMember(client().getSafeUserId())?.events.member;
          return {
            roomId: r.roomId,
            name: r.name,
            kind: r.isSpaceRoom()
              ? ("server" as const)
              : e?.getContent().is_direct
                ? ("dm" as const)
                : ("group" as const),
            inviterId: e?.getSender() ?? "",
            members: r.getJoinedMemberCount(),
            at: e?.getTs(),
            avatar: avatar(r),
          };
        }),
    );
  },
  async listSpaces() {
    return Promise.all(
      joined()
        .filter((r) => r.isSpaceRoom())
        .map(async (r) => {
          const channels = children(r);
          const unread = channels.reduce(
            (n, id) => {
              const channel = client().getRoom(id);
              return n + (channel ? unreadCount(client(), channel) : 0);
            },
            0,
          );
          return { id: r.roomId, name: r.name, avatar: avatar(r), unread, channels };
        }),
    );
  },
  async spaceChannels(id) {
    const { rooms } = await client().getRoomHierarchy(id, 100, 1);
    return [
      {
        id: null,
        name: "",
        channels: rooms
          .filter((r) => r.room_id !== id && r.room_type !== RoomType.Space)
          .map((r) => {
            const local = client().getRoom(r.room_id);
            const type = r.room_type ?? local?.getType();
            const voice = type === "org.matrix.msc3417.call" || type === "io.element.video";
            return {
              id: r.room_id,
              name: r.name || local?.name || r.room_id,
              kind: voice ? ("voice" as const) : ("text" as const),
              topic: r.topic,
              joined: local?.getMyMembership() === "join",
              unread: local ? unreadCount(client(), local) : 0,
              members: r.num_joined_members,
              via:
                room(id).currentState.getStateEvents(EventType.SpaceChild, r.room_id)?.getContent().via ?? [],
            };
          }),
      },
    ];
  },
  async joinChannel(id, via) {
    await client().joinRoom(id, { viaServers: via });
  },
  async joinSpace(input) {
    const address = input.startsWith("https://matrix.to/#/")
      ? decodeURIComponent(input.split("#/")[1].split("?")[0])
      : input;
    const r = await client().joinRoom(address);
    return { id: r.roomId, isSpace: r.isSpaceRoom() };
  },
  async createSpace(name, pub, icon) {
    const c = client();
    const preset = pub ? Preset.PublicChat : Preset.PrivateChat;
    const { room_id } = await c.createRoom({ name, preset, creation_content: { type: RoomType.Space } });
    if (icon) await rooms.setRoomAvatar(room_id, icon);
    const via = [c.getDomain()!];
    const general = await c.createRoom({
      name: "general",
      preset,
      initial_state: [{ type: EventType.SpaceParent, state_key: room_id, content: { via, canonical: true } }],
    });
    await c.sendStateEvent(room_id, EventType.SpaceChild, { via }, general.room_id);
    return room_id;
  },
  async leaveServer(id) {
    for (const child of children(room(id)))
      if (client().getRoom(child)?.getMyMembership() === "join") await client().leave(child);
    await client().leave(id);
  },
  async acceptInvite(id) {
    await client().joinRoom(id);
  },
  async declineInvite(id) {
    await client().leave(id);
  },
  async leaveRoom(id) {
    await client().leave(id);
  },
  async inviteToRoom(id, u) {
    await client().invite(id, u);
  },
  async createTestGroup(name) {
    return (await client().createRoom({ name, preset: Preset.PrivateChat })).room_id;
  },
  async createDm(user) {
    const existing = dm(user);
    if (existing) return existing;
    const c = client();
    const { room_id } = await c.createRoom({
      preset: Preset.TrustedPrivateChat,
      is_direct: true,
      invite: [user],
      initial_state: [
        { type: EventType.RoomEncryption, state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } },
      ],
    });
    await c.setAccountData(EventType.Direct, { ...directs(), [user]: [...(directs()[user] ?? []), room_id] });
    return room_id;
  },
  async roomDetails(id) {
    const r = room(id),
      me = client().getSafeUserId();
    const can = (type: string) => r.currentState.maySendStateEvent(type, me);
    return {
      id,
      displayName: r.name,
      name: state(r, EventType.RoomName)?.name,
      topic: state(r, EventType.RoomTopic)?.topic,
      avatar: avatar(r),
      direct: Object.values(directs()).some((ids) => ids.includes(id)),
      encrypted: r.hasEncryptionStateEvent(),
      members: r
        .getMembers()
        .filter((m) => ["invite", "join"].includes(m.membership ?? ""))
        .map((m) => ({
          userId: m.userId,
          name: m.name,
          loadAvatar: async () => loadImage(m.getMxcAvatarUrl()),
          role:
            m.powerLevel >= 100 ? ("admin" as const) : m.powerLevel >= 50 ? ("mod" as const) : ("" as const),
          invited: m.membership === "invite",
        })),
      canRename: can(EventType.RoomName),
      canSetTopic: can(EventType.RoomTopic),
      canSetAvatar: can(EventType.RoomAvatar),
      canInvite: r.canInvite(me),
    };
  },
  async roomPeople(id, users) {
    const r = room(id);
    return Promise.all(
      users.map(async (userId) => {
        const m = r.getMember(userId);
        return { userId, name: m?.name, avatar: await loadImage(m?.getMxcAvatarUrl()) };
      }),
    );
  },
  lookupUser: profile,
  async myProfile() {
    const c = client();
    return {
      ...(await profile(c.getSafeUserId())),
      deviceId: c.getDeviceId(),
      deviceKey: (await c.getCrypto()!.getOwnDeviceKeys()).ed25519,
    };
  },
  async setDisplayName(name) {
    await client().setDisplayName(name);
  },
  async setAvatar(blob) {
    const url = await upload(blob);
    await client().setAvatarUrl(url);
    return download(url);
  },
  async setRoomAvatar(id, blob): Promise<string | null> {
    const url = await upload(blob);
    await client().sendStateEvent(id, EventType.RoomAvatar, { url }, "");
    return download(url);
  },
  async setRoomName(id, name) {
    await client().setRoomName(id, name);
  },
  async setRoomTopic(id, topic) {
    await client().setRoomTopic(id, topic);
  },
  async maxUploadSize() {
    return (await client().getMediaConfig(true))["m.upload.size"] ?? 0;
  },
} satisfies Partial<ClientApi>;
