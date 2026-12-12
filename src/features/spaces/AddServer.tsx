// "Add a server", from the rail's + button: create one, or join one.
//
//   choose  two cards: Create Server / Join Server
//   create  icon, name, who can join  -> a Matrix space with #general and a
//           General voice channel (see create_space in spaces.rs)
//   join    an invite link (matrix.to), #address or !id
//
// Matrix calls servers "spaces"; this says server, like the rest of Hyper.

import { createEffect, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js";
import { errorText } from "@/utils/errorText";
import type { JoinedSpace } from "@/types";
import CropEditor, { cropImage, type Crop } from "@/features/media/CropEditor";
import Icon from "@/components/icons/Icon";
import { createDialogExit } from "@/motion";

type Step = "choose" | "create" | "join";
/** The icon's size once cropped (as big as a profile picture). */
const ICON_PX = 512;


export default function AddServer(props: {
  open: boolean;
  onClose: () => void;
  /** Your username in short, for the suggested name ("alice's server"). */
  me: string;
  create: (name: string, isPublic: boolean, icon?: Blob) => Promise<string>;
  join: (link: string) => Promise<JoinedSpace>;
  /** Done: go to this server. */
  onDone: (spaceId: string) => void;
}) {
  const fx = createDialogExit();
  createEffect(on(() => props.open, (open) => fx.set(open)));

  const [step, setStep] = createSignal<Step>("choose");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  // Create
  const [name, setName] = createSignal("");
  const [isPublic, setPublic] = createSignal(true);
  const [icon, setIcon] = createSignal<{ file: Blob; url: string } | null>(null);
  // a picked picture, being cropped square before it becomes the icon
  const [cropping, setCropping] = createSignal<string | null>(null);
  const doneCropping = () => {
    const url = cropping();
    if (url) URL.revokeObjectURL(url);
    setCropping(null);
  };
  onCleanup(doneCropping);
  // Join
  const [link, setLink] = createSignal("");

  // Start over each time it opens.
  createEffect(
    on(
      () => props.open,
      (open) => {
        if (!open) return;
        setStep("choose");
        setBusy(false);
        setError(null);
        setName(`${props.me}'s server`);
        setPublic(true);
        setIcon(null);
        doneCropping();
        setLink("");
      },
    ),
  );
  createEffect(on(icon, (_, prev) => prev && URL.revokeObjectURL(prev.url)));
  onCleanup(() => {
    const i = icon();
    if (i) URL.revokeObjectURL(i.url);
  });

  const go = (s: Step) => {
    setError(null);
    setStep(s);
  };
  const close = () => !busy() && props.onClose();

  // Esc: back a step, or close.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !props.open || cropping()) return; // the crop editor has its own Esc
    e.preventDefault();
    e.stopImmediatePropagation();
    if (busy()) return;
    if (step() !== "choose") go("choose");
    else close();
  };
  window.addEventListener("keydown", onKey, true);
  onCleanup(() => window.removeEventListener("keydown", onKey, true));

  let fileInput!: HTMLInputElement;
  function pickIcon(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    doneCropping();
    setCropping(URL.createObjectURL(file));
  }
  async function useIcon(crop: Crop) {
    const src = cropping();
    if (!src) return;
    try {
      const blob = await cropImage(src, crop, ICON_PX);
      setIcon({ file: blob, url: URL.createObjectURL(blob) });
    } catch (err) {
      setError(`Couldn't use that picture: ${errorText(err)}`);
    }
    doneCropping();
  }

  async function create(e: Event) {
    e.preventDefault();
    const n = name().trim();
    if (!n || busy()) return;
    setBusy(true);
    setError(null);
    try {
      const id = await props.create(n, isPublic(), icon()?.file);
      props.onDone(id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function join(e: Event) {
    e.preventDefault();
    const l = link().trim();
    if (!l || busy()) return;
    setBusy(true);
    setError(null);
    try {
      const joined = await props.join(l);
      if (!joined.isSpace) {
        setError("Joined, but that link is to a chat room rather than a server, so it won't show on the rail.");
        return;
      }
      props.onDone(joined.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <Show when={cropping()}>
      {(src) => (
        <CropEditor
          src={src()}
          crop={null}
          aspect={1}
          title="Crop the icon"
          hint="Drag the frame to choose the part you want. Drag a corner, scroll, or use the slider to zoom."
          previewWidth={160}
          previewRound={0.25}
          saveLabel="Use icon"
          onSave={useIcon}
          onCancel={doneCropping}
        />
      )}
    </Show>
    <Show when={fx.shown()}>
      <div class="modal-backdrop dlg-backdrop" classList={{ closing: fx.closing() }} onClick={(e) => e.target === e.currentTarget && close()}>
        <div class="modal dlg add-server" ref={fx.ref} role="dialog" aria-label="Add a server">
          <button class="icon dlg-close" title="Close (Esc)" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
          <Switch>
            <Match when={step() === "choose"}>
              <div class="dlg-step">
                <h2>Add a server</h2>
                <p class="muted">Start your own, or join one you've been invited to.</p>
                <div class="add-server-options">
                  <button class="add-server-option" onClick={() => go("create")}>
                    <span class="add-server-option-icon create"><Icon name="add" /></span>
                    <span class="add-server-option-text">
                      <strong>Create Server</strong>
                      <span>A new server for you and your friends</span>
                    </span>
                    <span class="add-server-chevron" aria-hidden="true">›</span>
                  </button>
                  <button class="add-server-option" onClick={() => go("join")}>
                    <span class="add-server-option-icon join"><Icon name="link" /></span>
                    <span class="add-server-option-text">
                      <strong>Join Server</strong>
                      <span>Have an invite link? Paste it in</span>
                    </span>
                    <span class="add-server-chevron" aria-hidden="true">›</span>
                  </button>
                </div>
              </div>
            </Match>

            <Match when={step() === "create"}>
              <form class="dlg-step" onSubmit={create}>
                <h2>Create Server</h2>
                <button
                  type="button"
                  class="add-server-icon"
                  classList={{ has: !!icon() }}
                  title={icon() ? "Change the icon" : "Add an icon"}
                  disabled={busy()}
                  onClick={() => fileInput.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    pickIcon(e.dataTransfer?.files[0]);
                  }}
                >
                  <Show when={icon()} fallback={<><Icon name="imageAdd" /><span>Icon</span></>}>
                    {(i) => <img src={i().url} alt="" draggable={false} />}
                  </Show>
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    pickIcon(e.currentTarget.files?.[0]);
                    e.currentTarget.value = "";
                  }}
                />
                <label class="dlg-label" for="add-server-name">Server name</label>
                <input
                  id="add-server-name"
                  class="dlg-input"
                  value={name()}
                  maxLength={80}
                  disabled={busy()}
                  ref={(el) => queueMicrotask(() => el.select())}
                  onInput={(e) => setName(e.currentTarget.value)}
                />
                <span class="dlg-label">Who can join</span>
                <div class="add-server-who" role="radiogroup">
                  <button type="button" role="radio" aria-checked={isPublic()} classList={{ on: isPublic() }} disabled={busy()} onClick={() => setPublic(true)}>
                    <strong>Anyone with the link</strong>
                    <span>Share an invite link and people can join</span>
                  </button>
                  <button type="button" role="radio" aria-checked={!isPublic()} classList={{ on: !isPublic() }} disabled={busy()} onClick={() => setPublic(false)}>
                    <strong>Invited people only</strong>
                    <span>Nobody gets in unless you invite them</span>
                  </button>
                </div>
                <Show when={error()}>
                  <p class="dlg-error">{error()}</p>
                </Show>
                <div class="actions">
                  <button type="button" class="link" disabled={busy()} onClick={() => go("choose")}>Back</button>
                  <button type="submit" class="primary" disabled={busy() || !name().trim()}>
                    {busy() ? "Creating…" : "Create"}
                  </button>
                </div>
              </form>
            </Match>

            <Match when={step() === "join"}>
              <form class="dlg-step" onSubmit={join}>
                <h2>Join Server</h2>
                <label class="dlg-label" for="add-server-link">Invite link or address</label>
                <input
                  id="add-server-link"
                  class="dlg-input"
                  placeholder="https://matrix.to/#/#hangout:matrix.org"
                  value={link()}
                  disabled={busy()}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onInput={(e) => {
                    setLink(e.currentTarget.value);
                    setError(null);
                  }}
                />
                <Show when={error()}>
                  <p class="dlg-error">{error()}</p>
                </Show>
                <div class="actions">
                  <button type="button" class="link" disabled={busy()} onClick={() => go("choose")}>Back</button>
                  <button type="submit" class="primary" disabled={busy() || !link().trim()}>
                    {busy() ? "Joining…" : "Join"}
                  </button>
                </div>
              </form>
            </Match>
          </Switch>
        </div>
      </div>
    </Show>
    </>
  );
}
