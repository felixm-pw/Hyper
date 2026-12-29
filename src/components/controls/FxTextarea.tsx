// A <textarea> with animated typing.
//
// How it works: the real textarea sits on top with transparent text, so
// typing, IME, selection, copy/paste and accessibility all stay native.
// Underneath, a "mirror" renders the same text one grapheme per <span>, with
// identical font, padding and wrapping. Because each character is its own
// element, it can be animated:
//   - typed characters pop in (rise + fade + brief accent tint)
//   - deleted characters are cloned as "ghosts" that fall away and fade
//   - the caret is our own element that glides between positions
//   - launch() sends the whole line up and away (used when sending)
// On a phone it's a plain text box: its own text and caret, nothing animated.

import { createEffect, createSignal, For, onCleanup } from "solid-js";
import { phone } from "@/app/phone";
import { duration, stagger, EASE, reducedMotion } from "@/motion";

type Glyph = { id: number; ch: string; enter: boolean };

let nextId = 1;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const graphemes = (s: string) => Array.from(segmenter.segment(s), (x) => x.segment);

/** Pastes longer than this appear without per-character animation. */
const MAX_ANIMATED_INSERT = 32;
/** Cap on simultaneously falling characters (e.g. select-all + delete). */
const MAX_GHOSTS = 80;

export type FxHandle = {
  /** Fly the current text up and away; the next clear won't also drop it. */
  launch: () => void;
};

export default function FxTextarea(props: {
  value: string;
  onValue: (value: string) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  onPaste?: (e: ClipboardEvent) => void;
  placeholder?: string;
  ref?: (el: HTMLTextAreaElement) => void;
  handle?: (h: FxHandle) => void;
}) {
  let ta!: HTMLTextAreaElement;
  let mirror!: HTMLDivElement;
  let layer!: HTMLDivElement; // ghosts + caret; scrolls with the mirror text
  let caret!: HTMLDivElement;
  let box!: HTMLDivElement;
  const spans = new Map<number, HTMLSpanElement>();
  const [glyphs, setGlyphs] = createSignal<Glyph[]>([]);
  let text = "";
  let skipNextDrop = false;
  let caretPlaced = false;

  // Browsers without `field-sizing: content` (older Safari) don't grow the box
  // with its text: give it its height. The stylesheet still sets the limits.
  if (!CSS.supports("field-sizing", "content")) {
    createEffect(() => {
      void props.value;
      queueMicrotask(() => {
        ta.style.height = "auto";
        ta.style.height = `${ta.scrollHeight}px`;
      });
    });
  }

  // ------------------------------------------------------------ text diff

  function sync(next: string) {
    if (next === text) return;
    const old = glyphs();
    const chars = graphemes(next);

    // Common prefix/suffix: only the changed middle is added/removed, so
    // unchanged characters keep their DOM nodes (and don't re-animate).
    let p = 0;
    while (p < old.length && p < chars.length && old[p].ch === chars[p]) p++;
    let s = 0;
    while (
      s < old.length - p &&
      s < chars.length - p &&
      old[old.length - 1 - s].ch === chars[chars.length - 1 - s]
    ) s++;

    const motion = !reducedMotion() && !phone();
    const removed = old.slice(p, old.length - s);
    if (motion && removed.length && !skipNextDrop) drop(removed);
    skipNextDrop = false;

    const added = chars.slice(p, chars.length - s);
    const enter = motion && added.length <= MAX_ANIMATED_INSERT;
    text = next;
    setGlyphs([
      ...old.slice(0, p),
      ...added.map((ch) => ({ id: nextId++, ch, enter })),
      ...old.slice(old.length - s),
    ]);
    scheduleCaret();
  }

  createEffect(() => sync(phone() ? "" : props.value)); // the mirror stays empty on a phone

  // ----------------------------------------------------------- animations

  function popIn(el: HTMLSpanElement) {
    const css = getComputedStyle(mirror);
    const tint = css.getPropertyValue("--accent-bright").trim() || "#b9b0ff";
    const color = css.color;
    el.animate(
      [
        { opacity: 0, top: "0.5em", filter: "blur(2px)", color: tint },
        { opacity: 1, top: "0", filter: "blur(0)", color: tint, offset: 0.45 },
        { opacity: 1, top: "0", filter: "blur(0)", color },
      ],
      { duration: duration.glyphIn, easing: EASE.outQuint },
    );
  }

  /** Clone characters at their current position so they can animate out. */
  function ghost(g: Glyph, origin: DOMRect): HTMLSpanElement | null {
    const el = spans.get(g.id);
    if (!el || !g.ch.trim()) return null;
    const r = el.getBoundingClientRect();
    if (!r.width) return null;
    const node = document.createElement("span");
    node.className = "fx-ghost";
    node.textContent = g.ch;
    node.style.left = `${r.left - origin.left}px`;
    node.style.top = `${r.top - origin.top}px`;

    return node;
  }

  // Measure all glyphs before inserting anything into the live layer.
  function ghosts(list: Glyph[]) {
    const origin = layer.getBoundingClientRect();
    const nodes = list.map((g) => ghost(g, origin));
    const fragment = document.createDocumentFragment();
    for (const node of nodes) if (node) fragment.appendChild(node);
    layer.appendChild(fragment);
    return nodes;
  }

  function drop(removed: Glyph[]) {
    for (const node of ghosts(removed.slice(-MAX_GHOSTS))) {
      if (!node) continue;
      const spin = (Math.random() - 0.5) * 50;
      const drift = (Math.random() - 0.5) * 10;
      node.animate(
        [
          { transform: "translate(0, 0) rotate(0deg)", opacity: 1 },
          { transform: `translate(${drift}px, 22px) rotate(${spin}deg)`, opacity: 0 },
        ],
        { duration: duration.glyphDrop, easing: EASE.inCubic, fill: "forwards" },
      ).onfinish = () => node.remove();
    }
  }

  function launch() {
    if (reducedMotion() || !glyphs().length) return;
    ghosts(glyphs().slice(-MAX_GHOSTS * 2)).forEach((node, i) => {
      if (!node) return;
      node.animate(
        [
          { transform: "translate(0, 0)", opacity: 1 },
          { transform: "translate(28px, -26px)", opacity: 0 },
        ],
        { duration: duration.glyphSend, delay: stagger.glyph(i), easing: EASE.outQuint, fill: "both" },
      ).onfinish = () => node.remove();
    });
    skipNextDrop = true;
  }
  props.handle?.({ launch });

  // ---------------------------------------------------------------- caret

  let frame: number | undefined;
  onCleanup(() => { if (frame !== undefined) cancelAnimationFrame(frame); });
  function scheduleCaret() {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      placeCaret();
    });
  }

  function placeCaret() {
    if (phone()) return;
    // Follow the textarea's scroll. Its own scroll event can come before the
    // new line exists here, which caps the mirror short: past the box's full
    // height, new lines were drawn below it, out of sight.
    // Taller than the box: show a thin scrollbar (styles.css gives the
    // mirror the same gutter, so both still wrap lines alike).
    box.classList.toggle("scrollable", ta.scrollHeight > ta.clientHeight + 1);
    mirror.scrollTop = ta.scrollTop;
    const visible = document.activeElement === ta && ta.selectionStart === ta.selectionEnd;
    caret.classList.toggle("hidden", !visible);
    if (!visible) return;

    const { x, y, h } = caretPoint(ta.selectionStart);
    if (!caretPlaced) caret.style.transition = "none"; // don't glide in from 0,0
    caret.style.transform = `translate(${x}px, ${y}px)`;
    caret.style.height = `${h}px`;
    if (!caretPlaced) {
      void caret.offsetWidth;
      caret.style.transition = "";
      caretPlaced = true;
    }
  }

  /** Pixel position of a UTF-16 offset, relative to the layer. */
  function caretPoint(offset: number) {
    const origin = layer.getBoundingClientRect();
    const cs = getComputedStyle(mirror);
    const lineHeight = parseFloat(cs.lineHeight) || 20;
    const padLeft = parseFloat(cs.paddingLeft) || 0;
    const padTop = parseFloat(cs.paddingTop) || 0;
    const list = glyphs();

    let i = 0;
    let acc = 0;
    while (i < list.length && acc + list[i].ch.length <= offset) acc += list[i++].ch.length;

    const rect = (g: Glyph | undefined, last: boolean) => {
      const rects = g && spans.get(g.id)?.getClientRects();
      return rects && rects.length ? rects[last ? rects.length - 1 : 0] : null;
    };

    // Characters that are still popping in are offset vertically, so never
    // take y from a glyph directly: work out which line it is on and snap the
    // caret to that line. This keeps the caret perfectly level while typing.
    const h = lineHeight - 4;
    const lineY = (g: Glyph, r: DOMRect) => {
      const animatedTop = parseFloat(getComputedStyle(spans.get(g.id)!).top) || 0;
      const centre = r.top - origin.top - animatedTop + r.height / 2;
      const line = Math.max(0, Math.floor((centre - padTop) / lineHeight));
      return padTop + line * lineHeight + 2;
    };

    const prev = list[i - 1];
    const next = list[i];
    const pr = prev && prev.ch !== "\n" ? rect(prev, true) : null;
    if (pr) return { x: pr.right - origin.left, y: lineY(prev, pr), h };
    const nr = next ? rect(next, false) : null;
    if (nr) return { x: nr.left - origin.left, y: lineY(next, nr), h };
    const after = prev ? rect(prev, true) : null; // just after a trailing newline
    if (after) return { x: padLeft, y: lineY(prev, after) + lineHeight, h };
    return { x: padLeft, y: padTop + 2, h };
  }

  return (
    <div class="fx-input" ref={box}>
      <div class="fx-mirror" ref={mirror} aria-hidden="true">
        <div class="fx-layer" ref={layer}>
          <div class="fx-caret hidden" ref={caret} />
        </div>
        <For each={glyphs()}>
          {(g) => (
            <span
              ref={(el) => {
                spans.set(g.id, el);
                onCleanup(() => spans.delete(g.id));
                if (g.enter) queueMicrotask(() => popIn(el));
              }}
            >
              {g.ch}
            </span>
          )}
        </For>
      </div>
      <textarea
        ref={(el) => {
          ta = el;
          props.ref?.(el);
        }}
        rows={1}
        spellcheck={true}
        value={props.value}
        placeholder={props.placeholder}
        onInput={(e) => props.onValue(e.currentTarget.value)}
        onKeyDown={(e) => {
          props.onKeyDown?.(e);
          scheduleCaret();
        }}
        onPaste={(e) => props.onPaste?.(e)}
        onKeyUp={scheduleCaret}
        onMouseDown={scheduleCaret}
        onMouseUp={scheduleCaret}
        onSelect={scheduleCaret}
        onFocus={scheduleCaret}
        onBlur={scheduleCaret}
        onScroll={() => {
          mirror.scrollTop = ta.scrollTop;
        }}
      />
    </div>
  );
}
