import "@fontsource-variable/quicksand";
import { createSignal, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { loginPreview, setLoginPreview } from "@/dev/previews/devPreviews";
import { api } from "@/platform";
import { errorText } from "@/utils/errorText";
import type { Session } from "@/types";
import { DEFAULT_SCENE, STORE_KEY } from "@/features/chat/Welcome";

// Sign-in screen, in the Welcome screen's style: the same picture (yours, if
// you picked one) blurred across the window, "Hyper" above a frosted card.
//
// matrix.org uses OAuth (browser sign-in); servers like monero.social only
// offer password login. We show both and let the server decide.
export default function Login(props: {
  notice: string | null;
  onLogin: (s: Session) => void;
  /** Developer tools' look at this screen while signed in: sign-in is off. */
  preview?: boolean;
}) {
  const [homeserver, setHomeserver] = createSignal("matrix.org");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [busy, setBusy] = createSignal<"oauth" | "password" | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const scene = localStorage.getItem(STORE_KEY) ?? DEFAULT_SCENE;

  async function run(kind: "oauth" | "password") {
    setBusy(kind);
    setError(null);
    if (props.preview) {
      // the buttons' busy states, then a note; nothing is sent anywhere
      await new Promise((r) => setTimeout(r, 1200));
      setBusy(null);
      return setError("Preview: sign-in is off here (Esc to go back).");
    }
    try {
      const s =
        kind === "oauth"
          ? await api.loginOAuth(homeserver())
          : await api.loginPassword(homeserver(), username(), password());
      props.onLogin(s);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div class="login-screen">
      <img class="login-bg" src={scene} alt="" draggable={false} />

      <div class="login-content">
        <h1 class="login-title">Hyper</h1>

        <div class="login-card">
          <Show when={props.notice}>
            <p class="login-notice">{props.notice}</p>
          </Show>

          <label>
            Homeserver
            <input value={homeserver()} onInput={(e) => setHomeserver(e.currentTarget.value)} />
          </label>

          <button class="primary login-main" disabled={!!busy()} onClick={() => run("oauth")}>
            {busy() === "oauth" ? "Waiting for browser…" : "Sign in with browser"}
          </button>

          <div class="login-divider">
            <span>or with a password</span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              run("password");
            }}
          >
            <label>
              Username
              <input
                value={username()}
                autocomplete="username" placeholder="alice or @alice:server"
                onInput={(e) => setUsername(e.currentTarget.value)}
              />
            </label>
            <label>
              Password
              <input autocomplete="current-password" type="password" value={password()} onInput={(e) => setPassword(e.currentTarget.value)} />
            </label>
            <button type="submit" disabled={!!busy() || !username() || !password()}>
              {busy() === "password" ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <Show when={error()}>
            <p class="login-error">{error()}</p>
          </Show>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ preview

// Developer tools → "Show login screen": the real screen over the app, to
// work on its design without signing out. Esc or the pill goes back.
export const openLoginPreview = () => setLoginPreview(true);
const previewing = loginPreview;
const setPreviewing = setLoginPreview;

export function LoginPreview() {
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && previewing()) {
      e.stopImmediatePropagation();
      setPreviewing(false);
    }
  };
  window.addEventListener("keydown", onKey, true);
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
  return (
    <Show when={previewing()}>
      <Portal>
        <div class="login-preview">
          <Login preview notice={null} onLogin={() => {}} />
          <button class="login-preview-exit" onClick={() => setPreviewing(false)}>
            Back to Hyper <kbd>Esc</kbd>
          </button>
        </div>
      </Portal>
    </Show>
  );
}
