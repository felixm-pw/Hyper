import { onCleanup } from "solid-js";
import { api } from "@/platform";
import { errorText } from "@/utils/errorText";

// One cache per signed-in Chat. Keep writes ordered across composer remounts.
// Old localStorage entries carry no account identity, so never import them automatically.
export function createRoomDrafts(userId: string, report: (message: string) => void) {
  const values = new Map<string, string>();
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  const writes = new Map<string, Promise<void>>();
  const fail = (e: unknown) => report(`Couldn't persist draft: ${errorText(e)}`);

  function flush(id: string) {
    if (!pending.has(id)) return;
    clearTimeout(pending.get(id));
    pending.delete(id);
    const text = values.get(id) ?? "";
    const write = () => api.saveDraft(userId, id, text);
    const previous = writes.get(id);
    const task = (previous ? previous.then(write) : write()).catch(fail);
    writes.set(id, task);
    void task.then(() => {
      if (writes.get(id) === task) writes.delete(id);
    });
  }
  const flushAll = () => pending.forEach((_, id) => flush(id));
  window.addEventListener("pagehide", flushAll);
  onCleanup(() => {
    flushAll();
    window.removeEventListener("pagehide", flushAll);
  });

  return {
    read(id: string, show: (text: string) => void) {
      if (values.has(id)) return show(values.get(id)!);
      show("");
      void api.loadDraft(userId, id).then((text) => {
        // A late read must never replace typing that began during the request.
        if (!values.has(id)) show(text);
      }).catch(fail);
    },
    save(id: string, text: string) {
      values.set(id, text);
      clearTimeout(pending.get(id));
      pending.set(id, setTimeout(() => flush(id), 300));
      if (!text) flush(id);
    },
    flush,
  };
}
