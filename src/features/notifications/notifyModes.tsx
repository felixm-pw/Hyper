// Per-chat notification modes: right-click a chat, channel or server →
// Notifications → All messages / Mentions only / Mute (for a while, or until
// you turn it back on). They're Matrix push rules on your account
// (src-tauri/src/matrix/notify.rs), so they match your other clients.
//
// Defaults: chats ring for every message; servers start muted. A channel
// follows its server unless you set it yourself. (The server's mode is a
// rule on the space room, so it syncs too.)
//
// A timed mute ends here: the end time is kept on this device, and Hyper
// unmutes the chat when it passes (or the next time it starts after that).
//
// A muted chat makes no sound (a muted DM or group still glows for new
// messages, with a bell-off by its name); "mentions only" rings for mentions.

import { createSignal, For, onCleanup, Show } from "solid-js";
import { api, events } from "@/platform";
import { errorText } from "@/utils/errorText";
import type { NotifyMode } from "@/types";
import { closeContextMenu, type MenuItem } from "@/components/overlays/ContextMenu";
import Icon from "@/components/icons/Icon";
import { phone } from "@/app/phone";
import { saveSetting, synced } from "@/features/settings/settingsSync";

const [modes, setModes] = createSignal<Record<string, NotifyMode>>({});
let fake = false;

/** Playground: modes change here only. */
export function useFakeNotifyModes() {
  fake = true;
}

/** Follow the modes from Rust; returns a function that stops. */
export function followNotifyModes(): () => void {
  const off = events.notifyModes((m) => {
    setModes(m);
    // a mute ended elsewhere: forget its end time
    for (const id of Object.keys(until())) if (m[id] !== "mute") setUntil(id, null);
  });
  return () => void off.then((f) => f());
}

// ------------------------------------------------------------ servers

const [serverIds, setServerIds] = createSignal<Set<string>>(new Set());
const [serverOf, setServerOf] = createSignal<Record<string, string>>({});

/** Which rooms are servers and which channels belong to them. */
export function setServerChannels(servers: { id: string; channels?: string[] }[]) {
  setServerIds(new Set(servers.map((s) => s.id)));
  const of: Record<string, string> = {};
  for (const s of servers) for (const c of s.channels ?? []) of[c] = s.id;
  setServerOf(of);
}

const inServer = (id: string) => serverIds().has(id) || id in serverOf();

// ------------------------------------------------------------ timed mutes

const UNTIL = "hyper.muteUntil";
const readUntil = (raw = localStorage.getItem(UNTIL)): Record<string, number> => {
  try {
    return JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
};
const [until, setUntilAll] = createSignal<Record<string, number>>(readUntil());
// When a timed mute ends follows your account, like the mute itself (push rules).
synced(UNTIL, (raw) => setUntilAll(readUntil(raw)));
function setUntil(id: string, at: number | null) {
  const next = { ...until() };
  if (at == null) delete next[id];
  else next[id] = at;
  setUntilAll(next);
  saveSetting(UNTIL, JSON.stringify(next));
}
// Ended mutes: checked now and then (also catches ones that ended while closed).
function expire() {
  const now = Date.now();
  for (const [id, at] of Object.entries(until())) {
    if (at > now) continue;
    setUntil(id, null);
    if (modes()[id] === "mute") void unmute(id);
  }
}
setInterval(expire, 15_000);
setTimeout(expire, 3_000); // once the modes have arrived

// ------------------------------------------------------------ reading

/** A chat's mode, defaults included. */
export function notifyMode(id: string): NotifyMode {
  const own = modes()[id];
  if (own) return own;
  if (serverIds().has(id)) return "mute";
  const server = serverOf()[id];
  if (server) return modes()[server] ?? "mute";
  return "all";
}
export const isMuted = (id: string) => notifyMode(id) === "mute";

/** Whether a chat should look unread / make a sound, given its counts. */
export function alerts(id: string, unread: number, mentions = 0): boolean {
  return alertCount({ id, unread, mentions }) > 0;
}
/** What a chat adds to unread totals: nothing if muted, its mentions if "mentions only". */
export function alertCount(r: { id: string; unread?: number; mentions?: number }): number {
  const m = notifyMode(r.id);
  if (m === "mute") return 0;
  if (m === "mentions") return r.mentions ?? 0;
  return r.unread ?? 0;
}

const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

/** "Muted until 12/9, 3:44 PM", or why it's muted; null when it isn't. */
export function muteHint(id: string): string | null {
  if (!isMuted(id)) return null;
  const at = until()[id];
  if (at) return `Muted until ${when(at)}`;
  if (!modes()[id] && inServer(id)) return serverIds().has(id) ? "Servers start muted" : "Muted with its server";
  return "Muted until you turn it back on";
}

// ------------------------------------------------------------ changing

async function set(id: string, mode: NotifyMode | "default", onError?: (m: string) => void) {
  const before = modes();
  const next = { ...before };
  if (mode === "default") delete next[id];
  else next[id] = mode;
  setModes(next); // at once; the rules catch up
  if (fake) return;
  try {
    await api.setNotifyMode(id, mode);
  } catch (e) {
    setModes(before);
    onError?.(`Couldn't change notifications: ${errorText(e)}`);
  }
}

/** Mute, for `ms` or (no ms) until turned back on. */
export function mute(id: string, ms?: number, onError?: (m: string) => void) {
  setUntil(id, ms ? Date.now() + ms : null);
  return set(id, "mute", onError);
}

/** Back to ringing: a chat drops its rule; a server or channel (muted by default) says so outright. */
export function unmute(id: string, onError?: (m: string) => void) {
  setUntil(id, null);
  return set(id, inServer(id) ? "all" : "default", onError);
}

function choose(id: string, mode: NotifyMode, onError?: (m: string) => void) {
  if (mode === "mute") return mute(id, undefined, onError);
  setUntil(id, null);
  // a chat's default is "all": no rule needed
  return set(id, mode === "all" && !inServer(id) ? "default" : mode, onError);
}

// ------------------------------------------------------------ menus

const OPTIONS: { mode: NotifyMode; label: string; hint: string }[] = [
  { mode: "all", label: "All messages", hint: "Every new message" },
  { mode: "mentions", label: "Mentions only", hint: "When someone mentions you" },
  { mode: "mute", label: "Mute", hint: "No sounds or notifications" },
];

const MIN = 60_000;
const DURATIONS: { label: string; ms?: number }[] = [
  { label: "For 15 Minutes", ms: 15 * MIN },
  { label: "For 1 Hour", ms: 60 * MIN },
  { label: "For 3 Hours", ms: 3 * 60 * MIN },
  { label: "For 8 Hours", ms: 8 * 60 * MIN },
  { label: "For 24 Hours", ms: 24 * 60 * MIN },
  { label: "Until I turn it back on" },
];

function NotifyMenu(props: { id: string; onError?: (m: string) => void }) {
  const [durations, setDurations] = createSignal(false);
  let hideTimer: number | undefined;
  onCleanup(() => clearTimeout(hideTimer));
  const show = (on: boolean) => {
    clearTimeout(hideTimer);
    if (on) setDurations(true);
    else hideTimer = window.setTimeout(() => setDurations(false), 150);
  };
  const done = (f: () => unknown) => {
    closeContextMenu();
    void f();
  };
  // the durations panel: right of the Mute row, or left without room
  const place = (panel: HTMLDivElement) => {
    const row = panel.parentElement!.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const right = row.right + 14 + width <= window.innerWidth - 8;
    panel.style.left = right ? `calc(100% + 14px)` : `${-width - 14}px`;
    const top = Math.min(-8, window.innerHeight - 8 - height - row.top);
    panel.style.top = `${top}px`;
    panel.style.transformOrigin = right ? "left top" : "right top";
  };
  return (
    <div class="notify-menu" role="menu">
      <For each={OPTIONS}>
        {(o) => {
          const on = () => notifyMode(props.id) === o.mode;
          const hint = () => (o.mode === "mute" && on() ? muteHint(props.id) ?? o.hint : o.hint);
          const isMute = o.mode === "mute";
          return (
            <div
              class="notify-row"
              onPointerEnter={(e) => e.pointerType !== "touch" && show(isMute)}
              onPointerLeave={(e) => e.pointerType !== "touch" && isMute && show(false)}
            >
              <button
                class="context-item notify-option"
                classList={{ on: on(), open: isMute && durations() }}
                role="menuitemradio"
                aria-checked={on()}
                aria-haspopup={isMute ? "menu" : undefined}
                // no hovering on a phone: Mute asks for how long first
                onClick={() => (isMute && phone() ? show(true) : done(() => choose(props.id, o.mode, props.onError)))}
              >
                <span class="notify-option-text">
                  <span>{o.label}</span>
                  <span class="notify-option-hint">{hint()}</span>
                </span>
                <span class="notify-check">{on() ? <Icon name="check" /> : null}</span>
                <Show when={isMute}>
                  <span class="context-chevron" aria-hidden="true">›</span>
                </Show>
              </button>
              <Show when={isMute && durations()}>
                <div class="context-flyout notify-durations" role="menu" ref={(el) => queueMicrotask(() => place(el))}>
                  <For each={DURATIONS}>
                    {(d) => (
                      <button class="context-item" role="menuitem" onClick={() => done(() => mute(props.id, d.ms, props.onError))}>
                        <span>{d.label}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          );
        }}
      </For>
    </div>
  );
}

/** The right-click item: Notifications ›, with the modes beside it. */
export function notifyMenuItem(id: string, onError?: (m: string) => void): MenuItem {
  return {
    label: "Notifications",
    icon: isMuted(id) ? "bellOff" : "bell",
    run: () => {},
    submenu: () => <NotifyMenu id={id} onError={onError} />,
  };
}

/** Below a line at the foot of the menu: "Unmute Theo / Muted until …", if muted. */
export function unmuteMenuItems(id: string, name: string, onError?: (m: string) => void): MenuItem[] {
  const hint = muteHint(id);
  if (!hint) return [];
  return [{ label: `Unmute ${name}`, hint, divider: true, run: () => void unmute(id, onError) }];
}
