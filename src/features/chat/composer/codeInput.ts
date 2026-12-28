// Writing code in the message box: pasted code gets its ``` by itself, and
// Enter makes a new line while a ``` block is still open.

import { inOpenFence, looksLikeCode } from "@/utils/markdown";

/** Enter belongs to the code being typed, instead of sending. */
export const typingCode = (box: HTMLTextAreaElement) => inOpenFence(box.value.slice(0, box.selectionStart));

/** Paste code as a code block. False: it isn't code, paste as usual. */
export function pasteCode(e: ClipboardEvent, box: HTMLTextAreaElement): boolean {
  const data = e.clipboardData;
  const text = data?.getData("text/plain").replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  if (!text?.includes("\n") || text.includes("```") || typingCode(box)) return false;
  // VS Code says so itself, and in which language.
  let mode: string | undefined;
  try { mode = JSON.parse(data!.getData("vscode-editor-data") || "{}").mode; } catch { /* something else's */ }
  if (mode === "markdown" || (mode === "plaintext" || !mode) && !looksLikeCode(text)) return false;
  e.preventDefault();
  const lang = mode && mode !== "plaintext" ? (LANGUAGES[mode] ?? mode) : "";
  const before = box.value.slice(0, box.selectionStart);
  const block = `${before && !before.endsWith("\n") ? "\n" : ""}\`\`\`${lang}\n${text}\n\`\`\`${box.value.slice(box.selectionEnd).startsWith("\n") ? "" : "\n"}`;
  // As if typed, so Ctrl+Z takes it back.
  if (!document.execCommand("insertText", false, block)) {
    box.setRangeText(block, box.selectionStart, box.selectionEnd, "end");
    box.dispatchEvent(new InputEvent("input", { bubbles: true }));
  }
  return true;
}
/** VS Code's names that differ from the ones used after ```. */
const LANGUAGES: Record<string, string> = {
  typescriptreact: "tsx", javascriptreact: "jsx", typescript: "ts", javascript: "js", shellscript: "bash", csharp: "csharp", "objective-c": "objectivec",
};
