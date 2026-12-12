// Where the rail takes you. Clicking a server opens the text channel you were
// last in there (or its first text channel); clicking DMs opens the DM you
// were last in. Remembered across restarts.

import type { Category, Channel } from "@/types";

const CHANNELS_KEY = "hyper.lastChannel";
const DM_KEY = "hyper.lastDm";

function lastChannels(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CHANNELS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

/** You opened this text channel in this server. */
export function rememberChannel(serverId: string, channelId: string) {
  const all = lastChannels();
  if (all[serverId] === channelId) return;
  all[serverId] = channelId;
  localStorage.setItem(CHANNELS_KEY, JSON.stringify(all));
}

/** The channel to open in a server: the last text channel you were in, if
 *  it's still there; else the first text channel you're in; else the first. */
export function landingChannel(serverId: string, categories: Category[]): Channel | undefined {
  const text = categories.flatMap((c) => c.channels).filter((c) => c.kind === "text" && c.joined);
  const last = lastChannels()[serverId];
  return text.find((c) => c.id === last) ?? text[0];
}

/** Whether a chat is one of the server's channels. */
export const inServer = (categories: Category[], roomId: string | undefined) =>
  !!roomId && categories.some((c) => c.channels.some((ch) => ch.id === roomId));

export function rememberDm(roomId: string) {
  localStorage.setItem(DM_KEY, roomId);
}
export const lastDm = () => localStorage.getItem(DM_KEY);
