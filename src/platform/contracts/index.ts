import type { ClientApi, ClientEvents, EmojiPackApi } from "./client";
export type { ClientApi, ClientEvents, EmojiPackApi, OnlineState, PresenceApi, UnlistenFn } from "./client";

export interface SystemApi {
  openUrl(url: string): Promise<void>;
  version(): Promise<string>;
  setCloseToTray(on: boolean): Promise<void>;
  enableNotifications(onClick: (roomId: string) => void): Promise<boolean>;
  notify(title: string, body: string, roomId?: string): Promise<void>;
}

export interface Platform {
  api: ClientApi;
  events: ClientEvents;
  emojiPacks: EmojiPackApi;
  system: SystemApi;
}
