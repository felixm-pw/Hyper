// Fake playground rooms only. Real conversations use the Matrix state store.
const KEY = "hyper.playground.drafts";

const drafts: Record<string, string> = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
})();

let writing: ReturnType<typeof setTimeout> | undefined;
function write() {
  clearTimeout(writing);
  writing = setTimeout(() => localStorage.setItem(KEY, JSON.stringify(drafts)), 300);
}
addEventListener("beforeunload", () => {
  clearTimeout(writing);
  localStorage.setItem(KEY, JSON.stringify(drafts));
});

export const draftFor = (roomId: string) => drafts[roomId] ?? "";

export function saveDraft(roomId: string, text: string) {
  if (text.trim()) drafts[roomId] = text;
  else if (roomId in drafts) delete drafts[roomId];
  else return;
  write();
}
