import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { api, events } from "@/platform";
import { errorText } from "@/utils/errorText";
import type { Session } from "@/types";
import Login from "@/features/auth/Login";
import Chat from "@/features/chat/Chat";

export default function App() {
  const [session, setSession] = createSignal<Session | null>(null);
  const [booting, setBooting] = createSignal(true);
  const [notice, setNotice] = createSignal<string | null>(null);

  // Register cleanup synchronously (before any await) so Solid tracks it.
  const unlisten = events.sessionExpired(() => {
    setSession(null);
    setNotice("Your session expired. Please sign in again.");
  });
  onCleanup(() => unlisten.then((off) => off()));

  onMount(async () => {
    try {
      setSession(await api.restoreSession());
    } catch (e) {
      setNotice(`Couldn't restore your session: ${errorText(e)}`);
    } finally {
      setBooting(false);
    }
  });

  return (
    <Show when={!booting()} fallback={
      // Starting up (first launch, Ctrl+R): a spinner, not words
      <div class="center boot" role="status" aria-label="Starting Hyper">
        <svg class="boot-spinner" viewBox="0 0 50 50" aria-hidden="true">
          <circle class="boot-spinner-track" cx="25" cy="25" r="20" />
          <circle class="boot-spinner-arc" cx="25" cy="25" r="20" />
        </svg>
      </div>
    }>
      <Show
        when={session()}
        fallback={<Login notice={notice()} onLogin={(s) => { setNotice(null); setSession(s); }} />}
      >
        {(s) => <Chat session={s()} onLogout={() => setSession(null)} />}
      </Show>
    </Show>
  );
}
