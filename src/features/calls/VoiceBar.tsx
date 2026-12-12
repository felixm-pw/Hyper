// The voice-note bar that takes the message box's place.
//
// Recording: a red mic (which slides across from the record button as the
// bar appears), the time, and a live waveform scrolling in from the right.
// Review: the mic becomes a play/pause button and the waveform shows the
// whole clip, filling in as it plays (click it to jump).

import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import { duration as motionDuration, EASE, reducedMotion } from "@/motion";
import type { createVoiceRecorder } from "@/features/chat/composer/voiceRecorder";
import { routeOutput } from "@/features/calls/audio";

const BAR = 3;
const GAP = 2;
/** The shortest a bar gets, as a share of the height. */
const FLOOR = 0.14;

export default function VoiceBar(props: {
  voice: ReturnType<typeof createVoiceRecorder>;
  /** The record button, which the mic slides across from. */
  from?: HTMLElement;
  leaving: boolean;
}) {
  let lead!: HTMLElement;
  let wave!: HTMLDivElement;
  const [fit, setFit] = createSignal(40); // bars that fit across
  const resize = new ResizeObserver(() => setFit(Math.max(8, Math.floor((wave.clientWidth + GAP) / (BAR + GAP)))));
  onCleanup(() => resize.disconnect());

  onMount(() => {
    resize.observe(wave);
    if (reducedMotion() || !props.from) return;
    const a = props.from.getBoundingClientRect();
    const b = lead.getBoundingClientRect();
    lead.animate(
      [{ transform: `translateX(${a.left + a.width / 2 - (b.left + b.width / 2)}px)` }, { transform: "none" }],
      { duration: motionDuration.voice, easing: EASE.outQuint },
    );
  });

  // Playback of the clip under review.
  const player = new Audio();
  routeOutput(player);
  const [playing, setPlaying] = createSignal(false);
  const [at, setAt] = createSignal(0);
  player.onplay = () => setPlaying(true);
  player.onpause = () => setPlaying(false);
  player.onended = () => {
    setPlaying(false);
    setAt(0);
  };
  let raf = 0;
  const tick = () => {
    setAt(player.currentTime);
    if (!player.paused) raf = requestAnimationFrame(tick);
  };
  player.addEventListener("play", () => (raf = requestAnimationFrame(tick)));
  createEffect(
    on(props.voice.clip, (c) => {
      player.pause();
      setAt(0);
      if (c) player.src = c.url;
    }),
  );
  onCleanup(() => {
    cancelAnimationFrame(raf);
    player.pause();
    player.removeAttribute("src");
  });
  const duration = () => props.voice.clip()?.duration ?? 0;

  function seek(e: MouseEvent) {
    if (!duration()) return;
    const r = wave.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration();
    player.currentTime = t;
    setAt(t);
  }

  // Recording: the newest samples, right-aligned. Review: the whole clip
  // squeezed (or stretched) to fit.
  const bars = createMemo(() => {
    const all = props.voice.levels();
    const n = fit();
    if (props.voice.stage() !== "review") return all.slice(-n);
    if (!all.length) return [];
    return Array.from({ length: n }, (_, i) => {
      const from = Math.floor((i * all.length) / n);
      const to = Math.max(from + 1, Math.floor(((i + 1) * all.length) / n));
      const part = all.slice(from, to); // averaged, so the shape survives squeezing
      return part.reduce((x, y) => x + y, 0) / part.length;
    });
  });
  const played = () => (duration() ? at() / duration() : 0);

  const review = () => props.voice.stage() === "review";
  return (
    <div class="voice-bar" classList={{ review: review(), leaving: props.leaving }} role="group" aria-label="Voice note">
      <Show
        when={review()}
        fallback={
          <span class="voice-lead recording" ref={(e) => (lead = e)} aria-hidden="true">
            <Icon name="mic" />
          </span>
        }
      >
        <button
          class="voice-lead"
          ref={(e) => (lead = e)}
          title={playing() ? "Pause" : "Listen back"}
          onClick={() => (playing() ? player.pause() : player.play().catch(() => {}))}
        >
          <Icon name={playing() ? "pause" : "play"} />
        </button>
      </Show>
      <div
        class="voice-wave"
        ref={wave}
        classList={{ live: !review() }}
        onClick={(e) => review() && seek(e)}
        aria-hidden="true"
      >
        <For each={bars()}>
          {(level, i) => (
            <span
              class="voice-wave-bar"
              classList={{ played: review() && (i() + 0.5) / bars().length <= played() }}
              style={{ height: `${(FLOOR + (1 - FLOOR) * level) * 100}%` }}
            />
          )}
        </For>
      </div>
      <span class="voice-time">
        {review() ? formatTime(playing() || at() > 0 ? at() : duration()) : formatTime(props.voice.elapsed())}
      </span>
    </div>
  );
}

/** 7.4 → "0:07". */
function formatTime(seconds: number) {
  const s = Math.floor(Math.max(0, seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
