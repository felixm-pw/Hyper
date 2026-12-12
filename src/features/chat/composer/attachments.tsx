// Files waiting to be sent: picked with the paperclip, pasted, or dragged onto
// the chat. They sit above the message box (pictures as previews, other files
// as small cards) until you press Send. Files over your homeserver's upload
// limit are turned away when added, before any upload starts.

import { createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { api } from "@/platform";
import { matrixOrgPlanPref } from "@/features/settings/prefs";
import Icon from "@/components/icons/Icon";

// ------------------------------------------------------------ upload limit
// Each homeserver sets the biggest file it takes (its media config), asked
// once per sign-in; null until known (or if it says none). matrix.org also
// limits each account by its plan (10 MB Free, 100 MB Premium) but reports
// only its overall cap, so for matrix.org accounts the plan picked in
// Account settings applies.
const [serverLimit, setUploadLimit] = createSignal<number | null>(null);
const [homeserver, setUploadHomeserver] = createSignal("");
export { setUploadLimit, setUploadHomeserver };
export const isMatrixOrg = (url: string) => /^https?:\/\/(matrix-client\.)?matrix\.org\/?$/i.test(url.trim());
export const PLAN_LIMITS = { free: 10 * 1024 * 1024, premium: 100 * 1024 * 1024 } as const;
export const uploadLimit = (): number | null => {
  const server = serverLimit();
  if (!isMatrixOrg(homeserver())) return server;
  const plan = PLAN_LIMITS[matrixOrgPlanPref()];
  return server ? Math.min(server, plan) : plan;
};
let asked = false;
export function loadUploadLimit() {
  if (asked) return;
  asked = true;
  api
    .maxUploadSize()
    .then((n) => setUploadLimit(n > 0 ? n : null))
    .catch((e) => {
      asked = false; // try again next time
      console.warn("upload limit", e);
    });
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 ? +n.toFixed(1) : Math.round(n)} ${units[i]}`; // 1 GB, 1.5 GB
}

const limitWho = () =>
  isMatrixOrg(homeserver()) ? `Your matrix.org ${matrixOrgPlanPref() === "premium" ? "Premium" : "Free"} plan` : "Your server";

// Files turned away for size: the drop overlay turns red and says so for a
// moment, then goes (whether they were dropped, picked or pasted).
type Rejection = { title: string; names: string; limit: string; leaving: boolean };
const [rejection, setRejection] = createSignal<Rejection | null>(null);
let rejectTimers: number[] = [];
function reject(files: File[], max: number) {
  rejectTimers.forEach(clearTimeout);
  setRejection({
    title: files.length === 1 ? `Over ${fileSize(max)}` : `${files.length} files over ${fileSize(max)}`,
    names: files.map((f) => `${f.name} · ${fileSize(f.size)}`).join("\n"),
    limit: `${limitWho()} takes files up to ${fileSize(max)}`,
    leaving: false,
  });
  rejectTimers = [
    window.setTimeout(() => setRejection((r) => r && { ...r, leaving: true }), 2200),
    window.setTimeout(() => setRejection(null), 2500),
  ];
}

/** The paperclip's tooltip: with the limit, once it's known. */
export const attachTitle = () => {
  const max = uploadLimit();
  return max ? `Attach files (up to ${fileSize(max)} each)` : "Attach files";
};

// ------------------------------------------------------------ waiting files
export type Pending = { file: File; url: string | null };

export function createAttachments() {
  const [pending, setPending] = createSignal<Pending[]>([]);

  /** Adds them, turning away (the overlay goes red) any over the limit. */
  function add(files: File[]) {
    const max = uploadLimit();
    const tooBig = max ? files.filter((f) => f.size > max) : [];
    if (tooBig.length) reject(tooBig, max!);
    const ok = files.filter((f) => !tooBig.includes(f));
    if (!ok.length) return;
    setPending((list) => [
      ...list,
      ...ok.map((file) => ({ file, url: file.type.startsWith("image/") ? URL.createObjectURL(file) : null })),
    ]);
  }
  function remove(p: Pending) {
    if (p.url) URL.revokeObjectURL(p.url);
    setPending((list) => list.filter((x) => x !== p));
  }
  function clear() {
    pending().forEach((p) => p.url && URL.revokeObjectURL(p.url));
    setPending([]);
  }
  /** Take them all out to send (their previews stay valid until `done`). */
  function take() {
    const list = pending();
    setPending([]);
    return list;
  }
  const done = (p: Pending) => p.url && URL.revokeObjectURL(p.url);
  const putBack = (p: Pending) => setPending((list) => [...list, p]);
  onCleanup(clear);

  /** The row of waiting files, above the message box. */
  const tray = (): JSX.Element => (
    <Show when={pending().length}>
      <div class="composer-pending">
        <For each={pending()}>
          {(p) => (
            <Show
              when={p.url}
              fallback={
                <div class="pending-tile pending-file" title={p.file.name}>
                  <span class="pending-file-icon">
                    <Icon name={p.file.name.toLowerCase().endsWith(".pdf") ? "filePdf" : "fileGeneric"} />
                  </span>
                  <span class="pending-file-text">
                    <span class="pending-file-name">{p.file.name}</span>
                    <span class="pending-file-size">{fileSize(p.file.size)}</span>
                  </span>
                  <button class="pending-remove" title="Remove" onClick={() => remove(p)}>
                    <Icon name="close" />
                  </button>
                </div>
              }
            >
              <div class="pending-tile" title={p.file.name}>
                <img src={p.url!} alt={p.file.name} draggable={false} />
                <button class="pending-remove" title="Remove" onClick={() => remove(p)}>
                  <Icon name="close" />
                </button>
              </div>
            </Show>
          )}
        </For>
      </div>
    </Show>
  );

  return { pending, add, remove, clear, take, done, putBack, tray };
}

// ------------------------------------------------------------ drag and drop
/** Files dragged anywhere over the chat (the `.room-view` around `anchor`)
 *  are added; while dragging, the chat shows where they'll go. */
export function DropZone(props: { anchor: () => HTMLElement | undefined; onFiles: (files: File[]) => void }) {
  const [view, setView] = createSignal<HTMLElement>();
  const [over, setOver] = createSignal(false);
  let depth = 0; // enter/leave fire for every child crossed
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

  onMount(() => {
    const el = props.anchor()?.closest<HTMLElement>(".room-view");
    if (!el) return;
    setView(el);
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const overFn = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // allows the drop
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) props.onFiles(files);
    };
    el.addEventListener("dragenter", enter);
    el.addEventListener("dragover", overFn);
    el.addEventListener("dragleave", leave);
    el.addEventListener("drop", drop);
    onCleanup(() => {
      el.removeEventListener("dragenter", enter);
      el.removeEventListener("dragover", overFn);
      el.removeEventListener("dragleave", leave);
      el.removeEventListener("drop", drop);
    });
  });

  return (
    <Show when={(over() || rejection()) && view()}>
      {(el) => (
        <Portal mount={el()}>
          <Show
            when={!over() && rejection()}
            fallback={
              <div class="drop-overlay">
                <div class="drop-card">
                  <span class="drop-icon"><Icon name="upload" /></span>
                  <strong>Drop to add to your message</strong>
                  <span class="muted">
                    Sent when you press Send
                    <Show when={uploadLimit()}>{(max) => <> · up to {fileSize(max())} each</>}</Show>
                  </span>
                </div>
              </div>
            }
          >
            {(r) => (
              <div class="drop-overlay rejected" classList={{ leaving: r().leaving }} role="alert">
                <div class="drop-card">
                  <span class="drop-icon"><Icon name="fileGeneric" /></span>
                  <strong>{r().title}</strong>
                  <span class="drop-names">{r().names}</span>
                  <span class="muted">{r().limit}</span>
                </div>
              </div>
            )}
          </Show>
        </Portal>
      )}
    </Show>
  );
}
