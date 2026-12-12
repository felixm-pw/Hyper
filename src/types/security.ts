/** StorageOnly means the account has a security key without a room key backup. */
export type RecoveryState = "Unknown" | "Enabled" | "Disabled" | "Incomplete" | "StorageOnly";
export type VerificationStage = "requested" | "sent" | "waiting" | "emojis" | "confirmed" | "done" | "cancelled";
export type VerificationEvent = {
  stage: VerificationStage;
  device?: string | null;
  emojis: { symbol: string; description: string }[];
  reason?: string | null;
};
