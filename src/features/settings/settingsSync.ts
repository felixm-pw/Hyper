// Settings that follow your account: change one on this computer and every
// other device you're signed in to Hyper on picks it up (and the next one you
// sign in to starts with them). They're kept in localStorage as before; this
// mirrors them into one private piece of your Matrix account data
// ("app.hyperchat.settings", see settings_sync.rs).
//
// Each setting is merged on its own: the most recent change wins, so changing
// your sounds here and your reactions on your laptop keeps both. A setting
// never changed here (from before syncing existed) gives way to the account's.
//
// What syncs is what registers with `synced()` (prefs.ts, audio.ts, …). Things
// that belong to one computer don't: the microphone, speakers and mic volume,
// and which chat or server was open.

import { api, events } from "@/platform";

type Stored = { v: string | null; t: number };
type Content = { version: 1; values: Record<string, Stored> };

const appliers = new Map<string, (raw: string | null) => void>();

/** When each synced setting was last changed on this computer (ms; 0 = never). */
const TIMES = "hyper.sync.times";
function times(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(TIMES) ?? "{}");
  } catch {
    return {};
  }
}
function setTime(key: string, t: number) {
  localStorage.setItem(TIMES, JSON.stringify({ ...times(), [key]: t }));
}

/** A setting kept in localStorage under `key` that follows your account.
 *  `apply`: it changed on another device (localStorage already has the new value). */
export function synced(key: string, apply: (raw: string | null) => void) {
  appliers.set(key, apply);
}

/** Saves a setting: in localStorage now; on the account shortly, if it's a synced one. */
export function saveSetting(key: string, raw: string | null) {
  if (raw === null) localStorage.removeItem(key);
  else localStorage.setItem(key, raw);
  if (!appliers.has(key)) return;
  setTime(key, Date.now());
  scheduleUpload();
}

// The account's copy, as last seen.
let remote: Record<string, Stored> = {};
let running = false;
let timer: number | undefined;

const local = (key: string): Stored => ({ v: localStorage.getItem(key), t: times()[key] ?? 0 });

/** Takes what's newer on the account. Returns whether this computer has anything newer to send. */
function merge(values: Record<string, Stored>): boolean {
  remote = values;
  let ahead = false;
  for (const [key, apply] of appliers) {
    const there = values[key];
    const here = local(key);
    if (there && (there.t > here.t || (here.t === 0 && there.v !== here.v))) {
      if (there.v !== here.v) {
        if (there.v === null) localStorage.removeItem(key);
        else localStorage.setItem(key, there.v);
        apply(there.v);
      }
      setTime(key, there.t);
    } else if (there ? here.t > there.t : here.v !== null) {
      ahead = true;
    }
  }
  return ahead;
}

function scheduleUpload() {
  if (!running) return; // sent when syncing starts
  clearTimeout(timer);
  timer = window.setTimeout(() => void upload(), 1500);
}

async function upload() {
  const values = { ...remote };
  for (const key of appliers.keys()) {
    const here = local(key);
    const there = values[key];
    if (there ? here.t > there.t : here.v !== null) values[key] = here;
  }
  remote = values;
  const content: Content = { version: 1, values };
  await api.setSyncedSettings(content).catch((e) => console.warn("settings sync:", e));
}

/** Signed in: fetch the account's settings, take what's newer, send what's newer here,
 *  and follow changes from other devices. Returns the stop. */
export function startSettingsSync(): () => void {
  let stopped = false;
  const off = events.settingsSync((c) => {
    if (merge((c as Content | null)?.values ?? {})) scheduleUpload();
  });
  void api
    .getSyncedSettings()
    .then((c) => {
      if (stopped) return;
      running = true;
      if (merge((c as Content | null)?.values ?? {})) scheduleUpload();
    })
    .catch((e) => console.warn("settings sync:", e));
  return () => {
    stopped = true;
    running = false;
    clearTimeout(timer);
    void off.then((f) => f());
  };
}

/** Signing out: this computer's changes were this account's; the next account's settings win. */
export function forgetSyncTimes() {
  localStorage.removeItem(TIMES);
  remote = {};
}
