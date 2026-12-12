// Key backup, set up in Hyper itself (no other app needed):
//  - BackupBanner: a slim bar above the chat while the account has no key
//    backup ("Back up your messages"), in the verify bar's style;
//  - SecurityKeyDialog: makes the backup and a Security Key (or a new key, if
//    there's one already) and shows the key once, to copy or save.
//
// Making the backup can need you to prove it's you first (the account's
// cross-signing keys): password accounts type their password; matrix.org-style
// accounts approve it on their account page, then press Continue.

import { createEffect, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import { openUrl } from "@/platform";
import { api } from "@/platform";
import { errorText } from "@/utils/errorText";
import Icon from "@/components/icons/Icon";
import { createDialogExit, createBannerMotion } from "@/motion";

export function BackupBanner(props: { onDone: () => void; onClose: () => void; preview?: boolean }) {
  const [open, setOpen] = createSignal(false);
  const { ref, close } = createBannerMotion(() => props.onClose());
  return (
    <>
      <div class="verify-bar" role="status" ref={ref}>
        <span class="verify-bar-icon"><Icon name="key" /></span>
        <span class="verify-bar-text">
          <strong>Back up your encrypted messages</strong>
          <span>Set up a Security Key so your other devices can read your older messages.</span>
        </span>
        <button class="primary verify-bar-go" onClick={() => setOpen(true)}>Set up</button>
        <button class="icon verify-bar-close" title={props.preview ? "Hide the preview" : "Hide for now"} aria-label="Hide" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <SecurityKeyDialog
        open={open()}
        mode="setup"
        preview={props.preview}
        onClose={() => setOpen(false)}
        onDone={() => {
          setOpen(false);
          props.onDone();
        }}
      />
    </>
  );
}


type Step = "intro" | "password" | "approve" | "working" | "key";

/** mode "setup": the account has no backup yet. "change": a new key for the
 *  backup this device can already read (the old key stops working). */
export function SecurityKeyDialog(props: {
  open: boolean;
  mode: "setup" | "change";
  preview?: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const fx = createDialogExit();
  createEffect(on(() => props.open, (open) => fx.set(open)));

  const [step, setStep] = createSignal<Step>("intro");
  const [password, setPassword] = createSignal("");
  const [approveUrl, setApproveUrl] = createSignal("");
  const [key, setKey] = createSignal("");
  const [saved, setSaved] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  createEffect(
    on(
      () => props.open,
      (open) => {
        if (!open) return;
        setStep("intro");
        setPassword("");
        setKey("");
        setSaved(false);
        setCopied(false);
        setError(null);
      },
    ),
  );

  const busy = () => step() === "working";
  // Once the key is on screen it's real: closing without "I've saved it" is
  // still allowed (it's already active), but Done is the way out.
  const close = () => {
    if (busy()) return;
    if (step() === "key") return props.onDone();
    props.onClose();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !props.open) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  window.addEventListener("keydown", onKey, true);
  onCleanup(() => window.removeEventListener("keydown", onKey, true));

  async function create() {
    const back = step();
    setError(null);
    setStep("working");
    try {
      let k: string;
      if (props.preview) {
        await new Promise((r) => setTimeout(r, 1400));
        k = "EsTj 3yLc Qd8m Lq2b wQ9C 4FpP sV7n Hk1e Zr6t Ug5a Bn2x Ye8w";
      } else if (props.mode === "change") {
        k = await api.recoveryResetKey();
      } else {
        k = await api.recoveryEnable(password() || undefined);
      }
      setKey(k);
      setStep("key");
    } catch (e) {
      const msg = errorText(e);
      if (msg.startsWith("APPROVE ")) {
        setApproveUrl(msg.slice(8).trim());
        setStep("approve");
      } else if (msg === "PASSWORD") {
        setStep("password");
      } else {
        setError(msg);
        setStep(back === "working" ? "intro" : back);
      }
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(key()).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }
  function saveFile() {
    const blob = new Blob(
      [`Your Hyper / Matrix Security Key\n\n${key()}\n\nKeep it somewhere safe. It unlocks your encrypted messages on new devices.\n`],
      { type: "text/plain" },
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "security-key.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const grouped = () => key().replace(/\s+/g, "").match(/.{1,4}/g)?.join(" ") ?? key();

  return (
    <Show when={fx.shown()}>
      <Portal>
        <div class="modal-backdrop dlg-backdrop" classList={{ closing: fx.closing() }} onClick={(e) => e.target === e.currentTarget && close()}>
          <div class="modal dlg verify-dlg key-dlg" ref={fx.ref} role="dialog" aria-label="Security Key">
            <Show when={!busy()}>
              <button class="icon dlg-close" title="Close (Esc)" aria-label="Close" onClick={close}>
                <Icon name="close" />
              </button>
            </Show>
            <Switch>
              <Match when={step() === "intro"}>
                <div class="dlg-step">
                  <span class="key-dlg-hero"><Icon name="key" /></span>
                  <h2>{props.mode === "change" ? "Make a new Security Key" : "Set up a Security Key"}</h2>
                  <p class="muted">
                    {props.mode === "change"
                      ? "Your old Security Key will stop working. Your devices stay signed in, and your backup stays as it is."
                      : "Hyper backs up the keys to your encrypted messages, locked with a Security Key only you have. Enter it on a new device to read your older messages there."}
                  </p>
                  <Show when={error()}>
                    <p class="dlg-error">{error()}</p>
                  </Show>
                  <div class="actions">
                    <button type="button" class="link" onClick={close}>Not now</button>
                    <button type="button" class="primary" onClick={() => void create()}>
                      {props.mode === "change" ? "Make a new key" : "Create my Security Key"}
                    </button>
                  </div>
                </div>
              </Match>

              <Match when={step() === "password"}>
                <form
                  class="dlg-step"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (password()) void create();
                  }}
                >
                  <h2>Confirm it's you</h2>
                  <p class="muted">Your server asks for your password before Hyper can set up your encryption keys.</p>
                  <label class="dlg-label" for="key-password">Password</label>
                  <input
                    id="key-password"
                    class="dlg-input"
                    type="password"
                    autocomplete="current-password"
                    value={password()}
                    ref={(el) => queueMicrotask(() => el.focus())}
                    onInput={(e) => setPassword(e.currentTarget.value)}
                  />
                  <Show when={error()}>
                    <p class="dlg-error">{error()}</p>
                  </Show>
                  <div class="actions">
                    <button type="button" class="link" onClick={() => setStep("intro")}>Back</button>
                    <button type="submit" class="primary" disabled={!password()}>Continue</button>
                  </div>
                </form>
              </Match>

              <Match when={step() === "approve"}>
                <div class="dlg-step">
                  <h2>Approve it on your account page</h2>
                  <p class="muted">
                    Your server wants you to confirm this on its website. Open the page, approve resetting your
                    encryption identity, then come back and press Continue.
                  </p>
                  <button
                    type="button"
                    class="key-dlg-open"
                    onClick={() => void openUrl(approveUrl()).catch(() => window.open(approveUrl(), "_blank", "noopener"))}
                  >
                    <Icon name="external" /> Open account page
                  </button>
                  <Show when={error()}>
                    <p class="dlg-error">{error()}</p>
                  </Show>
                  <div class="actions">
                    <button type="button" class="link" onClick={() => setStep("intro")}>Back</button>
                    <button type="button" class="primary" onClick={() => void create()}>Continue</button>
                  </div>
                </div>
              </Match>

              <Match when={step() === "working"}>
                <div class="dlg-step key-dlg-working">
                  <span class="key-dlg-spinner" aria-hidden="true" />
                  <h2>{props.mode === "change" ? "Making your new key…" : "Backing up your message keys…"}</h2>
                  <p class="muted">This can take a moment if you have a lot of chats.</p>
                </div>
              </Match>

              <Match when={step() === "key"}>
                <div class="dlg-step">
                  <h2>Save your Security Key</h2>
                  <p class="muted">
                    Keep it somewhere safe, like a password manager. Anyone with it can read your encrypted messages,
                    and if you lose it, nobody can get it back for you.
                  </p>
                  <div class="key-dlg-key" aria-label="Your Security Key">{grouped()}</div>
                  <div class="key-dlg-buttons">
                    <button type="button" onClick={() => void copy()}>
                      <Icon name={copied() ? "check" : "copy"} /> {copied() ? "Copied" : "Copy"}
                    </button>
                    <button type="button" onClick={saveFile}>
                      <Icon name="download" /> Save as file
                    </button>
                  </div>
                  <label class="key-dlg-saved">
                    <input type="checkbox" checked={saved()} onChange={(e) => setSaved(e.currentTarget.checked)} />
                    <span>I've saved my Security Key</span>
                  </label>
                  <div class="actions">
                    <button type="button" class="primary" disabled={!saved()} onClick={() => props.onDone()}>Done</button>
                  </div>
                </div>
              </Match>
            </Switch>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
