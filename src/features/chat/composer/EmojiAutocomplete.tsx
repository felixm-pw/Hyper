// Emoji autocomplete in the message box, like Discord:
//
//   - type ":" and at least one letter: a list of matching emoji slides up
//     (your custom ones and the standard ones). ↑/↓ choose, Tab or Enter
//     put it in, Esc hides the list, the mouse works too.
//   - close a name yourself (":smile:") and a standard emoji turns into the
//     emoji itself. A custom one stays ":name:" in the box (the box is plain
//     text) and is sent as its picture, as before.
//   - Backspace right after a standard emoji turns it back into ":name" (the
//     last colon gone), to keep typing or pick another.
//
// "/" at the start lists the commands the same way (games.ts).
//
// Standard emoji names are Slack-style (iamcal), which Discord's mostly match.

import { createEffect, createMemo, createSignal, For, onCleanup, Show, type JSX } from "solid-js";
import type { Emoji } from "@/types";
import Icon from "@/components/icons/Icon";
import { type Command, commandHint, COMMANDS } from "@/features/games/games";

type Standard = { char: string; names: string[] };
export type Suggestion = { name: string; char?: string; custom?: Emoji; command?: Command };

// ---- the standard names, loaded once on first use (about 50 kB)
const [standard, setStandard] = createSignal<Standard[]>([]);
let loading: Promise<void> | null = null;
const byName = new Map<string, string>();
const byChar = new Map<string, string>();
function loadStandard() {
  loading ??= import("emojibase-data/en/shortcodes/iamcal.json").then((m) => {
    const data = (m.default ?? m) as Record<string, string | string[]>;
    const list: Standard[] = [];
    for (const [hex, names] of Object.entries(data)) {
      const cps = hex.split("-").map((h) => parseInt(h, 16));
      // A lone symbol below the emoji block (❤ ☺ ✌) needs U+FE0F to show as an emoji.
      if (cps.length === 1 && cps[0] < 0x1f000) cps.push(0xfe0f);
      const char = String.fromCodePoint(...cps);
      const all = ([] as string[]).concat(names);
      list.push({ char, names: all });
      for (const n of all) byName.set(n, char);
      byChar.set(char, all[0]);
      byChar.set(char.replace(/️/g, ""), all[0]);
    }
    setStandard(list);
  });
  return loading;
}

const NAME = "[a-zA-Z0-9_+\\-]";
/** ":abc" right before the cursor (after a space or the start). */
const OPEN = new RegExp(`(?:^|[\\s(])(:(${NAME}{2,}))$`);
/** ":abc:" just closed. */
const CLOSED = new RegExp(`(?:^|[\\s(]):(${NAME}+):$`);
/** "/ro": a command's name being typed, with nothing before it. */
const COMMAND = /^\/([a-zA-Z]*)$/;
const MAX = 50;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function createEmojiAutocomplete(o: {
  text: () => string;
  setText: (t: string) => void;
  input: () => HTMLTextAreaElement | undefined;
  emojis: () => Emoji[];
}) {
  void loadStandard();
  const [caret, setCaret] = createSignal(0);
  const [index, setIndex] = createSignal(0);
  // Esc hides the list until what's typed changes.
  const [dismissed, setDismissed] = createSignal<string | null>(null);

  // Follow the cursor (typing, clicking, arrow keys).
  const track = () => {
    const el = o.input();
    if (el) setCaret(el.selectionStart ?? el.value.length);
  };
  const events = ["input", "keyup", "click", "focus", "select"] as const;
  let watched: HTMLTextAreaElement | undefined;
  const watch = () => {
    const el = o.input();
    if (!el || el === watched) return;
    watched = el;
    for (const ev of events) el.addEventListener(ev, track);
  };
  queueMicrotask(watch);
  onCleanup(() => watched && events.forEach((ev) => watched!.removeEventListener(ev, track)));

  /** What's being typed: the ":abc" (or "/abc") before the cursor, and where it starts. */
  const typed = createMemo(() => {
    const before = o.text().slice(0, caret());
    const command = COMMAND.exec(before);
    if (command) return { start: 0, query: command[1], command: true };
    const m = OPEN.exec(before);
    if (!m) return null;
    return { start: before.length - m[1].length, query: m[2], command: false };
  });

  const suggestions = createMemo<Suggestion[]>(() => {
    const t = typed();
    if (!t) return [];
    const q = t.query.toLowerCase();
    if (t.command) return COMMANDS.filter((c) => c.name.startsWith(q)).map((command) => ({ name: command.name, command }));
    const starts: Suggestion[] = [];
    const contains: Suggestion[] = [];
    for (const e of o.emojis()) {
      const n = e.shortcode.toLowerCase();
      if (n.startsWith(q)) starts.push({ name: e.shortcode, custom: e });
      else if (n.includes(q)) contains.push({ name: e.shortcode, custom: e });
    }
    for (const s of standard()) {
      const first = s.names.find((n) => n.startsWith(q));
      if (first) starts.push({ name: first, char: s.char });
      else {
        const any = s.names.find((n) => n.includes(q));
        if (any) contains.push({ name: any, char: s.char });
      }
    }
    const byLength = (a: Suggestion, b: Suggestion) => a.name.length - b.name.length || a.name.localeCompare(b.name);
    return [...starts.sort(byLength), ...contains.sort(byLength)].slice(0, MAX);
  });

  const open = () => {
    const t = typed();
    return !!t && suggestions().length > 0 && dismissed() !== `${t.start}:${t.query}`;
  };

  /** Past the command's name: what it will do. */
  const hint = createMemo(() => (dismissed() === "hint" ? undefined : commandHint(o.text())));

  // Keep the chosen row in view while arrowing through.
  let listEl: HTMLDivElement | undefined;
  createEffect(() => {
    index();
    if (!open()) return;
    queueMicrotask(() => listEl?.querySelector(".active")?.scrollIntoView({ block: "nearest" }));
  });

  /** Put text in place of [from, to) and move the cursor after it. */
  function replace(from: number, to: number, insert: string) {
    const t = o.text();
    o.setText(t.slice(0, from) + insert + t.slice(to));
    const pos = from + insert.length;
    queueMicrotask(() => {
      const el = o.input();
      if (!el) return;
      el.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  }

  function complete(s: Suggestion) {
    const t = typed();
    if (!t) return;
    const after = o.text().slice(caret());
    const space = after.startsWith(" ") ? "" : " ";
    replace(t.start, caret(), (s.command ? `/${s.name}` : s.char ?? `:${s.name}:`) + space);
    setIndex(0);
    o.input()?.focus();
  }

  return {
    /** Call from the box's keydown first: true if it used the key. */
    onKeyDown(e: KeyboardEvent): boolean {
      if (e.isComposing) return false;
      if (open()) {
        const n = suggestions().length;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
          return true;
        }
        // The whole name is there: Enter sends it.
        const whole = typed()!.command && suggestions()[Math.min(index(), n - 1)].name === typed()!.query.toLowerCase();
        if (e.key === "Enter" && whole) return false;
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          complete(suggestions()[Math.min(index(), n - 1)]);
          return true;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          const t = typed()!;
          setDismissed(`${t.start}:${t.query}`);
          return true;
        }
      }
      if (e.key === "Escape" && hint()) {
        e.preventDefault();
        setDismissed("hint");
        return true;
      }
      // Backspace right after a standard emoji: back to ":name".
      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey) {
        const el = o.input();
        if (!el || el.selectionStart !== el.selectionEnd) return false;
        const pos = el.selectionStart ?? 0;
        const before = o.text().slice(0, pos);
        const last = [...segmenter.segment(before)].pop()?.segment;
        const name = last && (byChar.get(last) ?? byChar.get(last.replace(/️/g, "")));
        if (!last || !name) return false;
        e.preventDefault();
        replace(pos - last.length, pos, `:${name}`);
        return true;
      }
      return false;
    },
    /** Call when the text changes from typing: a closed ":name:" becomes its emoji. */
    onTyped(prev: string, next: string) {
      setIndex(0);
      setDismissed(null);
      const el = o.input();
      if (!el || next.length <= prev.length) return; // typed or pasted, not deleted
      const pos = el.selectionStart ?? next.length;
      setCaret(pos);
      if (next[pos - 1] !== ":") return;
      const m = CLOSED.exec(next.slice(0, pos));
      const char = m && byName.get(m[1].toLowerCase());
      if (!m || !char) return;
      replace(pos - m[1].length - 2, pos, char);
    },
    /** The list, to place above the box. */
    view: (): JSX.Element => (
      <Show when={open()} fallback={<Show when={hint()}><div class="emoji-suggest command-hint" role="status">{hint()}</div></Show>}>
        <div class="emoji-suggest" role="listbox" aria-label={typed()!.command ? "Commands" : "Emoji"}>
          <p class="emoji-suggest-head">
            <Show when={typed()!.command} fallback={<>Emoji matching <strong>:{typed()!.query}</strong></>}>Commands</Show>
          </p>
          <div class="emoji-suggest-list" ref={listEl}>
            <For each={suggestions()}>
              {(s, i) => (
                <button
                  class="emoji-suggest-row"
                  classList={{ active: i() === index() }}
                  role="option"
                  aria-selected={i() === index()}
                  onPointerMove={() => setIndex(i())}
                  onPointerDown={(e) => e.preventDefault()} // keep the cursor in the box
                  onClick={() => complete(s)}
                >
                  <span class="emoji-suggest-icon">
                    <Show when={s.custom} fallback={s.command ? <Icon name={s.command.icon} /> : s.char}>
                      <img src={s.custom!.url} alt="" loading="lazy" draggable={false} />
                    </Show>
                  </span>
                  <span class="emoji-suggest-name">
                    {s.command ? `/${s.name}` : `:${s.name}:`} <span class="command-usage">{s.command?.usage}</span>
                  </span>
                  <Show when={s.command}>
                    <span class="emoji-suggest-pack">{s.command!.about}</span>
                  </Show>
                  <Show when={s.custom}>
                    <span class="emoji-suggest-pack">{s.custom!.pack}</span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    ),
  };
}
