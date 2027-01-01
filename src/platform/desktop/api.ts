import { Channel as IpcChannel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  StickerMessage, CallJoined, CallKey, CallMembers, Category, Emoji, Invite,
  JoinedSpace, NotifyMode, Packs, Person, Profile,
  RecoveryState, Room, RoomDetails, Server, Session, SevenTvImported,
  SevenTvPreview, SignedInDevice, SyncState, TimelinePatch, UserPreview, VerificationEvent,
} from "@/types";
import type { ClientApi, EmojiPackApi } from "../contracts";
import { matrixHtml } from "@/utils/markdown";

/** Your custom emoji, for the formatted copy of what you send. */
let emojiCodes = new Map<string, string>();
/** Null: nothing's formatted, so the Rust side makes it (from the emoji alone). */
const html = (text: string, copies = 1) => matrixHtml(text, (code) => emojiCodes.get(code), copies) ?? null;

export const api = {
  restoreSession: () => invoke<Session | null>("restore_session"),
  loginPassword: (homeserver: string, username: string, password: string) =>
    invoke<Session>("login_password", { homeserver, username, password }),
  loginOAuth: (homeserver: string) => invoke<Session>("login_oauth", { homeserver }),
  logout: () => invoke<void>("logout"),

  recover: (recoveryKey: string) => invoke<void>("recover", { recoveryKey }),
  recoveryState: () => invoke<RecoveryState>("recovery_state"),
  myProfile: () => invoke<Profile>("my_profile"),
  /** Your display name ("" clears it). */
  setDisplayName: (name: string) => invoke<void>("set_display_name", { name }),
  /** Change your profile picture (already cropped); resolves to its new thumbnail URL. */
  setAvatar: async (image: Blob) =>
    invoke<string | null>("set_avatar", new Uint8Array(await image.arrayBuffer()), {
      headers: { "x-mime": image.type || "image/png" },
    }),

  listRooms: () => invoke<Room[]>("list_rooms"),
  listInvites: () => invoke<Invite[]>("list_invites"),
  acceptInvite: (roomId: string) => invoke<void>("accept_invite", { roomId }),
  declineInvite: (roomId: string) => invoke<void>("decline_invite", { roomId }),
  // A chat's settings (the cog in its header).
  roomDetails: (roomId: string) => invoke<RoomDetails>("room_details", { roomId }),
  setRoomName: (roomId: string, name: string) => invoke<void>("set_room_name", { roomId, name }),
  setRoomTopic: (roomId: string, topic: string) => invoke<void>("set_room_topic", { roomId, topic }),
  /** Resolves to the new picture's URL. */
  setRoomAvatar: async (roomId: string, image: Blob) =>
    invoke<string | null>("set_room_avatar", new Uint8Array(await image.arrayBuffer()), {
      headers: { "x-room": roomId, "x-mime": image.type || "image/png" },
    }),
  inviteToRoom: (roomId: string, userId: string) => invoke<void>("invite_to_room", { roomId, userId }),
  leaveRoom: (roomId: string) => invoke<void>("leave_room", { roomId }),
  /** The biggest file your homeserver takes, in bytes (0: it doesn't say). */
  maxUploadSize: () => invoke<number>("max_upload_size"),
  /** The newest message in a chat, for a system notification. */
  latestMessage: (roomId: string) =>
    invoke<{ sender: string; body: string; room: string; mine: boolean } | null>("latest_message", { roomId }),
  /** Asks where to save a chat's picture/video/file (Save As) and saves it there; the path, or null if cancelled. */
  saveMedia: (url: string, name: string) => invoke<string | null>("save_media", { url, name }),
  /** Puts a chat's picture on the clipboard. */
  copyMediaImage: (url: string) => invoke<void>("copy_media_image", { url }),
  /** Opens a chat's file in the computer's own app for it (a PDF in its viewer), not in Hyper. */
  openMedia: (url: string, name: string) => invoke<void>("open_media", { url, name }),
  /** Your notification sounds: file names in Hyper's Sounds folder (sounds.ts). */
  listSounds: () => invoke<string[]>("list_sounds"),
  readSound: (name: string) => invoke<ArrayBuffer>("read_sound", { name }),
  openSoundsFolder: () => invoke<void>("open_sounds_folder"),
  /** Hyper's settings on your account (settingsSync.ts); null if never saved. */
  getSyncedSettings: () => invoke<unknown>("get_synced_settings"),
  setSyncedSettings: (content: unknown) => invoke<void>("set_synced_settings", { content }),
  /** Leaves every channel of a server, then the server. */
  leaveServer: (serverId: string) => invoke<void>("leave_server", { serverId }),
  /** Shuts a server you own down: locks it, removes everyone, unlinks its channels, leaves. */
  deleteServer: (serverId: string) => invoke<void>("delete_server", { serverId }),
  /** Developer tools: a group with nobody else in it; resolves to its ID. */
  createTestGroup: (name: string) => invoke<string>("create_test_group", { name }),
  lookupUser: (userId: string) => invoke<UserPreview>("lookup_user", { userId }),
  /** Your DM with someone (a new one if needed); resolves to its room ID. */
  createDm: (userId: string) => invoke<string>("create_dm", { userId }),
  openRoom: async (roomId: string, receive: (patch: TimelinePatch) => void) => {
    const generation = await invoke<number>("reserve_room");
    return invoke<void>("open_room", { roomId, generation, updates: new IpcChannel<TimelinePatch>(receive) });
  },
  closeRoom: async () => {
    const generation = await invoke<number>("reserve_room");
    return invoke<void>("close_room", { generation });
  },
  loadDraft: (userId: string, roomId: string) => invoke<string>("load_draft", { userId, roomId }),
  saveDraft: (userId: string, roomId: string, text: string) => invoke<void>("save_draft", { userId, roomId, text }),
  loadOlder: (roomId: string) => invoke<boolean>("load_older", { roomId }),
  sendText: (roomId: string, text: string) => invoke<void>("send_text", { roomId, text, html: html(text) }),
  sendGame: (roomId: string, body: string, game: object, replyTo?: string) =>
    invoke<void>("send_game", { roomId, body, game, replyTo: replyTo ?? null }),
  /** "default" drops your own rule for the chat. */
  setNotifyMode: (roomId: string, mode: NotifyMode | "default") => invoke<void>("set_notify_mode", { roomId, mode }),
  /** Reply to a message (its Item.target). */
  sendReply: (roomId: string, target: string, text: string) => invoke<void>("send_reply", { roomId, target, text, html: html(text) }),
  /** Add your reaction, or take it away if it's there. A custom emoji: key is
   *  its mxc:// URI and shortcode its name. */
  toggleReaction: (roomId: string, target: string, key: string, shortcode?: string) =>
    invoke<void>("toggle_reaction", { roomId, target, key, shortcode: shortcode ?? null }),
  /** Show (or stop showing) "you are typing" to the others in the room. */
  sendTyping: (roomId: string, typing: boolean) => invoke<void>("send_typing", { roomId, typing }),
  /** Deletes (redacts) one of your messages for everyone. */
  deleteMessage: (roomId: string, target: string) => invoke<void>("delete_message", { roomId, target }),
  /** Replaces the text of one of your messages (`caption`: a picture's caption). */
  editMessage: (roomId: string, target: string, text: string, caption = false) =>
    invoke<void>("edit_message", { roomId, target, text, html: html(text, 2), caption }),
  /** You have seen the newest message: move your read receipt there. */
  markRead: (roomId: string, isPublic: boolean) => invoke<void>("mark_read", { roomId, public: isPublic }),
  /** Send a file. `caption`: text sent with it, in the same message (shown
   *  under it). `replyTo`: the Item.target it answers. `size`: a picture's
   *  pixels, so everyone can keep its space while it loads. */
  sendAttachment: async (
    roomId: string,
    file: Blob,
    name: string,
    mime: string,
    opts: NonNullable<Parameters<ClientApi["sendAttachment"]>[4]> = {},
  ) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const headers: Record<string, string> = { "x-room-id": roomId, "x-file-name": encodeURIComponent(name), "x-mime": mime };
    if (opts.voice) headers["x-voice"] = JSON.stringify(opts.voice);
    if (opts.caption) headers["x-caption"] = encodeURIComponent(opts.caption);
    if (opts.replyTo) headers["x-reply"] = opts.replyTo;
    if (opts.size) {
      headers["x-width"] = String(opts.size.width);
      headers["x-height"] = String(opts.size.height);
    }
    return invoke<void>("send_attachment", bytes, { headers });
  },

  /** Join (or start) a room's voice call; `ring` makes the others' clients ring. */
  callJoin: (roomId: string, ring: boolean, muted: boolean, deafened: boolean) =>
    invoke<CallJoined>("call_join", { roomId, ring, muted, deafened }),
  /** Show the others in your call that your mic is off / you're deafened. */
  callSetStatus: (muted: boolean, deafened: boolean) => invoke<void>("call_set_status", { muted, deafened }),
  callLeave: () => invoke<void>("call_leave"),
  sendListen: (roomId: string, content: Record<string, unknown>, to?: { userId: string; deviceId: string }[]) =>
    invoke<void>("send_listen", { roomId, content, to: to ?? null }),

  listSpaces: () => invoke<Server[]>("list_spaces"),
  /** `refresh`: ask the server again (otherwise the list loaded before). */
  spaceChannels: (spaceId: string, refresh = false) => invoke<Category[]>("space_channels", { spaceId, refresh }),
  joinChannel: (roomId: string, via: string[]) => invoke<void>("join_channel", { roomId, via }),
  roomPeople: (roomId: string, userIds: string[]) => invoke<Person[]>("room_people", { roomId, userIds }),
  /** Create a server (a space with #general and a General voice channel); resolves to its ID.
   *  `isPublic`: anyone with the link can join (otherwise invite only). */
  createSpace: async (name: string, isPublic: boolean, icon?: Blob) => {
    const headers: Record<string, string> = { "x-name": encodeURIComponent(name), "x-public": isPublic ? "1" : "0" };
    if (icon) headers["x-mime"] = icon.type || "image/png";
    const bytes = icon ? new Uint8Array(await icon.arrayBuffer()) : new Uint8Array();
    return invoke<string>("create_space", bytes, { headers });
  },
  /** Join a server from an invite link, #address or !id. */
  joinSpace: (link: string) => invoke<JoinedSpace>("join_space", { link }),

  // Mirror media::plain_url using the platform's custom protocol origin.
  resolveEmoji: async (mxc: string) => {
    const match = /^mxc:\/\/([a-zA-Z0-9_.:\[\]-]+)\/([\w-]+)$/.exec(mxc);
    if (!match || match[1] === "." || match[1] === "..") return null;
    return `${convertFileSrc("p", "media")}/${match[1]}/${match[2]}`;
  },
  sendSticker: (roomId: string, content: StickerMessage) => invoke<void>("send_sticker", { roomId, content }),
  listEmojis: async () => {
    const list = await invoke<Emoji[]>("list_emojis");
    emojiCodes = new Map(list.map((e) => [e.shortcode, e.mxc]));
    return list;
  },

  /** Set up key backup and a Security Key (returns the key, to show once).
   *  Fails with "APPROVE <url>" (approve on the account page, then call again)
   *  or "PASSWORD" (call again with the password). */
  recoveryEnable: (password?: string) => invoke<string>("recovery_enable", { password: password ?? null }),
  /** A new Security Key for the backup (the old one stops working). */
  recoveryResetKey: () => invoke<string>("recovery_reset_key"),
  listDevices: () => invoke<SignedInDevice[]>("list_devices"),
  renameDevice: (id: string, name: string) => invoke<void>("rename_device", { id, name }),
  deleteDevice: (id: string, password?: string) => invoke<void>("delete_device", { id, password: password ?? null }),
  /** Ask your other devices to verify this one. */
  verificationStart: () => invoke<void>("verification_start"),
  verificationAccept: () => invoke<void>("verification_accept"),
  verificationConfirm: () => invoke<void>("verification_confirm"),
  verificationMismatch: () => invoke<void>("verification_mismatch"),
  verificationCancel: () => invoke<void>("verification_cancel"),
};

export const emojiPacks: EmojiPackApi = {
  signalFile: (id, sticker, alternate = false) => invoke<ArrayBuffer>("signal_file", { id, sticker, alternate }),
  uploadSticker: async ({ file }) => invoke<string>("upload_sticker", new Uint8Array(await file.arrayBuffer()), {
    headers: { "x-mime": file.type },
  }),
  removeCustomPack: (id) => invoke<Packs>("remove_custom_pack", { id }),
  saveStickers: (stickers) => invoke<Packs>("save_stickers", { stickers }),
  packs: () => invoke<Packs>("emoji_packs"),
  add: async (file, shortcode, width, height) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const headers: Record<string, string> = {
      "x-shortcode": encodeURIComponent(shortcode),
      "x-mime": file.type || "image/png",
    };
    if (width && height) {
      headers["x-width"] = String(width);
      headers["x-height"] = String(height);
    }
    return invoke<Packs>("emoji_add", bytes, { headers });
  },
  rename: (from, to) => invoke<Packs>("emoji_rename", { from, to }),
  removeStickers: entries => invoke<Packs>("remove_stickers", { entries }),
  renameStickerPack: (entries, to) => invoke<Packs>("rename_sticker_pack", { entries, to }),
  remove: (shortcode) => invoke<Packs>("emoji_remove", { shortcode }),
  sevenTvPreview: (link) => invoke<SevenTvPreview>("seventv_preview", { link }),
  sevenTvImport: async (emotes, onProgress) => {
    const off = await listen<{ done: number; total: number }>("emoji-import", (e) => onProgress(e.payload.done, e.payload.total));
    try {
      return await invoke<SevenTvImported>("seventv_import", { emotes });
    } finally {
      off();
    }
  },
};

export const events = {
  /** Invites waiting for you changed (a new one, or one dealt with). */
  invites: (cb: (list: Invite[]) => void): Promise<UnlistenFn> => listen<Invite[]>("invites", (e) => cb(e.payload)),
  /** Chats you've set a notification mode for (the rest use the default). */
  notifyModes: (cb: (modes: Record<string, NotifyMode>) => void): Promise<UnlistenFn> =>
    listen<Record<string, NotifyMode>>("notify-modes", (e) => cb(e.payload)),
  /** Hyper's settings changed on your account (another device, or this one). */
  settingsSync: (cb: (content: unknown) => void): Promise<UnlistenFn> => listen<unknown>("settings-sync", (e) => cb(e.payload)),
  rooms: (cb: (rooms: Room[]) => void): Promise<UnlistenFn> =>
    listen<Room[]>("rooms", (e) => cb(e.payload)),
  sessionExpired: (cb: () => void): Promise<UnlistenFn> => listen("session-expired", () => cb()),
  verification: (cb: (e: VerificationEvent) => void): Promise<UnlistenFn> =>
    listen<VerificationEvent>("verification", (e) => cb(e.payload)),
  recoveryState: (cb: (state: RecoveryState) => void): Promise<UnlistenFn> =>
    listen<RecoveryState>("recovery-state", (e) => cb(e.payload)),
  /** Who else is typing in the open room (display names). */
  typing: (cb: (roomId: string, names: string[]) => void): Promise<UnlistenFn> =>
    listen<{ room: string; names: string[] }>("typing", (e) => cb(e.payload.room, e.payload.names)),
  syncState: (cb: (state: SyncState) => void): Promise<UnlistenFn> =>
    listen<SyncState>("sync-state", (e) => cb(e.payload)),
  /** You're out of the call's room (left, removed, banned: its server deleted). */
  callEnded: (cb: (e: { roomId: string; removed: boolean; reason?: string | null }) => void): Promise<UnlistenFn> =>
    listen<{ roomId: string; removed: boolean; reason?: string | null }>("call-ended", (e) => cb(e.payload)),
  callMembers: (cb: (m: CallMembers) => void): Promise<UnlistenFn> =>
    listen<CallMembers>("call-members", (e) => cb(e.payload)),
  callKey: (cb: (roomId: string, key: CallKey) => void): Promise<UnlistenFn> =>
    listen<CallKey & { roomId: string }>("call-key", (e) => cb(e.payload.roomId, e.payload)),
  listen: (cb: (m: { roomId: string; userId: string; deviceId: string; content: unknown }) => void): Promise<UnlistenFn> =>
    listen<{ roomId: string; userId: string; deviceId: string; content: unknown }>("listen", (e) => cb(e.payload)),
  /** Your servers changed (joined, left, renamed, unread totals). */
  spaces: (cb: (servers: Server[]) => void): Promise<UnlistenFn> =>
    listen<Server[]>("spaces", (e) => cb(e.payload)),
  /** Unread counts of the channels you're in, by room ID. */
  unreads: (cb: (counts: Record<string, number>) => void): Promise<UnlistenFn> =>
    listen<Record<string, number>>("unreads", (e) => cb(e.payload)),
  /** Unread mentions by channel (only channels that have some). */
  mentions: (cb: (counts: Record<string, number>) => void): Promise<UnlistenFn> =>
    listen<Record<string, number>>("mentions", (e) => cb(e.payload)),
};
