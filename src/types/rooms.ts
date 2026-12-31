export type Room = {
  id: string;
  name: string;
  avatar?: string | null;
  userId?: string | null;
  /** Messages not read yet. */
  unread?: number;
  /** Of those, ones mentioning you. */
  mentions?: number;
  /** When its newest message was sent (ms), as far as is known (activity.ts). */
  activity?: number;
  /** A server channel rather than a DM (and which kind). */
  channel?: "text" | "voice";
  /** A group chat rather than a one-to-one DM. */
  group?: boolean;
  /** People in it (joined or invited). */
  members?: number;
};
/** An invite to a chat or a server, waiting for you. */
export type Invite = {
  roomId: string;
  name: string;
  avatar?: string | null;
  kind: "dm" | "group" | "server";
  topic?: string | null;
  members: number;
  inviterId: string;
  inviterName?: string | null;
  inviterAvatar?: string | null;
  /** When (ms), if known. */
  at?: number | null;
};
/** Someone in a chat, as its settings list them. */
export type Member = {
  /** Browser media needs an authenticated fetch. Defer it until the member is visible. */
  loadAvatar?: () => Promise<string | null>;
  userId: string;
  name?: string | null;
  avatar?: string | null;
  /** "admin", "mod" or "". */
  role: "admin" | "mod" | "";
  invited: boolean;
};
/** A chat's settings: what it's called and who's in it, and what you may change. */
export type RoomDetails = {
  id: string;
  displayName: string;
  /** The name it was given, if any (otherwise it's named after its members). */
  name?: string | null;
  topic?: string | null;
  avatar?: string | null;
  direct: boolean;
  encrypted: boolean;
  members: Member[];
  canRename: boolean;
  canSetTopic: boolean;
  canSetAvatar: boolean;
  canInvite: boolean;
  /** A server you own: you can delete it (deleteServer). */
  canDelete?: boolean;
};
/** A server (a Matrix space) you're in. */
export type Server = {
  id: string;
  name: string;
  avatar?: string | null;
  unread: number;
  /** Channels you're in (their unreads count towards the server's, unless muted). */
  channels?: string[];
};
export type ChannelKind = "text" | "voice";
/** A room in a server. Rooms you haven't joined show too (joinChannel). */
export type Channel = {
  id: string;
  name: string;
  topic?: string | null;
  kind: ChannelKind;
  joined: boolean;
  unread: number;
  members: number;
  via: string[];
};
/** The server's own channels (id null, no name), then one per sub-space. */
export type Category = { id: string | null; name: string; channels: Channel[] };
/** What joining a server found (links can point at ordinary rooms too). */
export type JoinedSpace = { id: string; isSpace: boolean };
/** Someone in a room, with their name and avatar there. */
export type Person = { userId: string; name?: string | null; avatar?: string | null };
/** A chat's notifications: every message, mentions only, or none. */
export type NotifyMode = "all" | "mentions" | "mute";
