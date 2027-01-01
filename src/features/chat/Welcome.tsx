// The "Pick a conversation" screen, styled after a rhythm-game song-select
// card: a background picture, heavily blurred, with one rounded rectangle
// where the same picture shows through sharp, like a window. "Hyper" sits
// above it. The picture drifts a little with the mouse (parallax).
//
// Uses its own default illustration; you can pick any picture of your own
// (downscaled and kept in localStorage) and crop which part of it fills the
// window and how zoomed in it is.

import "@fontsource-variable/quicksand";
import { createSignal, onCleanup, onMount, Show } from "solid-js";
import CropEditor, { type Crop, type Screen } from "@/features/media/CropEditor";
import { duration, EASE, play, reducedMotion } from "@/motion";
import { phone } from "@/app/phone";
import { welcomeText } from "@/features/settings/prefs";

export const STORE_KEY = "hyperchat.welcomeBackground";
const CROP_KEY = "hyperchat.welcomeCrop";
/** Parallax headroom: the picture is drawn this much larger than needed. */
const BLEED = 1.08;

function loadCrop(): Crop | null {
  try {
    const c = JSON.parse(localStorage.getItem(CROP_KEY) ?? "null");
    return c && [c.x, c.y, c.w, c.h].every((n) => typeof n === "number") ? c : null;
  } catch {
    return null;
  }
}

// Shared, so the backdrop behind the whole app (Backdrop.tsx) follows a change at once.
const [custom, setCustom] = createSignal<string | null>(localStorage.getItem(STORE_KEY));
const [crop, setCrop] = createSignal<Crop | null>(loadCrop());
export const welcomePicture = () => custom() ?? DEFAULT_SCENE;
export const welcomeCrop = crop;
/** How far the mouse has moved the picture (parallax): the backdrop goes along. */
const [drift, setDrift] = createSignal({ x: 0, y: 0 });
export const welcomeDrift = drift;

export default function Welcome(props: { chats: number; unread: number }) {
  /** A picture being cropped (new, or the current one being adjusted). */
  const [editing, setEditing] = createSignal<{ src: string; crop: Crop | null } | null>(null);
  const src = welcomePicture;
  let root!: HTMLDivElement;
  let lens!: HTMLDivElement;
  let card!: HTMLDivElement;
  let blurred!: HTMLImageElement;
  let sharp!: HTMLImageElement;
  let fileInput!: HTMLInputElement;

  /** Where the card sits inside the screen, in its resting layout. */
  function cardBox() {
    // Layout offsets, not getBoundingClientRect: entrance animations move
    // things with transforms, and the window must match the resting layout.
    let top = 0;
    let left = 0;
    for (let el: HTMLElement | null = card; el && el !== root; el = el.offsetParent as HTMLElement | null) {
      top += el.offsetTop;
      left += el.offsetLeft;
    }
    return { top, left, width: card.offsetWidth, height: card.offsetHeight };
  }

  const screen = (): Screen => ({ W: root.clientWidth, H: root.clientHeight, ...cardBox() });

  // The sharp copy shows exactly the chosen crop, scaled to fill the card,
  // and is clipped to where the card sits. The blurred copy behind follows
  // the crop as closely as it can while still filling the whole screen.
  let slack = { left: 0, right: 0, top: 0, bottom: 0 };
  const layout = () => {
    const box = cardBox();
    const W = root.clientWidth;
    const H = root.clientHeight;
    lens.style.clipPath =
      `inset(${box.top}px ${W - box.left - box.width}px ${H - box.top - box.height}px ${box.left}px round 16px)`;

    const iw = sharp.naturalWidth;
    const ih = sharp.naturalHeight;
    if (!iw || !ih) return;
    const cover = Math.max(W / iw, H / ih);
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const c = crop();

    const place = (img: HTMLImageElement, s: number, ox: number, oy: number) =>
      Object.assign(img.style, {
        width: `${iw * s}px`,
        height: `${ih * s}px`,
        left: `${ox}px`,
        top: `${oy}px`,
        transformOrigin: `${cx - ox}px ${cy - oy}px`,
      });
    // How far the sharp picture reaches past each edge of the card: the
    // window can drift that far before it would show an empty edge.
    const measureSlack = (s: number, ox: number, oy: number) => {
      slack = {
        left: box.left - ox,
        right: ox + iw * s - (box.left + box.width),
        top: box.top - oy,
        bottom: oy + ih * s - (box.top + box.height),
      };
    };
    const clampX = (s: number, ox: number) => Math.min(0, Math.max(W - iw * s, ox));
    const clampY = (s: number, oy: number) => Math.min(0, Math.max(H - ih * s, oy));

    if (!c) {
      // On a computer the blurred picture is the backdrop, which fills the
      // window rather than this screen: the sharp one lines up with that.
      const r = root.getBoundingClientRect();
      const area = phone() ? { x: 0, y: 0, W, H } : { x: -r.left, y: -r.top, W: window.innerWidth, H: window.innerHeight };
      const s = Math.max(area.W / iw, area.H / ih);
      const ox = area.x + (area.W - iw * s) / 2;
      const oy = area.y + (area.H - ih * s) / 2;
      place(blurred, s, ox, oy);
      place(sharp, s, ox, oy);
      measureSlack(s, ox, oy);
      return;
    }
    // Crop centre, in picture pixels.
    const px = (c.x + c.w / 2) * iw;
    const py = (c.y + c.h / 2) * ih;
    const s = box.width / (c.w * iw);
    place(sharp, s, cx - px * s, cy - py * s);
    measureSlack(s, cx - px * s, cy - py * s);
    const sb = Math.max(s, cover);
    place(blurred, sb, clampX(sb, cx - px * sb), clampY(sb, cy - py * sb));
  };

  onMount(() => {
    const ro = new ResizeObserver(layout);
    ro.observe(root);
    ro.observe(card);
    ro.observe(card.parentElement!);
    // The title font loading shifts the card down: re-fit then too.
    document.fonts.ready.then(layout);
    onCleanup(() => ro.disconnect());
    layout();

    // Entrance: the picture settles in, then the text and card rise.
    play(blurred, [{ opacity: 0, transform: "scale(1.2)" }, { opacity: 1, transform: `scale(${BLEED})` }], {
      duration: duration.welcome, easing: EASE.outQuint,
    });
    for (const el of [lens, card]) {
      play(el, [{ opacity: 0 }, { opacity: 1 }], { duration: duration.welcomeText, delay: 250, easing: EASE.outQuint, fill: "backwards" });
    }
  });

  // Esc here has nowhere to go back to: the card gives a small "nope" wiggle.
  // The card's frame and the sharp picture clipped to it (the lens) move as
  // one, turning about the card's centre. A damped sway: a few shrinking
  // swings that ease out to rest.
  const WIGGLE: Keyframe[] = [
    { transform: "none" },
    { transform: "translateX(-6px) rotate(-0.6deg)", offset: 0.16 },
    { transform: "translateX(5px) rotate(0.5deg)", offset: 0.36 },
    { transform: "translateX(-3px) rotate(-0.3deg)", offset: 0.56 },
    { transform: "translateX(1.5px) rotate(0.15deg)", offset: 0.76 },
    { transform: "none" },
  ];
  let wiggles: Animation[] = [];
  function wiggle() {
    if (reducedMotion()) return;
    const box = cardBox();
    const origin = `${box.left + box.width / 2}px ${box.top + box.height / 2}px`;
    wiggles.forEach((a) => a.cancel()); // pressed again mid-wiggle: start over
    wiggles = [
      card.animate(WIGGLE, { duration: duration.wiggle, easing: "ease-in-out" }),
      lens.animate(WIGGLE, { duration: duration.wiggle, easing: "ease-in-out" }),
    ];
    lens.style.transformOrigin = origin; // the lens fills the screen: pivot on the card
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.repeat || editing()) return;
    if (document.querySelector(".modal-backdrop, .media-panel, .context-menu")) return;
    wiggle();
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  // Parallax: both pictures drift together with the mouse. The window only
  // drifts as far as the picture reaches past its edges, so a crop right at
  // the picture's edge never shows a gap there (it just drifts less).
  let raf = 0;
  function onMove(e: MouseEvent) {
    if (reducedMotion() || editing()) return;
    const r = root.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width - 0.5) * -14;
    const y = ((e.clientY - r.top) / r.height - 0.5) * -14;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const t = `translate(${x}px, ${y}px) scale(${BLEED})`;
      blurred.style.transform = t;
      setDrift({ x, y });
      const sx = Math.min(slack.left, Math.max(-slack.right, x));
      const sy = Math.min(slack.top, Math.max(-slack.bottom, y));
      sharp.style.transform = `translate(${sx}px, ${sy}px)`;
    });
  }
  onCleanup(() => {
    cancelAnimationFrame(raf);
    setDrift({ x: 0, y: 0 });
  });

  async function pick(file: File) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2560 / bitmap.width, 1600 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // Nothing changes until the crop is saved.
    setEditing({ src: canvas.toDataURL("image/jpeg", 0.88), crop: null });
  }

  function save(url: string, c: Crop) {
    const isDefault = url === DEFAULT_SCENE;
    try {
      if (isDefault) localStorage.removeItem(STORE_KEY);
      else localStorage.setItem(STORE_KEY, url);
      localStorage.setItem(CROP_KEY, JSON.stringify(c));
    } catch {
      /* too big to keep: still show it for this session */
    }
    setCustom(isDefault ? null : url);
    setCrop(c);
    setEditing(null);
    layout(); // a new src re-lays out on load; the same src needs it now
  }

  function reset() {
    localStorage.removeItem(STORE_KEY);
    localStorage.removeItem(CROP_KEY);
    setCustom(null);
    setCrop(null);
  }

  return (
    <div class="welcome" ref={root} onMouseMove={onMove}>
      <img class="welcome-bg" ref={blurred} src={src()} alt="" draggable={false} onLoad={layout} />
      <div class="welcome-lens" ref={lens} aria-hidden="true">
        <img class="welcome-sharp" ref={sharp} src={src()} alt="" draggable={false} onLoad={layout} />
      </div>

      <div class="welcome-content">
        <h1 class="welcome-title">Hyper</h1>
        <div class="welcome-card" ref={card} />
        <p class="welcome-sub">{welcomeText()}</p>
        <div class="welcome-pills">
          <span class="welcome-pill">
            {props.chats} {props.chats === 1 ? "chat" : "chats"}
          </span>
          <span class="welcome-pill unread" classList={{ none: !props.unread }}>
            {props.unread ? `${props.unread > 99 ? "99+" : props.unread} unread` : "All caught up"}
          </span>
        </div>
      </div>

      <div class="welcome-tools">
        <button class="link" onClick={() => fileInput.click()}>Change background</button>
        <button class="link" onClick={() => setEditing({ src: src(), crop: crop() })}>Adjust crop</button>
        <Show when={custom() || crop()}>
          <button class="link" onClick={reset}>Use default</button>
        </Show>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            if (f) pick(f);
            e.currentTarget.value = "";
          }}
        />
      </div>

      <Show when={editing()}>
        {(ed) => (
          <CropEditor
            src={ed().src}
            crop={ed().crop}
            screen={screen()}
            onSave={(c) => save(ed().src, c)}
            onCancel={() => setEditing(null)}
          />
        )}
      </Show>
    </div>
  );
}

// Default picture: an original dusk landscape (sky, sun, layered hills and
// grass). Looks soft through the blur and like a flat illustration in the
// sharp window.
export const DEFAULT_SCENE = `data:image/svg+xml,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#241d4f"/>
      <stop offset="0.22" stop-color="#6b4aa8"/>
      <stop offset="0.42" stop-color="#e58a8a"/>
      <stop offset="0.55" stop-color="#ffc58f"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#fff2c9" stop-opacity="0.95"/>
      <stop offset="0.35" stop-color="#ffd59e" stop-opacity="0.5"/>
      <stop offset="1" stop-color="#ffb37a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1600" height="1000" fill="url(#sky)"/>
  <g fill="#fff" opacity="0.7">
    <circle cx="180" cy="120" r="1.6"/><circle cx="420" cy="70" r="1.2"/><circle cx="640" cy="160" r="1.4"/>
    <circle cx="980" cy="90" r="1.2"/><circle cx="1240" cy="150" r="1.6"/><circle cx="1460" cy="60" r="1.2"/>
    <circle cx="820" cy="40" r="1"/><circle cx="300" cy="240" r="1"/><circle cx="1360" cy="260" r="1"/>
  </g>
  <g transform="translate(0 -250)">
  <circle cx="1040" cy="610" r="260" fill="url(#glow)"/>
  <circle cx="1040" cy="610" r="92" fill="#ffe7b8"/>
  <path d="M0 640 L180 560 L320 610 L520 500 L700 590 L860 540 L1040 620 L1220 520 L1400 590 L1600 540 L1600 1000 L0 1000Z" fill="#9b5a9e" opacity="0.85"/>
  <path d="M0 720 C200 650 360 700 520 660 C700 615 860 700 1060 670 C1260 640 1420 700 1600 660 L1600 1000 L0 1000Z" fill="#6a3f86"/>
  <path d="M0 800 C240 740 420 790 640 760 C880 728 1060 800 1300 770 C1440 752 1530 770 1600 760 L1600 1000 L0 1000Z" fill="#43295f"/>
  <path d="M0 880 C260 840 520 880 800 860 C1080 840 1340 880 1600 850 L1600 1000 L0 1000Z" fill="#24173a"/>
  <g stroke="#24173a" stroke-width="5" stroke-linecap="round" fill="none">
    <path d="M90 880 q-6 -60 -30 -110"/><path d="M104 880 q4 -70 26 -120"/><path d="M118 880 q-2 -50 -22 -86"/>
    <path d="M1380 868 q-8 -70 -36 -120"/><path d="M1396 868 q2 -60 24 -104"/><path d="M1410 868 q8 -50 34 -84"/>
    <path d="M1500 860 q-4 -40 -20 -70"/><path d="M1514 860 q6 -46 22 -76"/>
  </g>
  </g>
  <rect y="740" width="1600" height="260" fill="#24173a"/>
</svg>`)}`;
