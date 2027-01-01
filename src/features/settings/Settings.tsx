import PhoneBack from "@/app/PhoneBack";
import { VerifyDialog } from "@/features/security/RecoveryBanner";
// Your corner of the sidebar (avatar, name, settings button) and the
// settings UI: a category menu that slides down over the contact list, and
// the matching panel that slides out over the chat side.

import { openUrl, system } from "@/platform";
import { testNotification } from "@/features/notifications/systemNotify";
import { isMatrixOrg } from "@/features/chat/composer/attachments";
import { SecurityKeyDialog } from "@/features/security/SecurityKeySetup";
import { matrixOrgPlanPref, setMatrixOrgPlan, type MatrixOrgPlan } from "@/features/settings/prefs";
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js";
import type { DevicesApi, EmojiPackApi } from "@/platform/contracts";
import type { Profile, RecoveryState, Room } from "@/types";
import AudioSettings, { NotificationSettings } from "@/features/calls/AudioSettings";
import { deafenedNow, setDeafened, setMicMuted, silenced } from "@/features/calls/call";
import Devices from "@/features/settings/Devices";
import EmojiSettings from "@/features/emoji/EmojiSettings";
import { phone } from "@/app/phone";
import Icon, { type IconName } from "@/components/icons/Icon";
import { duration, EASE, play, reducedMotion } from "@/motion";
import {
  closeToTrayPref, DEFAULT_WELCOME_TEXT, devToolsPref, setCloseToTray, embedsPref, readReceiptsPref, reduceMotionPref, setDevTools, setEmbeds, setReadReceipts, setReduceMotion,
  setWelcomeText, welcomeTextPref, messageFont, messageSpacing, paperTransparency, backdropBlur,
} from "@/features/settings/prefs";
import { Avatar, Backdrop, createAvatar, fallbackColor } from "@/features/chat/sidebar/RoomFace";
import CropEditor, { cropImage, type Crop } from "@/features/media/CropEditor";
import "@/features/settings/settings.css";
import { accentAt, BRIGHTNESS_STEPS, brightness, DEFAULT_HUE, hue, mode, resetTheme, setBrightness, setHue, setMode } from "@/styles/theme";

/** Quick picks for the colour slider: Hyper's purple first. */
const SWATCHES: { hue: number; name: string }[] = [
  { hue: DEFAULT_HUE, name: "Hyper purple" },
  { hue: 255, name: "Blue" },
  { hue: 215, name: "Sky" },
  { hue: 180, name: "Teal" },
  { hue: 145, name: "Green" },
  { hue: 85, name: "Gold" },
  { hue: 45, name: "Orange" },
  { hue: 20, name: "Red" },
  { hue: 350, name: "Pink" },
  { hue: 320, name: "Magenta" },
];
// The colour slider's track: the accent all the way round.
const HUE_TRACK = `linear-gradient(to right, ${Array.from({ length: 13 }, (_, i) => accentAt(i * 30)).join(", ")})`;

export type Category = "account" | "security" | "emoji" | "appearance" | "audio" | "notifications" | "developer" | "about";

export const CATEGORIES: { key: Category; label: string; icon: IconName; hint: string }[] = [
  { key: "account", label: "Account", icon: "user", hint: "Profile, Matrix ID, sign out" },
  { key: "security", label: "Security", icon: "shield", hint: "Encryption, backup, devices" },
  { key: "emoji", label: "Emoji & Stickers", icon: "emotion", hint: "Packs, imports and uploads" },
  { key: "appearance", label: "Appearance", icon: "palette", hint: "Colour, messages, motion and more" },
  { key: "audio", label: "Voice & video", icon: "volume", hint: "Microphone, camera and call volume" },
  { key: "notifications", label: "Notifications", icon: "bell", hint: "Ringtone and message sounds" },
  { key: "developer", label: "Developer Tools", icon: "code", hint: "Testing tools" },
  { key: "about", label: "About", icon: "info", hint: "Version and credits" },
  // Developer Tools only exists in dev builds (tauri dev), not in the installer.
].filter((c) => c.key !== "developer" || import.meta.env.DEV) as { key: Category; label: string; icon: IconName; hint: string }[];

/** Your profile as a "room", so it can wear the same avatar and glow. */
const asRoom = (p: Profile): Room => ({
  id: p.userId,
  name: p.displayName || localpart(p.userId),
  avatar: p.avatar,
  userId: p.userId,
});

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] || userId;

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for webviews that refuse the async clipboard.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

// ------------------------------------------------------------ you (sidebar foot)

/**
 * You, at the foot of the sidebar: your picture, your username in short
 * ("alice" for @alice:example.org; click to copy the full ID), your
 * mic and sound, and the settings button. `status` shows under the name (sync trouble).
 */
export function MePanel(props: {
  profile: Profile;
  settingsOpen: boolean;
  onSettings: () => void;
  status?: JSX.Element;
}) {
  const room = () => asRoom(props.profile);
  const avatar = createAvatar(room);
  const short = () => props.profile.userId.replace(/^@/, "").split(":")[0];
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));

  async function copy() {
    if (!(await copyText(props.profile.userId))) return;
    setCopied(true);
    clearTimeout(timer);
    timer = setTimeout(() => setCopied(false), 1600);
  }

  return (
    <footer class="me-panel" style={{ "--c": fallbackColor(room()) }}>
      <Avatar room={room()} has={avatar.has()} onError={avatar.fail} />
      <button class="me-name" title={`Copy ${props.profile.userId}`} onClick={copy}>
        <Show when={copied()} fallback={<span class="me-short">{short()}</span>}>
          <span class="me-short me-copied">Copied</span>
        </Show>
        {props.status}
      </button>
      <div class="me-buttons">
        {/* work with or without a call: what you set here is how you join the next one */}
        <button
          class="icon me-toggle"
          classList={{ on: silenced() }}
          title={silenced() ? "Unmute" : "Mute"}
          aria-label={silenced() ? "Unmute" : "Mute"}
          aria-pressed={silenced()}
          onClick={() => setMicMuted(!silenced())}
        >
          <Icon name={silenced() ? "micOff" : "mic"} />
        </button>
        <button
          class="icon me-toggle deafen"
          classList={{ on: deafenedNow() }}
          title={deafenedNow() ? "Undeafen" : "Deafen"}
          aria-label={deafenedNow() ? "Undeafen" : "Deafen"}
          aria-pressed={deafenedNow()}
          onClick={() => setDeafened(!deafenedNow())}
        >
          <Icon name="headphone" />
        </button>
        <button
          class="icon me-settings"
          classList={{ open: props.settingsOpen }}
          title={props.settingsOpen ? "Close settings (Esc)" : "Settings"}
          aria-pressed={props.settingsOpen}
          onClick={props.onSettings}
        >
          <Icon name="settings" />
        </button>
      </div>
    </footer>
  );
}

// ------------------------------------------------------ menu over contacts

/**
 * Slides down over the contact list while `open`; when `open` turns false it
 * slides back up and then calls `onGone` so the parent can unmount it.
 */
export function SettingsMenu(props: {
  open: boolean;
  active: Category | null;
  onSelect: (c: Category) => void;
  onGone: () => void;
}) {
  let el!: HTMLDivElement;
  const slideDown = () =>
    play(el, [{ transform: "translateY(-100%)" }, { transform: "none" }], {
      duration: duration.panelIn,
      easing: EASE.outQuint,
    });
  onMount(slideDown);
  // A memo, so the effect runs only when open actually flips, not every time
  // the category behind `open` changes. on(..., { defer }) skips the first run.
  const isOpen = createMemo(() => props.open);
  let gone: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(gone));
  createEffect(
    on(
      isOpen,
      (open) => {
        clearTimeout(gone);
        el.getAnimations().forEach((a) => a.cancel());
        if (open) return slideDown(); // reopened while it was sliding away
        play(el, [{ transform: "none" }, { transform: "translateY(-100%)" }], {
          duration: duration.panelOut,
          easing: EASE.inCubic,
          fill: "forwards",
        });
        // Unmount on a timer, not on the animation's promise: the contacts must
        // come back even if the animation is cancelled, skipped or never runs.
        gone = setTimeout(props.onGone, reducedMotion() ? 0 : duration.panelOut);
      },
      { defer: true },
    ),
  );

  // The same bright frame as the contact list, gliding to the chosen category.
  let marker!: HTMLDivElement;
  let shown = false;
  createEffect(() => {
    const key = props.active;
    requestAnimationFrame(() => {
      if (!el?.isConnected || !marker) return; // menu already gone
      const target = key ? el.querySelector<HTMLElement>(`[data-cat="${key}"]`) : null;
      if (!target) {
        marker.style.opacity = "0";
        shown = false;
        return;
      }
      if (!shown) marker.style.transition = "none"; // first time: appear in place
      marker.style.transform = `translateY(${target.offsetTop}px)`;
      marker.style.height = `${target.offsetHeight}px`;
      marker.style.opacity = "1";
      if (!shown) {
        void marker.offsetWidth;
        marker.style.transition = "";
        shown = true;
      }
    });
  });

  return (
    <div class="settings-menu" ref={el} role="menu">
      <p class="settings-menu-title">Settings</p>
      <For each={CATEGORIES.filter((c) => !phone() || c.key !== "audio") /* no calls on a phone */}>
        {(c, i) => (
          <button
            class="settings-item"
            role="menuitem"
            data-cat={c.key}
            classList={{ active: props.active === c.key }}
            style={{ "animation-delay": `${120 + i() * 40}ms` }}
            onClick={() => props.onSelect(c.key)}
          >
            <span class="settings-item-icon"><Icon name={c.icon} /></span>
            <span class="settings-item-text">
              <span>{c.label}</span>
              <span class="settings-item-hint">{c.hint}</span>
            </span>
          </button>
        )}
      </For>
      <div class="room-indicator" ref={marker} aria-hidden="true" />
    </div>
  );
}

// ------------------------------------------------------- panel over chat

export function SettingsPanel(props: {
  category: Category;
  profile: Profile;
  homeserver: string;
  recovery: RecoveryState;
  deviceVerified?: boolean;
  /** The backup or its key changed (look again). */
  onRecoveryChanged?: () => void;
  emoji: EmojiPackApi;
  onEmojisChanged: () => void;
  onSignOut: () => void;
  /** Ask your other devices to verify this one. */
  onVerify: () => Promise<void>;
  devices: DevicesApi;
  /** Upload a new profile picture (already cropped). */
  changeAvatar: (image: Blob) => Promise<void>;
  /** Change your display name ("" clears it). */
  changeName: (name: string) => Promise<void>;
}) {
  const meta = () => CATEGORIES.find((c) => c.key === props.category)!;
  return (
    <div class="settings-view">
      <header class="settings-head">
        <PhoneBack />
        <span class="settings-head-icon"><Icon name={meta().icon} /></span>
        <h2>{meta().label}</h2>
      </header>
      <div class="settings-body">
        {(() => {
          switch (props.category) {
            case "account":
              return (
                <AccountSettings
                  profile={props.profile}
                  homeserver={props.homeserver}
                  onSignOut={props.onSignOut}
                  changeAvatar={props.changeAvatar}
                  changeName={props.changeName}
                />
              );
            case "security":
              return (
                <SecuritySettings
                  profile={props.profile}
                  recovery={props.recovery}
                  deviceVerified={props.deviceVerified}
                  onVerify={props.onVerify}
                  devices={props.devices}
                  onSignOut={props.onSignOut}
                  onRecoveryChanged={props.onRecoveryChanged}
                />
              );
            case "emoji":
              return <EmojiSettings source={props.emoji} onChanged={props.onEmojisChanged} />;
            case "appearance":
              return <AppearanceSettings />;
            case "audio":
              return <AudioSettings />;
            case "notifications":
              return <NotificationSettings />;
            case "developer":
              return <DeveloperSettings />;
            case "about":
              return <AboutSettings />;
          }
        })()}
      </div>
    </div>
  );
}

/** compact: a narrower box, for sections of short rows (About). */
function Section(props: { title: string; children: JSX.Element; compact?: boolean }) {
  return (
    <section class="settings-section" classList={{ compact: props.compact }}>
      <h3>{props.title}</h3>
      {props.children}
    </section>
  );
}

function Row(props: { label: string; children: JSX.Element; mono?: boolean }) {
  return (
    <div class="settings-row">
      <span class="settings-label">{props.label}</span>
      <span class="settings-value" classList={{ mono: props.mono }}>{props.children}</span>
    </div>
  );
}

function CopyButton(props: { text: string; label?: string }) {
  const [done, setDone] = createSignal(false);
  return (
    <button
      class="icon small"
      title={props.label ?? "Copy"}
      onClick={async () => {
        if (await copyText(props.text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        }
      }}
    >
      <Icon name={done() ? "check" : "copy"} />
    </button>
  );
}

/** Profile pictures are uploaded at this size (square). */
const AVATAR_PX = 512;

function AccountSettings(props: {
  profile: Profile;
  homeserver: string;
  onSignOut: () => void;
  changeAvatar: (image: Blob) => Promise<void>;
  changeName: (name: string) => Promise<void>;
}) {
  const room = () => asRoom(props.profile);

  // Changing your name: click it, type, Enter (or click away) saves, Esc cancels.
  const [renaming, setRenaming] = createSignal(false);
  const [renameSaving, setRenameSaving] = createSignal(false);
  const [nameError, setNameError] = createSignal<string | null>(null);
  let nameInput: HTMLInputElement | undefined;
  async function saveName() {
    if (!renaming() || renameSaving() || !nameInput) return;
    const next = nameInput.value.trim();
    if (next === (props.profile.displayName ?? "")) return setRenaming(false);
    setRenameSaving(true);
    setNameError(null);
    try {
      await props.changeName(next);
      setRenaming(false);
    } catch (e) {
      setNameError(`Couldn't change your name: ${e instanceof Error ? e.message : String(e)}`);
      queueMicrotask(() => nameInput?.focus());
    } finally {
      setRenameSaving(false);
    }
  }
  const avatar = createAvatar(room);
  const [confirm, setConfirm] = createSignal(false);

  // Changing your picture: choose a file, crop it square, upload.
  let fileInput!: HTMLInputElement;
  const [cropping, setCropping] = createSignal<string | null>(null); // object URL
  const [saving, setSaving] = createSignal(false);
  const [avatarError, setAvatarError] = createSignal<string | null>(null);
  const done = () => {
    const url = cropping();
    if (url) URL.revokeObjectURL(url);
    setCropping(null);
  };
  onCleanup(done);
  function choose(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setAvatarError("That isn't a picture.");
    setAvatarError(null);
    done();
    setCropping(URL.createObjectURL(file));
  }
  async function save(crop: Crop) {
    const src = cropping();
    if (!src) return;
    setSaving(true);
    setAvatarError(null);
    try {
      const image = await cropImage(src, crop, AVATAR_PX);
      done();
      await props.changeAvatar(image);
    } catch (e) {
      setAvatarError(`Couldn't change your picture: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div class="profile-card" style={{ "--c": fallbackColor(room()) }}>
        <Backdrop room={room()} has={avatar.has()} />
        <button
          class="profile-card-avatar"
          classList={{ saving: saving() }}
          title="Change your picture"
          aria-label="Change your picture"
          disabled={saving()}
          onClick={() => fileInput.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            choose(e.dataTransfer?.files[0]);
          }}
        >
          <Avatar room={room()} has={avatar.has()} onError={avatar.fail} />
          <span class="profile-card-avatar-edit" aria-hidden="true">
            <Show when={saving()} fallback={<Icon name="imageAdd" />}>
              <span class="spinner" />
            </Show>
          </span>
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            choose(e.currentTarget.files?.[0]);
            e.currentTarget.value = "";
          }}
        />
        <div class="profile-card-text">
          <Show
            when={renaming()}
            fallback={
              <button
                class="profile-card-name editable"
                title="Change your name"
                onClick={() => {
                  setNameError(null);
                  setRenaming(true);
                }}
              >
                <span class="profile-card-name-text">{room().name}</span>
                <Icon name="edit" />
              </button>
            }
          >
            <input
              ref={(el) => {
                nameInput = el;
                queueMicrotask(() => el.select());
              }}
              class="profile-card-name-input"
              aria-label="Display name"
              maxLength={100}
              value={props.profile.displayName ?? ""}
              placeholder={props.profile.userId}
              disabled={renameSaving()}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveName();
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setNameError(null);
                  setRenaming(false);
                }
              }}
              onBlur={() => void saveName()}
            />
          </Show>
          <span class="profile-card-id">{props.profile.userId}</span>
        </div>
      </div>

      <Section title="Profile">
        <Show when={avatarError()}>
          <p class="settings-note error">{avatarError()}</p>
        </Show>
        <Show when={nameError()}>
          <p class="settings-note error">{nameError()}</p>
        </Show>
        <Row label="Display name">{props.profile.displayName || <span class="muted">Not set</span>}</Row>
        <Row label="Matrix ID">
          {props.profile.userId}
          <CopyButton text={props.profile.userId} label="Copy Matrix ID" />
        </Row>
        <Row label="Homeserver">{props.homeserver.replace(/^https?:\/\//, "").replace(/\/$/, "")}</Row>
        <p class="settings-note muted">
          Change your name in Cinny for now; Hyper shows it here.
        </p>
      </Section>

      <Show when={isMatrixOrg(props.homeserver)}>
        <Section title="matrix.org plan">
          <label class="settings-field">
            <span class="settings-volume-head">
              <span>Your plan</span>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  openUrl("https://account.matrix.org/account/plan").catch(() => {});
                }}
              >
                Check my plan
              </button>
            </span>
            <select value={matrixOrgPlanPref()} onChange={(e) => setMatrixOrgPlan(e.currentTarget.value as MatrixOrgPlan)}>
              <option value="free">Free · files up to 10 MB</option>
              <option value="premium">Premium · files up to 100 MB</option>
            </select>
            <span class="settings-item-hint">
              matrix.org doesn't tell apps which plan you're on, so pick yours here. Hyper uses it to stop files that
              are too big before they upload. Check my plan opens your plan on account.matrix.org.
            </span>
          </label>
        </Section>
      </Show>

      <Show when={cropping()}>
        {(src) => (
          <CropEditor
            src={src()}
            crop={null}
            aspect={1}
            title="Crop your picture"
            hint="Drag the frame to choose the part you want. Drag a corner, scroll, or use the slider to zoom."
            previewWidth={160}
            previewRound={0.25}
            saveLabel="Use picture"
            onSave={(c) => void save(c)}
            onCancel={done}
          />
        )}
      </Show>

      <Section title="Session">
        <Show
          when={confirm()}
          fallback={
            <button class="danger" onClick={() => setConfirm(true)}>
              <Icon name="logout" /> Sign out
            </button>
          }
        >
          <div class="settings-confirm">
            <span>Sign out of this device? You'll need your Security Key to read old messages after signing back in.</span>
            <button onClick={() => setConfirm(false)}>Cancel</button>
            <button class="danger" onClick={props.onSignOut}>Sign out</button>
          </div>
        </Show>
      </Section>
    </>
  );
}

const RECOVERY_TEXT: Record<RecoveryState, { label: string; tone: "good" | "warn" | "muted"; detail: string }> = {
  Enabled: {
    label: "On",
    tone: "good",
    detail: "Your message keys are backed up and this device can read your history.",
  },
  StorageOnly: {
    label: "No message backup",
    tone: "warn",
    detail: "Your account already has a Security Key. The homeserver reports no message key backup. Check backup settings on your other device.",
  },
  Incomplete: {
    label: "Needs your Security Key",
    tone: "warn",
    detail: "Key backup exists, but this device hasn't unlocked it. Press Verify in the bar above the chat and enter your Security Key.",
  },
  Disabled: {
    label: "Off",
    tone: "warn",
    detail: "No key backup on this account, so a new device can't read older encrypted messages. Set up a Security Key to fix that.",
  },
  Unknown: { label: "Checking…", tone: "muted", detail: "Waiting for the first sync to finish." },
};

function SecuritySettings(props: {
  profile: Profile;
  recovery: RecoveryState;
  deviceVerified?: boolean;
  onVerify: () => Promise<void>;
  devices: DevicesApi;
  onSignOut: () => void;
  onRecoveryChanged?: () => void;
}) {
  const [keyDialog, setKeyDialog] = createSignal<"setup" | "change" | null>(null);
  const [verifyError, setVerifyError] = createSignal<string | null>(null);
  const [asking, setAsking] = createSignal(false);
  async function verify() {
    setVerifyError(null);
    setAsking(true);
    try {
      await props.onVerify();
    } catch (e) {
      setVerifyError(typeof e === "string" ? e : String(e));
    } finally {
      setAsking(false);
    }
  }
  const [unlock, setUnlock] = createSignal(false);
  const info = () => RECOVERY_TEXT[props.recovery] ?? RECOVERY_TEXT.Unknown;
  // ed25519 fingerprints are compared in groups of four.
  const fingerprint = () => props.profile.deviceKey?.match(/.{1,4}/g)?.join(" ");
  return (
    <>
      <Section title="Privacy">
        <label class="settings-toggle">
          <span>
            <span>Send read receipts</span>
            <span class="settings-item-hint">
              Let others see when you've read their messages. When off, only your own devices know.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={readReceiptsPref()}
            onChange={(e) => setReadReceipts(e.currentTarget.checked)}
          />
        </label>
      </Section>
      <Section title="Key backup">
        <Row label="Status">
          <span class={`pill ${info().tone}`}>{info().label}</span>
        </Row>
        <Show when={props.recovery === "Incomplete" && props.deviceVerified === true}
          fallback={<p class="settings-note muted">{info().detail}</p>}>
          <p class="settings-note muted">This device is verified. If the backup key hasn’t arrived, use your Security Key to unlock older messages.</p>
          <button class="primary" onClick={() => setUnlock(true)}>Unlock backup</button>
        </Show>
        <Show when={props.deviceVerified === true}>
          <VerifyDialog
            keyOnly
            open={unlock()}
            onClose={() => setUnlock(false)}
            onDone={() => {
              setUnlock(false);
              props.onRecoveryChanged?.();
            }}
          />
        </Show>
        <Show when={props.recovery === "Disabled" || (import.meta.env.MODE !== "web" && props.recovery === "Enabled")}>
          <div class="settings-verify">
            <button
              classList={{ primary: props.recovery === "Disabled" }}
              onClick={() => setKeyDialog(props.recovery === "Disabled" ? "setup" : "change")}
            >
              <Icon name="key" /> {props.recovery === "Disabled" ? "Set up Security Key" : "Make a new Security Key"}
            </button>
            <span class="settings-note muted">
              {props.recovery === "Disabled"
                ? "Backs up your message keys, locked with a key only you have."
                : "Lost your key? Make a new one; the old one stops working."}
            </span>
          </div>
        </Show>
        <SecurityKeyDialog
          open={!!keyDialog()}
          mode={keyDialog() ?? "setup"}
          onClose={() => setKeyDialog(null)}
          onDone={() => {
            setKeyDialog(null);
            props.onRecoveryChanged?.();
          }}
        />
      </Section>
      <Section title="This device">
        <Show when={props.deviceVerified !== undefined}>
          <Row label="Verification">
            <span class={props.deviceVerified ? "pill good" : "pill warn"}>
              {props.deviceVerified ? "Verified" : "Not verified"}
            </span>
          </Row>
        </Show>
        <Row label="Device ID" mono>
          {props.profile.deviceId ?? "—"}
          <Show when={props.profile.deviceId}>
            <CopyButton text={props.profile.deviceId!} label="Copy device ID" />
          </Show>
        </Row>
        <Row label="Fingerprint" mono>{fingerprint() ?? "—"}</Row>
        <div class="settings-verify">
          <button class="primary" onClick={verify} disabled={asking()}>
            <Icon name="shield" /> {asking() ? "Sending…" : "Verify with another device"}
          </button>
          <span class="settings-note muted">
            Sends a request to your other signed-in devices. Accept it there, then compare
            the emoji.
          </span>
        </div>
        <Show when={verifyError()}>
          <p class="error settings-note">{verifyError()}</p>
        </Show>
      </Section>
      <Section title="Devices">
        <Devices source={props.devices} verified={props.deviceVerified} onSignOut={props.onSignOut} />
      </Section>
    </>
  );
}

function MessageAppearance() {
  const controls = [
    { label: "Font size", pref: messageFont },
    { label: "Vertical spacing", pref: messageSpacing },
  ];
  const samples = [
    ["18:02", "Maya", "Coffee tomorrow?"],
    ["18:03", "You", "Sure! How about ten?"],
    ["18:04", "Maya", "See you then ☕"],
  ];
  return (
    <Section title="Messages">
      <div class="settings-field message-options">
        <For each={controls}>{({ label, pref }) => (
          <label>
            <span class="settings-volume-head">
              <span>{label}</span>
              <span class="settings-volume-value">{pref.value()} px</span>
            </span>
            <input type="range" class="theme-slider" aria-label={label}
              min={pref.min} max={pref.max} step="1" value={pref.value()}
              aria-valuetext={pref.value() + " pixels"}
              style={{ "--fill": ((pref.value() - pref.min) / (pref.max - pref.min)) * 100 + "%" }}
              onInput={(e) => pref.set(e.currentTarget.valueAsNumber)} />
          </label>
        )}</For>
        <div class="settings-volume-head">
          <span class="settings-item-hint">Live preview</span>
          <button type="button" class="link theme-reset" aria-label="Reset message appearance"
            disabled={controls.every(({ pref }) => pref.value() === pref.initial)}
            onClick={() => controls.forEach(({ pref }) => pref.set(pref.initial))}>Reset</button>
        </div>
        <div class="message-preview" role="group" aria-label="Message preview">
          <For each={samples}>{([time, name, body]) => (
            <div class="msg compact">
              <span class="c-time">{time}</span>
              <span class="sender" style={{ "--name": name === "You" ? "var(--accent-bright)" : "#67d5b4" }}>{name}</span>
              <div class="body"><span class="text">{body}</span></div>
            </div>
          )}</For>
        </div>
      </div>
    </Section>
  );
}

function PaperAppearance() {
  const controls = [
    { label: "Transparency", hint: "How much of the background picture shows through the panels.", unit: "%", pref: paperTransparency },
    { label: "Blur", hint: "How blurred the background picture is. It's the one on the welcome screen.", unit: " px", pref: backdropBlur },
  ];
  return (
    <Section title="Panels">
      <div class="settings-field message-options">
        <For each={controls}>{({ label, hint, unit, pref }) => (
          <label>
            <span class="settings-volume-head">
              <span>{label}</span>
              <span class="settings-volume-value">{pref.value()}{unit}</span>
            </span>
            <span class="settings-item-hint">{hint}</span>
            <input type="range" class="theme-slider" aria-label={label}
              min={pref.min} max={pref.max} step="1" value={pref.value()}
              aria-valuetext={pref.value() + (unit === "%" ? " percent" : " pixels")}
              style={{ "--fill": ((pref.value() - pref.min) / (pref.max - pref.min)) * 100 + "%" }}
              onInput={(e) => pref.set(e.currentTarget.valueAsNumber)} />
          </label>
        )}</For>
        <div class="settings-volume-head">
          <span />
          <button type="button" class="link theme-reset" aria-label="Reset panels"
            disabled={controls.every(({ pref }) => pref.value() === pref.initial)}
            onClick={() => controls.forEach(({ pref }) => pref.set(pref.initial))}>Reset</button>
        </div>
      </div>
    </Section>
  );
}

function AppearanceSettings() {
  const changed = () => hue() !== DEFAULT_HUE || brightness() !== 0;
  return (
    <>
      <Section title="Theme">
        <div class="settings-choice" role="radiogroup" aria-label="Theme">
          <For each={["light", "dark"] as const}>
            {(m) => (
              <label class="settings-choice-option" classList={{ on: mode() === m }}>
                <input type="radio" name="theme" checked={mode() === m} onChange={() => setMode(m)} />
                <span class={`theme-preview ${m}`} aria-hidden="true"><i /><i /><i /></span>
                <span>{m === "light" ? "Light" : "Dark"}</span>
              </label>
            )}
          </For>
        </div>
      </Section>
      <Section title="Colour">
        <div class="settings-field theme-field">
          <span class="settings-volume-head">
            <span>Colour</span>
            <button type="button" class="link theme-reset" disabled={!changed()} onClick={resetTheme}>
              Reset
            </button>
          </span>
          <span class="settings-item-hint">The accent, and the tint of everything else.</span>
          <div class="theme-swatches" role="radiogroup" aria-label="Quick colours">
            <For each={SWATCHES}>
              {(s) => (
                <button
                  type="button"
                  role="radio"
                  class="theme-swatch"
                  classList={{ on: hue() === s.hue }}
                  aria-checked={hue() === s.hue}
                  title={s.name}
                  aria-label={s.name}
                  style={{ "--swatch": accentAt(s.hue) }}
                  onClick={() => setHue(s.hue)}
                />
              )}
            </For>
          </div>
          <input
            type="range"
            class="theme-slider"
            aria-label="Colour"
            min={0}
            max={359}
            step={1}
            value={hue()}
            style={{ background: HUE_TRACK }}
            onInput={(e) => setHue(Number(e.currentTarget.value))}
          />
        </div>
        <div class="settings-field theme-field">
          <span class="settings-volume-head">
            <span>Brightness</span>
            <span class="settings-volume-value">
              {brightness() === 0 ? "Default" : brightness() > 0 ? `+${brightness()}` : `−${-brightness()}`}
            </span>
          </span>
          <span class="settings-item-hint">How dark the backgrounds and panels are.</span>
          <input
            type="range"
            class="theme-slider brightness"
            aria-label="Brightness"
            min={-BRIGHTNESS_STEPS}
            max={BRIGHTNESS_STEPS}
            step={1}
            value={brightness()}
            onInput={(e) => setBrightness(Number(e.currentTarget.value))}
          />
        </div>
      </Section>
      {/* a phone has no papers: its screens fill the display */}
      <Show when={!phone()}><PaperAppearance /></Show>
      <MessageAppearance />
      <Section title="Motion">
        <label class="settings-toggle">
          <span>
            <span>Reduce motion</span>
            <span class="settings-item-hint">Turn off slides, fades and typing effects.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={reduceMotionPref()}
            onChange={(e) => setReduceMotion(e.currentTarget.checked)}
          />
        </label>
      </Section>
      <Show when={import.meta.env.MODE !== "web"}>
      <Section title="Window">
        <label class="settings-toggle">
          <span>
            <span>Close to tray</span>
            <span class="settings-item-hint">
              Closing the window keeps Hyper running in the system tray, so calls and notifications carry on. Quit
              from the tray icon.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={closeToTrayPref()}
            onChange={(e) => setCloseToTray(e.currentTarget.checked)}
          />
        </label>
      </Section>
      </Show>
      <Section title="Links">
        <label class="settings-toggle">
          <span>
            <span>Enhanced embeds</span>
            <span class="settings-item-hint">
              Show a card for links to supported sites (GitHub, YouTube). Loading a card contacts that site.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={embedsPref()}
            onChange={(e) => setEmbeds(e.currentTarget.checked)}
          />
        </label>
      </Section>
      <Section title="Welcome screen">
        <label class="settings-field">
          <span>Greeting</span>
          <span class="settings-item-hint">The line under the picture. Leave it empty for the default.</span>
          <input
            type="text"
            maxLength={80}
            placeholder={DEFAULT_WELCOME_TEXT}
            value={welcomeTextPref()}
            onInput={(e) => setWelcomeText(e.currentTarget.value)}
          />
        </label>
      </Section>
    </>
  );
}

/** Testing helpers, off by default. What they add, while on:
 *  - right-click a DM → "Test new message" (as if they'd just messaged you)
 *  - right-click a DM → "Receive fake call" (it rings; answering connects to nothing)
 *  - right-click the DM list → "Create test group" (a group with only you in it)
 *  - right-click → "Show login screen" (the sign-in screen over the app, sign-in off; Esc goes back)
 *  - right-click → "Show verify banner" (the Security Key banner above the chat; nothing is checked)
 *  - right-click → "Show reconnecting" ("Reconnecting…" under your name; nothing disconnects)
 *  - Shift+right-click → the browser's own menu (Inspect) */
function DeveloperSettings() {
  const [notifyError, setNotifyError] = createSignal<string | null>(null);
  const test = (kind: "message" | "call") => {
    setNotifyError(null);
    void testNotification(kind).then(setNotifyError);
  };
  return (
    <>
    <Section title="Developer tools">
      <label class="settings-toggle">
        <span>
          <span>Enable developer tools</span>
          <span class="settings-item-hint">
            Adds testing tools to the app. Right-click a direct message for Test new message (acts
            as if they'd just messaged you; nothing is sent), Receive fake call (rings like a real
            call; answering connects to nothing), Add fake invite (a made-up chat or server invite;
            right-click Invites for it too), Create test group (a group chat with only you
            in it), Show login screen (to work on its design; Esc goes back), Show verify banner
            (the Security Key banner; nothing is checked), Show backup banner (the Security Key
            setup bar and dialog; it shows a made-up key and creates nothing) and Show reconnecting ("Reconnecting…"
            under your name; nothing disconnects). Shift+right-click
            opens the browser's menu, for Inspect.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={devToolsPref()}
          onChange={(e) => setDevTools(e.currentTarget.checked)}
        />
      </label>
    </Section>
    <Show when={devToolsPref()}>
      <Section title="System notifications">
        <div class="settings-verify">
          <button type="button" onClick={() => test("message")}>
            <Icon name="chats" /> Test message notification
          </button>
          <button type="button" onClick={() => test("call")}>
            <Icon name="phone" /> Test call notification
          </button>
        </div>
        <p class="settings-note muted">
          {notifyError() ??
            "Shows a sample notification straight away, even with Hyper in front and notifications turned off. Nothing is sent."}
        </p>
      </Section>
    </Show>
    </>
  );
}

const AUTHOR_URL = "https://x.com/felixm_pw";

function AboutSettings() {
  const [version, setVersion] = createSignal<string | null>(null);
  onMount(() => {
    system.version()
      .then(setVersion)
      .catch(() => setVersion("dev"));
  });
  return (
    <>
      <Section title="Hyper" compact>
        <Row label="Version">{version() ?? "…"}</Row>
      </Section>
      <Section title="Author" compact>
        <Row label="X">
          <a
            href={AUTHOR_URL}
            onClick={(e) => {
              e.preventDefault();
              openUrl(AUTHOR_URL).catch(() => window.open(AUTHOR_URL, "_blank", "noopener"));
            }}
          >
            @felixm_pw
          </a>
        </Row>
      </Section>
      <Section title="Built with">
        <ul class="credits">
          <Show when={import.meta.env.MODE === "web"} fallback={<>
          <li>matrix-rust-sdk (Apache-2.0): sync, encryption, storage</li>
          <li>Tauri (MIT / Apache-2.0) and SolidJS (MIT)</li>
          </>}>
            <li>matrix-js-sdk and Matrix Rust Crypto WASM (Apache-2.0)</li>
            <li>SolidJS (MIT)</li>
          </Show>
          <li>Remix Icon (Apache-2.0): icons</li>
          <li>Quicksand by Andrew Paglinawan (SIL OFL 1.1): welcome screen font</li>
        </ul>
      </Section>
    </>
  );
}
