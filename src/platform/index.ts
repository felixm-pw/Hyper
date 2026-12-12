// The single composition point for the application runtime.
import { desktop } from "./desktop";

export const { api, events, emojiPacks, system } = desktop;
export const { openUrl } = system;
