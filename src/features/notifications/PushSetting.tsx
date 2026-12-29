// Settings → Notifications on a phone: notifications while Hyper is closed.
import { createResource, createSignal, Show } from "solid-js";
import { system } from "@/platform";
import type { PushState } from "@/platform/contracts";
import { errorText } from "@/utils/errorText";

const HINTS: Record<PushState, string> = {
  on: "New messages show up even when Hyper is closed. Muted chats stay quiet.",
  off: "Get a notification for new messages, even when Hyper is closed. Muted chats stay quiet.",
  blocked: "Your phone is blocking notifications for Hyper. Allow them in its settings, then come back.",
  install: "First add Hyper to your Home Screen: tap Share, then Add to Home Screen. Open it from there and sign in.",
  unsupported: "This browser can't show notifications while Hyper is closed.",
};

export default function PushSetting() {
  const push = system.push!;
  const [state, { refetch }] = createResource<PushState>(() => push.state());
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await (on ? push.enable() : push.disable());
    } catch (e) {
      setError(errorText(e));
    }
    await refetch();
    setBusy(false);
  };
  return (
    <>
      <Show when={state()}>
        {(s) => (
          <label class="settings-toggle">
            <span>
              <span>Notify this phone</span>
              <span class="settings-item-hint">{HINTS[s()]}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={s() === "on"}
              disabled={busy() || !["on", "off"].includes(s())}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                e.currentTarget.checked = s() === "on"; // moves once it has worked
                void change(on);
              }}
            />
          </label>
        )}
      </Show>
      <Show when={error()}>{(m) => <p class="error settings-note">{m()}</p>}</Show>
    </>
  );
}
