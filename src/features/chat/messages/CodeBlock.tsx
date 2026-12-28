// A ``` block in a message: line numbers, colours, a copy button. You can click
// into it and move the caret around like in an editor, but not change anything.

import { createEffect, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import CodeScroll from "@/features/chat/messages/CodeScroll";
import { escapeEmojiText } from "@/utils/emoji";

/** Longer than this it stays plain: colouring it would hold everything up. */
const MAX_COLOURED = 60_000;
/** Working out the language tries them all, so only for shorter ones. */
const MAX_GUESSED = 8_000;

let highlighter: Promise<typeof import("highlight.js/lib/common").default> | undefined;
async function colour(code: string, lang: string): Promise<{ html: string; name: string } | null> {
  if (code.length > MAX_COLOURED) return null;
  const hljs = await (highlighter ??= import("highlight.js/lib/common").then((m) => m.default));
  const known = lang ? hljs.getLanguage(lang) : undefined;
  if (known) return { html: hljs.highlight(code, { language: lang, ignoreIllegals: true }).value, name: known.name ?? lang };
  if (lang || code.length > MAX_GUESSED) return null; // one we don't know, or just text
  const guess = hljs.highlightAuto(code);
  if (!guess.language || guess.relevance < 5) return null;
  return { html: guess.value, name: hljs.getLanguage(guess.language)?.name ?? guess.language };
}

export default function CodeBlock(props: { code: string; lang: string }) {
  let el!: HTMLElement;
  const count = () => props.code.split("\n").length;
  const [coloured, setColoured] = createSignal<{ html: string; name: string } | null>(null);
  /** The line the caret is on, from 0. */
  const [line, setLine] = createSignal<number | null>(null);
  const [copied, setCopied] = createSignal(false);

  createEffect(on(() => [props.code, props.lang] as const, ([code, lang]) => {
    let current = true;
    onCleanup(() => (current = false));
    colour(code, lang).then((c) => current && setColoured(c)).catch((e) => console.warn("[code]", e));
  }));
  // A trailing newline needs something after it for the caret to stand on.
  const html = () => (coloured()?.html ?? escapeEmojiText(props.code)) + (props.code.endsWith("\n") ? "<br>" : "");
  let drawn: string | undefined;
  const draw = () => { el.innerHTML = drawn = html(); };
  createEffect(() => {
    // Colours that arrive while you're in it wait until you leave.
    html();
    if (line() === null && drawn !== html()) draw();
  });

  function follow() {
    const sel = getSelection();
    if (document.activeElement !== el || !sel?.focusNode || !el.contains(sel.focusNode)) return setLine(null);
    const before = document.createRange();
    before.setStart(el, 0);
    before.setEnd(sel.focusNode, sel.focusOffset);
    setLine(Math.min(count() - 1, before.toString().split("\n").length - 1));
  }
  onMount(() => {
    document.addEventListener("selectionchange", follow);
    onCleanup(() => document.removeEventListener("selectionchange", follow));
  });

  let timer: number | undefined;
  onCleanup(() => clearTimeout(timer));
  async function copy() {
    await navigator.clipboard.writeText(props.code);
    setCopied(true);
    clearTimeout(timer);
    timer = window.setTimeout(() => setCopied(false), 1500);
  }
  const stop = (e: Event) => e.preventDefault();

  return (
    <div class="code-block" classList={{ active: line() !== null }}>
      <div class="code-head">
        <span class="code-lang">{coloured()?.name ?? (props.lang || "Code")}</span>
        <button class="code-copy" classList={{ copied: copied() }} onClick={() => void copy()} aria-live="polite">
          <Icon name={copied() ? "check" : "copy"} /> {copied() ? "Copied" : "Copy"}
        </button>
      </div>
      <CodeScroll>
        <div class="code-lines">
          <Show when={line() !== null}>
            <div class="code-current" style={{ "--line": line()! }} />
          </Show>
          <div class="code-gutter" aria-hidden="true">
            {Array.from({ length: count() }, (_, i) => <span classList={{ on: line() === i }}>{i + 1}</span>)}
          </div>
          {/* Editable only so it has a caret that moves with the keys: every change is refused. */}
          <code
            ref={el}
            contentEditable
            role="textbox"
            aria-readonly="true"
            aria-multiline="true"
            aria-label={`${coloured()?.name ?? (props.lang || "Code")}, read only`}
            inputmode="none"
            spellcheck={false}
            tabIndex={0}
            onBeforeInput={stop}
            onPaste={stop}
            onCut={(e) => { stop(e); e.clipboardData?.setData("text/plain", getSelection()!.toString()); }}
            onCopy={(e) => { stop(e); e.clipboardData?.setData("text/plain", getSelection()!.toString()); }}
            onDrop={stop}
            onDragStart={stop}
            onCompositionEnd={draw /* an input method can get past beforeinput */}
            onInput={draw}
            onFocus={follow}
            onBlur={() => setLine(null)}
            onKeyDown={(e) => {
              if (e.key === "Tab") return; // on to the next thing, not a tab
              if (e.key === "Escape") {
                e.stopPropagation(); // just leave the code, not the chat
                el.blur();
                getSelection()?.removeAllRanges();
              }
            }}
          />
        </div>
      </CodeScroll>
    </div>
  );
}
