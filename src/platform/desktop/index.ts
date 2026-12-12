import type { Platform } from "../contracts";
import { api, events, emojiPacks } from "./api";
import { system } from "./system";

export const desktop: Platform = { api, events, emojiPacks, system };
