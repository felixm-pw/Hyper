// The single composition point for the application runtime.
import type { PresenceApi } from "./contracts";
import { desktop } from "./desktop";

export const { api, events, emojiPacks, system } = desktop;
export const presence: PresenceApi | undefined = undefined as PresenceApi | undefined;
export const { openUrl } = system;
