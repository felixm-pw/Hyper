export type ItemKind =
  | "text" | "emote" | "notice" | "image" | "sticker" | "audio" | "video" | "file" | "utd" | "deleted" | "other";
export type Item = {
  id: string;
  /** For deleteMessage: "e:<event id>" or "t:<transaction id>". */
  target?: string;
  /** Yours and not already deleted. */
  deletable?: boolean;
  /** Yours and a text/emote message: editMessage can change it. */
  editable?: boolean;
  /** Changed since it was sent. */
  edited?: boolean;
  sender: string;
  senderName?: string | null;
  /** The sender's avatar (thumbnail URL), when they have one. */
  senderAvatar?: string | null;
  own: boolean;
  ts: number;
  kind: ItemKind;
  body: string;
  html?: string | null;
  mediaUrl?: string | null;
  mime?: string | null;
  /** A file's size in bytes, when the sender gave it. */
  size?: number | null;
  /** Others who have read up to this message (user IDs). */
  readBy?: string[];
  /** Can be replied to (sent, and a message or sticker). */
  replyable?: boolean;
  /** Text sent with a picture/video/file, shown under it (`html` is its
   *  formatted version). `body` is then the file name. */
  caption?: string | null;
  /** A picture/video's size in pixels, when the sender gave it. */
  width?: number | null;
  height?: number | null;
  /** Reactions, oldest first. */
  reactions?: Reaction[];
  /** The message this one replies to. */
  replyTo?: ReplyTo | null;
  /** A /roll or /flip, as the sender wrote it: check it with readGame. */
  game?: unknown;
};
/** Everyone who reacted to a message with one emoji. */
export type Reaction = {
  /** An emoji, or an mxc:// URI (a custom emoji). */
  key: string;
  /** The custom emoji's picture. */
  url?: string | null;
  count: number;
  /** You reacted with it too. */
  mine: boolean;
  senders: string[];
};
/** What a reply replies to: unknown sender/body while it's being fetched. */
export type ReplyTo = {
  target: string;
  sender?: string | null;
  senderName?: string | null;
  body?: string | null;
  kind?: ItemKind | null;
};

export type TimelinePatch = { start: number; remove: number; items: Item[] };
