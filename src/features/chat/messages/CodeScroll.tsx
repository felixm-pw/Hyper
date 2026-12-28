// A scrolling box with its own slim scrollbars, which stay visible whenever
// something doesn't fit (the system's own may fade out, or take the chat's colours).

import { createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";

const MIN_THUMB = 28;

export default function CodeScroll(props: { children: JSX.Element }) {
  let box!: HTMLDivElement;
  const [size, setSize] = createSignal({ x: false, y: false });
  const thumbs: { x?: HTMLDivElement; y?: HTMLDivElement } = {};

  /** Lengths along one direction, in pixels. */
  function measure(axis: "x" | "y") {
    const [view, all, at] = axis === "x" ? [box.clientWidth, box.scrollWidth, box.scrollLeft] : [box.clientHeight, box.scrollHeight, box.scrollTop];
    const track = thumbs[axis]?.parentElement;
    const room = track ? (axis === "x" ? track.clientWidth : track.clientHeight) : 0;
    const thumb = Math.min(room, Math.max(MIN_THUMB, (room * view) / all));
    return { hidden: all - view, at, thumb, free: room - thumb };
  }
  function place() {
    for (const axis of ["x", "y"] as const) {
      const el = thumbs[axis];
      if (!el) continue;
      const m = measure(axis);
      el.style[axis === "x" ? "width" : "height"] = `${m.thumb}px`;
      const to = m.hidden > 0 ? (m.at / m.hidden) * m.free : 0;
      el.style.transform = axis === "x" ? `translateX(${to}px)` : `translateY(${to}px)`;
    }
  }
  function update() {
    const x = box.scrollWidth - box.clientWidth > 1;
    const y = box.scrollHeight - box.clientHeight > 1;
    if (x !== size().x || y !== size().y) setSize({ x, y });
    place();
  }
  onMount(() => {
    const watch = new ResizeObserver(update);
    watch.observe(box);
    for (const child of box.children) watch.observe(child);
    onCleanup(() => watch.disconnect());
  });

  function Bar(p: { axis: "x" | "y" }) {
    const pos = (e: PointerEvent) => (p.axis === "x" ? e.clientX : e.clientY);
    const scrollBy = (by: number) => { p.axis === "x" ? (box.scrollLeft += by) : (box.scrollTop += by); };
    let from: { pos: number; at: number } | null = null;
    onMount(place);
    onCleanup(() => delete thumbs[p.axis]);
    return (
      <div
        class={`code-bar ${p.axis}`}
        aria-hidden="true"
        onMouseDown={(e) => e.preventDefault() /* keep the caret where it is */}
        onPointerDown={(e) => {
          if (e.button) return;
          const thumb = thumbs[p.axis]!;
          if (e.target !== thumb) { // beside it: bring its middle here, then drag on
            const r = thumb.getBoundingClientRect();
            const m = measure(p.axis);
            const middle = p.axis === "x" ? r.x + r.width / 2 : r.y + r.height / 2;
            if (m.free > 0) scrollBy(((pos(e) - middle) * m.hidden) / m.free);
          }
          from = { pos: pos(e), at: measure(p.axis).at };
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.classList.add("held");
        }}
        onPointerMove={(e) => {
          if (!from) return;
          const m = measure(p.axis);
          if (m.free > 0) scrollBy(from.at + ((pos(e) - from.pos) * m.hidden) / m.free - m.at);
        }}
        onLostPointerCapture={(e) => { from = null; e.currentTarget.classList.remove("held"); }}
        onWheel={(e) => { if (!e.ctrlKey) { e.preventDefault(); scrollBy(e.deltaY || e.deltaX); } }}
      >
        <div ref={(el) => (thumbs[p.axis] = el)} />
      </div>
    );
  }

  return (
    <div class="code-view">
      <div class="code-scroll" ref={box} onScroll={place}>{props.children}</div>
      <Show when={size().y}><Bar axis="y" /></Show>
      <Show when={size().x}><Bar axis="x" /></Show>
    </div>
  );
}
