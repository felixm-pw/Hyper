// "This device isn't verified": key backup exists, but this device hasn't
// unlocked it, so older encrypted messages stay locked. A slim bar above the
// chat with a Verify button; that opens a dialog (in the Add server dialog's
// style) offering the Security Key, or another device (Cinny, Element) that
// hands the keys over.
//
// Developer tools → right-click → "Show verify banner" shows it while you're
// verified, to work on its design: nothing is checked or sent then.

import { createEffect, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import { api } from "@/platform";
import { errorText } from "@/utils/errorText";
import Icon from "@/components/icons/Icon";
import { createDialogExit, createBannerMotion } from "@/motion";

export default function RecoveryBanner(props: {
  onDone: () => void;
  /** The × (for now: it's back next time Hyper starts). Runs once the bar has slid away. */
  onClose: () => void;
  preview?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  const { ref, close } = createBannerMotion(() => props.onClose());
  return (
    <>
      <div class="verify-bar" role="status" ref={ref}>
        <span class="verify-bar-icon"><Icon name="shield" /></span>
        <span class="verify-bar-text">
          <strong>This device isn't verified</strong>
          <span>Verify it to unlock your older encrypted messages.</span>
        </span>
        <button class="primary verify-bar-go" onClick={() => setOpen(true)}>Verify</button>
        <button class="icon verify-bar-close" title={props.preview ? "Hide the preview" : "Hide for now"} aria-label="Hide" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <VerifyDialog
        open={open()}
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


type Step = "choose" | "key";

export function VerifyDialog(props: { open: boolean; keyOnly?: boolean; preview?: boolean; onClose: () => void; onDone: () => void }) {
  const fx = createDialogExit();
  createEffect(on(() => props.open, (open) => fx.set(open)));

  const [step, setStep] = createSignal<Step>("choose");
  const [key, setKey] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  // Start over each time it opens.
  createEffect(
    on(
      () => props.open,
      (open) => {
        if (!open) return;
        setStep(props.keyOnly ? "key" : "choose");
        setKey("");
        setBusy(false);
        setError(null);
      },
    ),
  );

  const go = (s: Step) => {
    setError(null);
    setStep(s);
  };
  const close = () => !busy() && props.onClose();

  // Esc: back a step, or close.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !props.open) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (busy()) return;
    if (!props.keyOnly && step() !== "choose") go("choose");
    else close();
  };
  window.addEventListener("keydown", onKey, true);
  onCleanup(() => window.removeEventListener("keydown", onKey, true));

  async function unlock(e: Event) {
    e.preventDefault();
    if (!key().trim() || busy()) return;
    setBusy(true);
    setError(null);
    try {
      if (props.preview) {
        // the busy state, then a note: the key isn't checked anywhere
        await new Promise((r) => setTimeout(r, 1200));
        throw new Error("Preview: nothing was checked or sent.");
      }
      await api.recover(key().trim());
      props.onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function otherDevice() {
    if (busy()) return;
    setError(null);
    if (props.preview) return setError("Preview: no verification request was sent.");
    setBusy(true);
    try {
      // the request shows on your other device; the verify dialog takes it from here
      await api.verificationStart();
      setBusy(false);
      props.onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Show when={fx.shown()}>
      {/* out of the main pane, which would layer the chat over it */}
      <Portal>
      <div class="modal-backdrop dlg-backdrop" classList={{ closing: fx.closing() }} onClick={(e) => e.target === e.currentTarget && close()}>
        <div class="modal dlg verify-dlg" ref={fx.ref} role="dialog" aria-label={props.keyOnly ? "Unlock backup" : "Verify this device"}>
          <button class="icon dlg-close" title="Close (Esc)" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
          <Switch>
            <Match when={step() === "choose"}>
              <div class="dlg-step">
                <h2>Verify this device</h2>
                <p class="muted">Prove it's you to unlock your older encrypted messages here.</p>
                <div class="add-server-options">
                  <button class="add-server-option" disabled={busy()} onClick={() => go("key")}>
                    <span class="add-server-option-icon verify-key"><Icon name="key" /></span>
                    <span class="add-server-option-text">
                      <strong>Use your Security Key</strong>
                      <span>The key you saved when you set up backup</span>
                    </span>
                    <span class="add-server-chevron" aria-hidden="true">›</span>
                  </button>
                  <button class="add-server-option" disabled={busy()} onClick={otherDevice}>
                    <span class="add-server-option-icon join"><Icon name="devices" /></span>
                    <span class="add-server-option-text">
                      <strong>{busy() ? "Asking your other device…" : "Verify with another device"}</strong>
                      <span>Approve it from Element, Cinny or another Hyper</span>
                    </span>
                    <span class="add-server-chevron" aria-hidden="true">›</span>
                  </button>
                </div>
                <Show when={error()}>
                  <p class="dlg-error">{error()}</p>
                </Show>
              </div>
            </Match>

            <Match when={step() === "key"}>
              <form class="dlg-step" onSubmit={unlock}>
                <h2>Enter your Security Key</h2>
                <p class="muted">It's a long code of letters and numbers, starting with "Es".</p>
                <label class="dlg-label" for="verify-key">Security Key</label>
                <input
                  id="verify-key"
                  class="dlg-input verify-key-input"
                  type="password"
                  autocomplete="off"
                  spellcheck={false}
                  placeholder="EsT1 abcd efgh …"
                  value={key()}
                  disabled={busy()}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onInput={(e) => setKey(e.currentTarget.value)}
                />
                <Show when={error()}>
                  <p class="dlg-error">{error()}</p>
                </Show>
                <div class="actions">
                  <button type="button" class="link" disabled={busy()} onClick={() => props.keyOnly ? close() : go("choose")}>{props.keyOnly ? "Cancel" : "Back"}</button>
                  <button type="submit" class="primary" disabled={busy() || !key().trim()}>
                    {busy() ? "Unlocking…" : "Unlock"}
                  </button>
                </div>
              </form>
            </Match>
          </Switch>
        </div>
      </div>
      </Portal>
    </Show>
  );
}
