// Emoji device verification dialog. Opens by itself when another of your
// devices (e.g. Cinny's "Verify" button) sends a request, or when you ask
// your other devices to verify this one.

import { createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { api, events } from "@/platform";
import { errorText } from "@/utils/errorText";
import type { VerificationEvent } from "@/types";

export default function Verification(props: {
  /** For the playground: drive the dialog without a backend. */
  demo?: VerificationEvent;
}) {
  const [state, setState] = createSignal<VerificationEvent | null>(props.demo ?? null);
  const [device, setDevice] = createSignal<string | null>(props.demo?.device ?? null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  let closeTimer: number | undefined;

  if (!props.demo) {
    const off = events.verification((e) => {
      clearTimeout(closeTimer);
      if (e.stage === "requested") setDevice(e.device ?? null);
      setError(null);
      setState(e);
      if (e.stage === "done") closeTimer = window.setTimeout(() => setState(null), 2500);
    });
    onCleanup(() => {
      off.then((f) => f());
      clearTimeout(closeTimer);
    });
  }

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    const s = state()?.stage;
    if (s && s !== "done" && s !== "cancelled") api.verificationCancel().catch(() => {});
    setState(null);
  };

  return (
    <Show when={state()}>
      {(s) => (
        <div class="modal-backdrop">
          <div class="modal verify" role="dialog" aria-label="Verify device">
            <header>
              <h2>Verify device</h2>
              <button class="link" onClick={close} aria-label="Close">✕</button>
            </header>

            <Switch>
              <Match when={s().stage === "requested"}>
                <p>
                  <strong>{device() ?? "Another of your devices"}</strong> wants to verify
                  Hyper. Accept only if you just started this yourself.
                </p>
                <div class="actions">
                  <button onClick={close} disabled={busy()}>Decline</button>
                  <button class="primary" onClick={() => act(api.verificationAccept)} disabled={busy()}>
                    Accept
                  </button>
                </div>
              </Match>

              <Match when={s().stage === "sent"}>
                <p>
                  <span class="spinner" /> Request sent. Open Cinny (or another signed-in device)
                  and accept the verification request there.
                </p>
                <div class="actions">
                  <button onClick={close}>Cancel</button>
                </div>
              </Match>

              <Match when={s().stage === "waiting"}>
                <p class="muted"><span class="spinner" /> Starting emoji comparison…</p>
              </Match>

              <Match when={s().stage === "emojis"}>
                <p>Check that these emoji appear on your other device, in the same order:</p>
                <div class="emoji-row">
                  <For each={s().emojis}>
                    {(e, i) => (
                      <div class="sas" style={{ "animation-delay": `${i() * 45}ms` }}>
                        <span class="sas-symbol">{e.symbol}</span>
                        <span class="sas-label">{e.description}</span>
                      </div>
                    )}
                  </For>
                </div>
                <div class="actions">
                  <button onClick={() => act(api.verificationMismatch)} disabled={busy()}>
                    They don't match
                  </button>
                  <button class="primary" onClick={() => act(api.verificationConfirm)} disabled={busy()}>
                    They match
                  </button>
                </div>
              </Match>

              <Match when={s().stage === "confirmed"}>
                <p class="muted"><span class="spinner" /> Waiting for your other device to confirm…</p>
              </Match>

              <Match when={s().stage === "done"}>
                <div class="verified">
                  <span class="check">✓</span>
                  <p>
                    Verified. Hyper will fetch your encryption keys from your other
                    device, so older messages should unlock shortly.
                  </p>
                </div>
              </Match>

              <Match when={s().stage === "cancelled"}>
                <p>Verification stopped{s().reason ? `: ${s().reason}` : "."}</p>
                <div class="actions">
                  <button onClick={() => setState(null)}>Close</button>
                </div>
              </Match>
            </Switch>

            <Show when={error()}>
              <p class="error">{error()}</p>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}
