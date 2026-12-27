// The die and the coin, in 3D: worked out from the time on every frame and
// drawn as flat shapes, so they're sharp at any size and take their colour
// from the card. `progress`: 0 as they're thrown, 1 at rest.

import { For, onCleanup, onMount } from "solid-js";

type Piece = { progress: () => number; class?: string };
type Vec = [number, number, number];

/** Draw now, then on every frame until it's at rest. */
function drawWhileMoving(progress: () => number, draw: (t: number) => void) {
  let frame = 0;
  const step = () => {
    const t = Math.min(1, progress());
    draw(t);
    if (t < 1) frame = requestAnimationFrame(step);
  };
  onMount(step);
  onCleanup(() => cancelAnimationFrame(frame));
}

/** Height above the ground: a hop between each pair of times, as gravity has it. */
function hops(t: number, list: [from: number, to: number, height: number][]) {
  const hop = list.find(([from, to]) => t >= from && t < to);
  if (!hop) return 0;
  const u = (t - hop[0]) / (hop[1] - hop[0]);
  return hop[2] * 4 * u * (1 - u);
}

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const LIGHT = unit([-0.45, 0.75, 0.6]);

// A d20, turned so it rests with one face to you, point up.
const PHI = (1 + Math.sqrt(5)) / 2;
const [CORNERS, FACES] = (() => {
  const raw: Vec[] = [];
  for (const a of [-1, 1]) for (const b of [-PHI, PHI]) raw.push([0, a, b], [a, b, 0], [b, 0, a]);
  const near = (i: number, j: number) => Math.hypot(...sub(raw[i], raw[j])) < 2.1;
  const faces: [number, number, number][] = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
    if (!near(i, j) || !near(j, k) || !near(i, k)) continue;
    const out = dot(cross(sub(raw[j], raw[i]), sub(raw[k], raw[i])), raw[i]) > 0;
    faces.push(out ? [i, j, k] : [i, k, j]);
  }
  const [a, b, c] = faces[0].map((i) => raw[i]);
  const z = unit([a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]]);
  const up = dot(a, z);
  const y = unit([a[0] - z[0] * up, a[1] - z[1] * up, a[2] - z[2] * up]);
  const x = cross(y, z);
  return [raw.map((v) => { const u = unit(v); return [dot(u, x), dot(u, y), dot(u, z)] as Vec; }), faces] as const;
})();

export function Die(props: Piece) {
  const faces: SVGPolygonElement[] = [];
  let body!: SVGGElement;
  let shadow!: SVGEllipseElement;
  drawWhileMoving(props.progress, (t) => {
    const left = (1 - t) ** 3;
    const [ca, sa] = [Math.cos(left * 10.5), Math.sin(left * 10.5)]; // tumbling towards you
    const [cb, sb] = [Math.cos(left * 5), Math.sin(left * 5)]; // and turning
    const at = CORNERS.map(([x, y, z]): Vec => {
      const [x1, z1] = [x * cb + z * sb, z * cb - x * sb];
      return [x1, y * ca - z1 * sa, y * sa + z1 * ca];
    });
    FACES.forEach(([i, j, k], n) => {
      const [a, b, c] = [at[i], at[j], at[k]];
      const normal = unit(cross(sub(b, a), sub(c, a)));
      const el = faces[n];
      el.style.display = normal[2] > 0 ? "" : "none";
      if (normal[2] <= 0) return;
      el.setAttribute("points", [a, b, c].map((p) => `${(p[0] * 24).toFixed(2)},${(-p[1] * 24).toFixed(2)}`).join(" "));
      el.setAttribute("fill-opacity", (0.42 + 0.58 * Math.min(1, 1.15 * Math.max(0, dot(normal, LIGHT)))).toFixed(3));
    });
    const height = hops(t, [[-0.22, 0.22, 15], [0.22, 0.5, 8], [0.5, 0.68, 3], [0.68, 0.78, 0.8]]);
    body.setAttribute("transform", `translate(32 ${(31 - height).toFixed(2)})`);
    ground(shadow, height);
  });
  return (
    <svg class="game-piece" viewBox="0 0 64 64" aria-hidden="true">
      <ellipse class="game-shadow" ref={shadow} cx="32" cy="58" />
      <g class="game-die" ref={body}><For each={FACES}>{(_, i) => <polygon ref={(el) => (faces[i()] = el)} />}</For></g>
    </svg>
  );
}

function ground(shadow: SVGEllipseElement, height: number) {
  shadow.setAttribute("rx", (19 - height * 0.45).toFixed(2));
  shadow.setAttribute("ry", (3.4 - height * 0.08).toFixed(2));
  shadow.setAttribute("opacity", (0.5 - height * 0.018).toFixed(3));
}

const RADIUS = 23;
const THICK = 5;

export function Coin(props: Piece & { tails: boolean }) {
  let coin!: SVGGElement, shadow!: SVGEllipseElement, back!: SVGEllipseElement, edge!: SVGRectElement;
  let face!: SVGGElement, glint!: SVGCircleElement, letter!: SVGTextElement;
  drawWhileMoving(props.progress, (t) => {
    const left = (1 - Math.min(1, t / 0.94)) ** 2.4;
    const angle = (props.tails ? Math.PI : 0) - left * Math.PI * 8;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const flat = Math.max(0.001, Math.abs(c));
    // The near face sits half the coin's thickness off its middle, the far one opposite.
    const off = (THICK / 2) * s * Math.sign(c || 1);
    back.setAttribute("cy", (-off).toFixed(2));
    back.setAttribute("ry", (RADIUS * flat).toFixed(2));
    edge.setAttribute("y", Math.min(off, -off).toFixed(2));
    edge.setAttribute("height", Math.abs(off * 2).toFixed(2));
    face.setAttribute("transform", `translate(0 ${off.toFixed(2)}) scale(1 ${flat.toFixed(4)})`);
    letter.textContent = c >= 0 ? "H" : "T";
    glint.setAttribute("opacity", (0.75 * Math.max(0, Math.cos(2 * angle - 1.1)) ** 6 * Math.min(1, left * 12)).toFixed(3));
    const height = hops(t, [[0, 0.62, 17], [0.62, 0.82, 4], [0.82, 0.92, 1]]);
    const near = 1 + height * 0.008;
    const lean = 14 * left * Math.cos(t * 9);
    coin.setAttribute("transform", `translate(32 ${(31 - height).toFixed(2)}) rotate(${lean.toFixed(2)}) scale(${near.toFixed(4)})`);
    ground(shadow, height);
  });
  return (
    <svg class="game-piece" viewBox="0 0 64 64" aria-hidden="true">
      <ellipse class="game-shadow" ref={shadow} cx="32" cy="58" />
      <g ref={coin}>
        <ellipse class="game-coin-edge" ref={back} rx={RADIUS} />
        <rect class="game-coin-edge" ref={edge} x={-RADIUS} width={RADIUS * 2} />
        <g ref={face}>
          <circle class="game-coin-face" r={RADIUS} />
          <circle class="game-coin-ring" r={RADIUS - 4} />
          <text class="game-coin-letter" ref={letter} text-anchor="middle" y="8" />
          <circle ref={glint} r={RADIUS} fill="#fff" />
        </g>
      </g>
    </svg>
  );
}
