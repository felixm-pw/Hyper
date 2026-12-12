/** A participant's media encryption key (LiveKit identity "@user:server:DEVICE"). */
export type CallKey = { identity: string; index: number; key: string };
/** What's needed to connect to a call's LiveKit room (see src-tauri/src/matrix/rtc.rs). */
export type CallJoined = { url: string; jwt: string; identity: string; key: string; keys: CallKey[] };
/** Who else is in a room's call. `fresh`: someone just joined (an incoming call rings). */
export type CallMembers = {
  roomId: string;
  others: string[];
  fresh: boolean;
  /** Of everyone in the call, who has their mic off / is deafened (Hyper users only). */
  muted?: string[];
  deafened?: string[];
};
