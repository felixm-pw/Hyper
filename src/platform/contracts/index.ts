import type { ClientApi, ClientEvents, EmojiPackApi } from "./client";
export type { ClientApi, ClientEvents, DevicesApi, EmojiPackApi, OnlineState, PresenceApi, UnlistenFn } from "./client";

/** "install": an iPhone, where Hyper must first be added to the Home Screen. */
export type PushState = "on" | "off" | "blocked" | "install" | "unsupported";

/** Notifications while Hyper is closed (web version, on phones). */
export interface PushApi {
  state(): Promise<PushState>;
  enable(): Promise<void>;
  disable(): Promise<void>;
  /** A notification was tapped, also one that started Hyper. */
  onOpen(fn: (roomId: string) => void): () => void;
}

export interface SystemApi {
  openUrl(url: string): Promise<void>;
  version(): Promise<string>;
  setCloseToTray(on: boolean): Promise<void>;
  enableNotifications(onClick: (roomId: string) => void): Promise<boolean>;
  notify(title: string, body: string, roomId?: string): Promise<void>;
  push?: PushApi;
}

export interface Platform {
  api: ClientApi;
  events: ClientEvents;
  emojiPacks: EmojiPackApi;
  system: SystemApi;
}
