export type Session = { userId: string; homeserver: string };
export type Profile = {
  userId: string;
  displayName?: string | null;
  avatar?: string | null;
  deviceId?: string | null;
  deviceKey?: string | null;
};
/** Someone you could start a chat with (see lookupUser). */
export type UserPreview = {
  userId: string;
  displayName?: string | null;
  avatar?: string | null;
  /** Your DM with them, if you have one. */
  existingRoom?: string | null;
};
export type SyncState = "running" | "offline" | "reconnecting";
