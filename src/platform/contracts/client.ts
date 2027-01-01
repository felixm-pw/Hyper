import type {
  StickerMessage, StickerRef, StickerUpload, SavedSticker, CallJoined, CallKey, CallMembers, Category, Emoji, Invite,
  JoinedSpace, NotifyMode, Packs, Person, Profile,
  RecoveryState, Room, RoomDetails, Server, Session, SevenTvEmote,
  SevenTvImported, SevenTvPreview, SignedInDevice, SyncState, TimelinePatch, UserPreview, VerificationEvent,
} from "@/types";

export type UnlistenFn = () => void;

/** The devices your account is signed in on. */
export interface DevicesApi {
  listDevices: () => Promise<SignedInDevice[]>;
  renameDevice: (id: string, name: string) => Promise<void>;
  /** Sign one out. Fails with "APPROVE <url>" (only the server's account page
   *  can do it) or "PASSWORD" (call again with the password). */
  deleteDevice: (id: string, password?: string) => Promise<void>;
}

export interface ClientApi extends DevicesApi {
  restoreSession: () => Promise<Session | null>;
  loginPassword: (homeserver: string, username: string, password: string) => Promise<Session>;
  loginOAuth: (homeserver: string) => Promise<Session>;
  logout: () => Promise<void>;
  recover: (recoveryKey: string) => Promise<void>;
  recoveryState: () => Promise<RecoveryState>;
  deviceVerified?: () => Promise<boolean | undefined>;
  myProfile: () => Promise<Profile>;
  /** Your display name ("" clears it). */
  setDisplayName: (name: string) => Promise<void>;
  /** Change your profile picture (already cropped); resolves to its new thumbnail URL. */
  setAvatar: (image: Blob) => Promise<string | null>;
  listRooms: () => Promise<Room[]>;
  listInvites: () => Promise<Invite[]>;
  acceptInvite: (roomId: string) => Promise<void>;
  declineInvite: (roomId: string) => Promise<void>;
  roomDetails: (roomId: string) => Promise<RoomDetails>;
  setRoomName: (roomId: string, name: string) => Promise<void>;
  setRoomTopic: (roomId: string, topic: string) => Promise<void>;
  /** Resolves to the new picture's URL. */
  setRoomAvatar: (roomId: string, image: Blob) => Promise<string | null>;
  inviteToRoom: (roomId: string, userId: string) => Promise<void>;
  leaveRoom: (roomId: string) => Promise<void>;
  /** The biggest file your homeserver takes, in bytes (0: it doesn't say). */
  maxUploadSize: () => Promise<number>;
  /** The newest message in a chat, for a system notification. */
  latestMessage: (roomId: string) => Promise<{
    sender: string;
    body: string;
    room: string;
    mine: boolean;
  } | null>;
  /** Asks where to save a chat's picture/video/file (Save As) and saves it there; the path, or null if cancelled. */
  saveMedia: (url: string, name: string) => Promise<string | null>;
  /** Puts a chat's picture on the clipboard. */
  copyMediaImage: (url: string) => Promise<void>;
  /** Opens a chat's file in the computer's own app for it (a PDF in its viewer), not in Hyper. */
  openMedia: (url: string, name: string) => Promise<void>;
  /** Your notification sounds: file names in Hyper's Sounds folder (sounds.ts). */
  listSounds: () => Promise<string[]>;
  readSound: (name: string) => Promise<ArrayBuffer>;
  openSoundsFolder: () => Promise<void>;
  /** Hyper's settings on your account (settingsSync.ts); null if never saved. */
  getSyncedSettings: () => Promise<unknown>;
  setSyncedSettings: (content: unknown) => Promise<void>;
  /** Leaves every channel of a server, then the server. */
  leaveServer: (serverId: string) => Promise<void>;
  /** Shuts a server you own down: locks it, removes everyone, unlinks its channels, leaves. */
  deleteServer: (serverId: string) => Promise<void>;
  /** Developer tools: a group with nobody else in it; resolves to its ID. */
  createTestGroup: (name: string) => Promise<string>;
  lookupUser: (userId: string) => Promise<UserPreview>;
  /** Your DM with someone (a new one if needed); resolves to its room ID. */
  createDm: (userId: string) => Promise<string>;
  openRoom: (roomId: string, receive: (patch: TimelinePatch) => void) => Promise<void>;
  closeRoom: () => Promise<void>;
  loadDraft: (userId: string, roomId: string) => Promise<string>;
  saveDraft: (userId: string, roomId: string, text: string) => Promise<void>;
  loadOlder: (roomId: string) => Promise<boolean>;
  sendText: (roomId: string, text: string) => Promise<void>;
  /** A /roll or /flip: `body` for other apps, `game` for Hyper's card. */
  sendGame: (roomId: string, body: string, game: object, replyTo?: string) => Promise<void>;
  /** "default" drops your own rule for the chat. */
  setNotifyMode: (roomId: string, mode: NotifyMode | "default") => Promise<void>;
  /** Reply to a message (its Item.target). */
  sendReply: (roomId: string, target: string, text: string) => Promise<void>;
  /** Add your reaction, or take it away if it's there. A custom emoji: key is
   *  its mxc:// URI and shortcode its name. */
  toggleReaction: (roomId: string, target: string, key: string, shortcode?: string) => Promise<void>;
  /** Show (or stop showing) "you are typing" to the others in the room. */
  sendTyping: (roomId: string, typing: boolean) => Promise<void>;
  /** Deletes (redacts) one of your messages for everyone. */
  deleteMessage: (roomId: string, target: string) => Promise<void>;
  /** Replaces the text of one of your messages (`caption`: a picture's caption). */
  editMessage: (roomId: string, target: string, text: string, caption?: boolean) => Promise<void>;
  /** You have seen the newest message: move your read receipt there. */
  markRead: (roomId: string, isPublic: boolean) => Promise<void>;
  /** Send a file. `caption`: text sent with it, in the same message (shown
   *  under it). `replyTo`: the Item.target it answers. `size`: a picture's
   *  pixels, so everyone can keep its space while it loads. */
  sendAttachment: (roomId: string, file: Blob, name: string, mime: string, opts?: {
    caption?: string;
    replyTo?: string;
    /** Voice notes only. Duration in ms, normalised peaks in [0, 1]. */
    voice?: { duration: number; waveform: number[] };
    size?: {
      width: number;
      height: number;
    };
  }) => Promise<void>;
  /** Join (or start) a room's voice call; `ring` makes the others' clients ring. */
  callJoin: (roomId: string, ring: boolean, muted: boolean, deafened: boolean) => Promise<CallJoined>;
  /** Show the others in your call that your mic is off / you're deafened. */
  callSetStatus: (muted: boolean, deafened: boolean) => Promise<void>;
  callLeave: () => Promise<void>;
  /** A Listen Together message, encrypted, to these devices or to everyone in the chat. */
  sendListen: (roomId: string, content: Record<string, unknown>, to?: { userId: string; deviceId: string }[]) => Promise<void>;
  listSpaces: () => Promise<Server[]>;
  /** `refresh`: ask the server again (otherwise the list loaded before). */
  spaceChannels: (spaceId: string, refresh?: boolean) => Promise<Category[]>;
  joinChannel: (roomId: string, via: string[]) => Promise<void>;
  roomPeople: (roomId: string, userIds: string[]) => Promise<Person[]>;
  /** Create a server (a space with #general and a General voice channel); resolves to its ID.
   *  `isPublic`: anyone with the link can join (otherwise invite only). */
  createSpace: (name: string, isPublic: boolean, icon?: Blob) => Promise<string>;
  /** Join a server from an invite link, #address or !id. */
  joinSpace: (link: string) => Promise<JoinedSpace>;
  resolveEmoji: (mxc: string) => Promise<string | null>;
  sendSticker: (roomId: string, content: StickerMessage) => Promise<void>;
  listEmojis: () => Promise<Emoji[]>;
  /** Set up key backup and a Security Key (returns the key, to show once).
   *  Fails with "APPROVE <url>" (approve on the account page, then call again)
   *  or "PASSWORD" (call again with the password). */
  recoveryEnable: (password?: string) => Promise<string>;
  /** A new Security Key for the backup (the old one stops working). */
  recoveryResetKey: () => Promise<string>;
  /** Ask your other devices to verify this one. */
  verificationStart: () => Promise<void>;
  verificationAccept: () => Promise<void>;
  verificationConfirm: () => Promise<void>;
  verificationMismatch: () => Promise<void>;
  verificationCancel: () => Promise<void>;
}

export type OnlineState = "online" | "away" | "offline";
/** Who's online (an experiment, web only: features/chat/sidebar/chips.ts). */
export interface PresenceApi {
  /** Called when someone's status changes. Returns a function that stops it. */
  follow: (fn: (userId: string, state: OnlineState) => void) => () => void;
  /** Someone's status now; null when their server doesn't share it. */
  get: (userId: string) => Promise<OnlineState | null>;
}

export interface ClientEvents {
  /** Invites waiting for you changed (a new one, or one dealt with). */
  invites: (cb: (list: Invite[]) => void) => Promise<UnlistenFn>;
  /** Chats you've set a notification mode for (the rest use the default). */
  notifyModes: (cb: (modes: Record<string, NotifyMode>) => void) => Promise<UnlistenFn>;
  /** Hyper's settings changed on your account (another device, or this one). */
  settingsSync: (cb: (content: unknown) => void) => Promise<UnlistenFn>;
  rooms: (cb: (rooms: Room[]) => void) => Promise<UnlistenFn>;
  sessionExpired: (cb: () => void) => Promise<UnlistenFn>;
  verification: (cb: (e: VerificationEvent) => void) => Promise<UnlistenFn>;
  recoveryState: (cb: (state: RecoveryState) => void) => Promise<UnlistenFn>;
  /** Who else is typing in the open room (display names). */
  typing: (cb: (roomId: string, names: string[]) => void) => Promise<UnlistenFn>;
  syncState: (cb: (state: SyncState) => void) => Promise<UnlistenFn>;
  /** You're out of the call's room (left, removed, banned: its server deleted). */
  callEnded: (cb: (e: {
    roomId: string;
    removed: boolean;
    reason?: string | null;
  }) => void) => Promise<UnlistenFn>;
  callMembers: (cb: (m: CallMembers) => void) => Promise<UnlistenFn>;
  callKey: (cb: (roomId: string, key: CallKey) => void) => Promise<UnlistenFn>;
  /** A Listen Together message, from someone who's in that chat. */
  listen: (cb: (m: { roomId: string; userId: string; deviceId: string; content: unknown }) => void) => Promise<UnlistenFn>;
  /** Your servers changed (joined, left, renamed, unread totals). */
  spaces: (cb: (servers: Server[]) => void) => Promise<UnlistenFn>;
  /** Unread counts of the channels you're in, by room ID. */
  unreads: (cb: (counts: Record<string, number>) => void) => Promise<UnlistenFn>;
  /** Unread mentions by channel (only channels that have some). */
  mentions: (cb: (counts: Record<string, number>) => void) => Promise<UnlistenFn>;
}

/** Reading and editing packs. Every edit returns the packs as they now are. */
export type EmojiPackApi = {
  packs: () => Promise<Packs>;
  add: (file: Blob, shortcode: string, width?: number, height?: number) => Promise<Packs>;
  rename: (from: string, to: string) => Promise<Packs>;
  removeStickers: (entries: StickerRef[]) => Promise<Packs>;
  /** Move these stickers, a whole pack, under a new pack name. */
  renameStickerPack: (entries: StickerRef[], to: string) => Promise<Packs>;
  remove: (shortcode: string) => Promise<Packs>;
  /** Native transport for Signal endpoints that may reject a WebView origin. */
  signalFile?: (id?: string, sticker?: number, alternate?: boolean) => Promise<ArrayBuffer>;
  uploadSticker: (sticker: StickerUpload) => Promise<string>;
  /** Remove a whole pack added from Custom Packs. */
  removeCustomPack: (id: string) => Promise<Packs>;
  saveStickers: (stickers: SavedSticker[]) => Promise<Packs>;
  /** Look up a 7TV link (emote, emote set or user). */
  sevenTvPreview: (link: string) => Promise<SevenTvPreview>;
  /** Import into your pack, reporting progress after each upload. */
  sevenTvImport: (emotes: SevenTvEmote[], onProgress: (done: number, total: number) => void) => Promise<SevenTvImported>;
};
