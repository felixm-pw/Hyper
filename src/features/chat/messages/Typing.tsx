// "typing…" in the chat header, right after the contact's name. In a DM the
// name is already there, so one person typing reads just "typing"; more than
// one get named. It fades in and out (still showing the last names).

import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";

export function typingText(names: string[]): string {
  if (names.length === 1) return "typing";
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing`;
  return "several people are typing";
}

const FADE_MS = 180;

export default function Typing(props: { names: string[] }) {
  const [shown, setShown] = createSignal<string[]>([]);
  const [leaving, setLeaving] = createSignal(false);
  let gone: number | undefined;

  createEffect(
    on(
      () => props.names,
      (names) => {
        clearTimeout(gone);
        if (names.length) {
          setShown(names);
          setLeaving(false);
        } else if (shown().length) {
          setLeaving(true);
          gone = window.setTimeout(() => setShown([]), FADE_MS);
        }
      },
    ),
  );
  onCleanup(() => clearTimeout(gone));

  return (
    <span class="header-typing-slot" aria-live="polite">
      <Show when={shown().length}>
        <span class="header-typing" classList={{ leaving: leaving() }}>
          <span class="typing-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span class="typing-text">{typingText(shown())}</span>
        </span>
      </Show>
    </span>
  );
}
