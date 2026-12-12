// Crop dialog: shows the whole picture with a frame of a fixed shape. Drag
// the frame to choose the part you want; drag a corner, scroll or use the
// slider to zoom.
//
// Used for the welcome-screen background (the frame takes the welcome
// window's shape) and your profile picture (square, with a preview of the
// picture as it shows in Hyper).

import { createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";

/** A region of the picture, as fractions of its width and height. */
export type Crop = { x: number; y: number; w: number; h: number };

/** The welcome screen's size and where the window (card) sits in it, in px. */
export type Screen = { W: number; H: number; left: number; top: number; width: number; height: number };

const STAGE_W = 720;
const STAGE_H = 420;
const PREVIEW_W = 320;
/** The modal around the stage: title, hint, controls, buttons, margins. */
const CHROME_H = 360;

type Corner = "nw" | "ne" | "sw" | "se";

export default function CropEditor(props: {
  src: string;
  crop: Crop | null;
  /** The welcome screen and its window; the frame takes the window's shape. */
  screen?: Screen;
  /** Or a shape of its own: width / height (1 is square). */
  aspect?: number;
  title?: string;
  hint?: string;
  /** Preview: its width in px, and the corner rounding (as a share of the width). */
  previewWidth?: number;
  previewRound?: number;
  saveLabel?: string;
  onSave: (crop: Crop) => void;
  onCancel: () => void;
}) {
  const previewW = () => props.previewWidth ?? PREVIEW_W;
  // Picture size, and the crop in picture pixels.
  const [size, setSize] = createSignal<{ iw: number; ih: number } | null>(null);
  const [rect, setRect] = createSignal({ x: 0, y: 0, w: 1 });
  const ratio = () => props.aspect ?? (props.screen ? props.screen.width / props.screen.height : 1);
  const h = () => rect().w / ratio();
  // The stage shrinks on a small window so the buttons stay on screen.
  const [view, setView] = createSignal({ w: window.innerWidth, h: window.innerHeight });
  const onResize = () => setView({ w: window.innerWidth, h: window.innerHeight });
  window.addEventListener("resize", onResize);
  onCleanup(() => window.removeEventListener("resize", onResize));
  const scale = () => {
    const s = size();
    if (!s) return 1;
    const w = Math.max(200, Math.min(STAGE_W, view().w - 80));
    const h = Math.max(160, Math.min(STAGE_H, view().h - CHROME_H));
    return Math.min(w / s.iw, h / s.ih);
  };

  let limits = { min: 1, max: 1 };

  function onLoad(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    // Anything from a small detail up to the whole picture.
    const max = Math.min(iw, ih * ratio());
    limits = { max, min: Math.min(max, Math.max(iw * 0.04, 60)) };
    setSize({ iw, ih });
    const c = props.crop;
    if (c) {
      setRect(clamp({ x: c.x * iw, y: c.y * ih, w: c.w * iw }));
    } else {
      // Start fully zoomed out, centred.
      setRect(clamp({ x: (iw - max) / 2, y: (ih - max / ratio()) / 2, w: max }));
    }
  }

  function clamp(r: { x: number; y: number; w: number }) {
    const s = size() ?? { iw: Infinity, ih: Infinity };
    const w = Math.min(limits.max, Math.max(limits.min, r.w));
    return {
      w,
      x: Math.min(s.iw - w, Math.max(0, r.x)),
      y: Math.min(s.ih - w / ratio(), Math.max(0, r.y)),
    };
  }

  /** Zoom by changing the width, keeping the centre where it is. */
  function zoomTo(w: number) {
    const r = rect();
    const cx = r.x + r.w / 2;
    const cy = r.y + h() / 2;
    const nw = Math.min(limits.max, Math.max(limits.min, w));
    setRect(clamp({ w: nw, x: cx - nw / 2, y: cy - nw / ratio() / 2 }));
  }

  // Slider runs 0 (zoomed out) .. 100 (zoomed in), on a log scale.
  const zoomValue = () =>
    limits.max === limits.min ? 0 : (Math.log(limits.max / rect().w) / Math.log(limits.max / limits.min)) * 100;
  const fromZoom = (v: number) => limits.max * Math.pow(limits.min / limits.max, v / 100);

  function drag(e: PointerEvent, corner?: Corner) {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const start = { px: e.clientX, py: e.clientY, ...rect() };
    const startH = start.w / ratio();
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.px) / scale();
      const dy = (ev.clientY - start.py) / scale();
      if (!corner) {
        setRect(clamp({ w: start.w, x: start.x + dx, y: start.y + dy }));
        return;
      }
      // Resize from a corner; the opposite corner stays put.
      const left = corner === "nw" || corner === "sw";
      const top = corner === "nw" || corner === "ne";
      const byX = start.w + (left ? -dx : dx);
      const byY = (startH + (top ? -dy : dy)) * ratio();
      const w = Math.min(limits.max, Math.max(limits.min, Math.max(byX, byY)));
      const nh = w / ratio();
      setRect(
        clamp({
          w,
          x: left ? start.x + start.w - w : start.x,
          y: top ? start.y + startH - nh : start.y,
        }),
      );
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  function save() {
    const s = size();
    if (!s) return;
    const r = rect();
    props.onSave({ x: r.x / s.iw, y: r.y / s.ih, w: r.w / s.iw, h: h() / s.ih });
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") props.onCancel();
    else if (e.key === "Enter") save();
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  return (
    <Portal>
      <div class="modal-backdrop">
        <div class="modal crop-modal" role="dialog" aria-label={props.title ?? "Crop background"}>
          <header>
            <h2>{props.title ?? "Crop background"}</h2>
          </header>
          <p class="muted crop-hint">
            {props.hint ??
              "Drag the frame to choose what shows in the window. Drag a corner, scroll, or use the slider to zoom."}
          </p>

          <div
            class="crop-stage"
            style={{
              width: `${(size()?.iw ?? STAGE_W) * scale()}px`,
              height: `${(size()?.ih ?? STAGE_H) * scale()}px`,
            }}
            onWheel={(e) => {
              e.preventDefault();
              zoomTo(rect().w * Math.exp(e.deltaY * 0.0015));
            }}
          >
            <img src={props.src} alt="" draggable={false} onLoad={onLoad} />
            <Show when={size()}>
              <div
                class="crop-frame"
                style={{
                  left: `${rect().x * scale()}px`,
                  top: `${rect().y * scale()}px`,
                  width: `${rect().w * scale()}px`,
                  height: `${h() * scale()}px`,
                }}
                onPointerDown={(e) => drag(e)}
              >
                <For each={["nw", "ne", "sw", "se"] as Corner[]}>
                  {(c) => <span class={`crop-handle ${c}`} onPointerDown={(e) => drag(e, c)} />}
                </For>
              </div>
            </Show>
          </div>

          <div class="crop-controls">
            <label class="crop-zoom">
              <span class="muted">Zoom</span>
              <input
                type="range"
                min="0"
                max="100"
                step="0.5"
                value={zoomValue()}
                onInput={(e) => zoomTo(fromZoom(+e.currentTarget.value))}
              />
            </label>
            <Show when={size()}>
              {(s) => (
                <div
                  class="crop-preview"
                  title="Preview"
                  style={{
                    width: `${previewW()}px`,
                    height: `${previewW() / ratio()}px`,
                    "border-radius": props.previewRound != null ? `${previewW() * props.previewRound}px` : undefined,
                    "background-image": `url("${props.src}")`,
                    "background-size": `${(s().iw * previewW()) / rect().w}px auto`,
                    "background-position": `${(-rect().x * previewW()) / rect().w}px ${(-rect().y * previewW()) / rect().w}px`,
                  }}
                />
              )}
            </Show>
          </div>

          <div class="actions">
            <button onClick={props.onCancel}>Cancel</button>
            <button class="primary" disabled={!size()} onClick={save}>{props.saveLabel ?? "Save"}</button>
          </div>
        </div>
      </div>
    </Portal>
  );
}

/** The cropped part of a picture as a square-or-other image `width` px wide
 *  (PNG, so transparency survives). */
export async function cropImage(src: string, crop: Crop, width: number): Promise<Blob> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const sx = crop.x * img.naturalWidth;
  const sy = crop.y * img.naturalHeight;
  const sw = crop.w * img.naturalWidth;
  const sh = crop.h * img.naturalHeight;
  // Never upscale a small picture past its own detail.
  const w = Math.max(1, Math.round(Math.min(width, sw)));
  const h = Math.max(1, Math.round((w * sh) / sw));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Couldn't make the picture"))), "image/png"));
}
