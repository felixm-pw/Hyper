// A /roll or /flip in a chat: the die tumbles or the coin is tossed (pieces.tsx)
// while the result spins into place beside it, like the reels of a slot machine.

import { createSignal, For, onCleanup } from "solid-js";
import { EASE, reducedMotion } from "@/motion";
import type { Game } from "./games";
import { Coin, Die } from "./pieces";
import "./games.css";

const THROW_MS = 1500;
/** When each new game started. A message is redrawn once it's sent: its card
 *  then carries on instead of starting over. */
const started = new Map<string, number>();

export default function GameCard(props: { game: Game; sender: string; name: string; own: boolean; animate: boolean }) {
  const game = props.game; // never changes
  const key = `${props.sender} ${game.id}`;
  if (props.animate && !started.has(key)) started.set(key, performance.now());
  const start = reducedMotion() ? undefined : started.get(key);
  const elapsed = () => (start === undefined ? Infinity : performance.now() - start);
  const progress = () => elapsed() / THROW_MS;
  const [moving, setMoving] = createSignal(progress() < 1);
  /** It was thrown while you watched, so its result makes an entrance. */
  const live = moving();
  if (live) {
    const timer = setTimeout(() => setMoving(false), THROW_MS - elapsed());
    onCleanup(() => clearTimeout(timer));
  }

  const who = () => (props.own ? "You" : props.name);
  const label = () => game.type === "roll"
    ? `${who()} rolled ${game.result}, from ${game.min} to ${game.max}`
    : `${who()} flipped ${game.result}`;
  return (
    <div class={`game-card ${game.type}`} role="img" aria-label={label()}
      classList={{ landed: live && !moving() }}>
      {game.type === "roll" ? <Die progress={progress} /> : <Coin progress={progress} tails={game.result === "tails"} />}
      <span class="game-text">
        <small>{game.type === "roll" ? `${who()} rolled ${game.min}–${game.max}` : `${who()} flipped a coin`}</small>
        <strong>{live ? <Reels game={game} elapsed={elapsed} /> : resultText(game)}</strong>
      </span>
    </div>
  );
}

const resultText = (g: Game) => (g.type === "roll" ? String(g.result) : g.result === "heads" ? "Heads" : "Tails");

/** One reel per digit (or one for the whole word), stopping from left to right. */
function Reels(props: { game: Game; elapsed: () => number }) {
  const g = props.game;
  const seed = [...g.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7); // the same if it's redrawn
  // Top to bottom: where it stops, then what passes by before that.
  const reels = g.type === "flip"
    ? [Array.from({ length: 12 }, (_, i) => ((g.result === "heads") === (i % 2 === 0) ? "Heads" : "Tails"))]
    : [...String(g.result).padStart(String(g.max).length, " ")].map((digit, column) => [
        digit,
        ...Array.from({ length: 11 + column * 4 }, (_, i) => String((Number(digit) + (seed >>> column) % 7 + 1 + i * 3) % 10)),
      ]);
  return (
    <span class="game-reels">
      <For each={reels}>{(items, i) => <Reel items={items} duration={THROW_MS - (reels.length - 1 - i()) * 130} elapsed={props.elapsed} />}</For>
    </span>
  );
}

function Reel(props: { items: string[]; duration: number; elapsed: () => number }) {
  const run = (el: HTMLElement, frames: Keyframe[], easing?: string) => queueMicrotask(() => {
    if (!el.isConnected) return;
    el.animate(frames, { duration: props.duration, easing, fill: "both" }).currentTime = props.elapsed();
  });
  // A place the result doesn't need (the 0 in 042) closes up as the others stop.
  const spare = props.items[0] === " ";
  return (
    <span class="game-reel" ref={(el) => spare && run(el, [
      { width: "1ch", opacity: 1 }, { width: "1ch", opacity: 1, offset: 0.35, easing: EASE.inOut }, { width: "0", opacity: 0, offset: 0.8 }, { width: "0", opacity: 0 },
    ])}>
      <span class="game-strip" ref={(el) => {
        run(el, [{ transform: `translateY(${(-100 * (props.items.length - 1)) / props.items.length}%)` }, { transform: "none" }], EASE.outQuint);
        run(el, [{ filter: "blur(1.6px)" }, { filter: "blur(1.2px)", offset: 0.2 }, { filter: "blur(0)", offset: 0.55 }, { filter: "blur(0)" }]);
      }}>
        <For each={props.items}>{(item) => <span>{item}</span>}</For>
      </span>
    </span>
  );
}
