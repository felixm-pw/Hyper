/** StorageOnly means the account has a security key without a room key backup. */
export type RecoveryState = "Unknown" | "Enabled" | "Disabled" | "Incomplete" | "StorageOnly";
/** Somewhere your account is signed in. */
export type SignedInDevice = {
  id: string;
  name?: string | null;
  /** When it last talked to the server (ms), if the server says. */
  lastSeen?: number | null;
  /** The address it last used, if the server says. */
  ip?: string | null;
  /** The one you're on. */
  current: boolean;
  /** Not known for the others until this device is verified itself. */
  verified?: boolean | null;
};
export type VerificationStage = "requested" | "sent" | "waiting" | "emojis" | "confirmed" | "done" | "cancelled";
export type VerificationEvent = {
  stage: VerificationStage;
  device?: string | null;
  emojis: { symbol: string; description: string }[];
  reason?: string | null;
};
