// The YouTube video, kept in line with the session. There's one, for as long
// as you're listening. It shows in the pane; with the pane closed it plays on
// out of sight. A frame reloads if it's moved in the page or taken out, so it
// floats over its place in the pane instead of being in it.
//
// Only the picture shows. YouTube's title and buttons sit at the edges of its
// frame, so the frame is taller than the box that crops it (listen.css), and the
// thumbnail covers it until it's playing and the button in the middle has faded.

import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { joinedIn, level, look, mine, setError } from "./listening";
import { embed, PLAYER, thumbnail, type PlayerInfo } from "./youtube";

const [slots, setSlots] = createSignal<HTMLElement[]>([]);
/** `ref` for an element the video should cover. The newest one gets it. */
export function videoSlot(el: HTMLElement) {
  setSlots((all) => [...all, el]);
  onCleanup(() => setSlots((all) => all.filter((x) => x !== el)));
}

const [duration, setDuration] = createSignal(0);
const [blocked, setBlocked] = createSignal(false);
/** There's a moving picture to show, not YouTube's paused or loading screen. */
const [showing, setShowing] = createSignal(false);
/** The song's length, once the player knows it. */
export { duration };
/** The browser wouldn't start it by itself: it needs a click on the video. */
export { blocked };

/** Off by more than this (seconds): jump to where everyone else is. */
const DRIFT = 0.8;
/** YouTube shows a pause button for 4 seconds after starting or jumping. */
const BUTTON_MS = 4300;

export function ListenPlayer() {
  return <Show when={joinedIn() && look(joinedIn()!.id).play?.song}><Player /></Show>;
}

function drive(iframe: HTMLIFrameElement) {
  let state: number = PLAYER.unstarted;
  /** The last of playing or paused: there's usually some buffering in between. */
  let settled: number = PLAYER.unstarted;
  /** When we last loaded or jumped, which can start the video by itself. */
  let movedAt = Date.now();
  let time = 0;
  let timeAt = 0;
  let commandAt = 0;
  let loadedAt = Date.now();
  let failures = 0;
  /** Since when it should have been playing but hasn't. */
  let stuckSince: number | undefined;
  let pressed: number | undefined;
  let reveal: number | undefined;
  const cover = () => {
    clearTimeout(reveal);
    setShowing(false);
  };
  const play = () => mine()?.playing();
  let song = play()!.song!; // what the player has loaded

  const command = (func: string, ...args: unknown[]) => {
    commandAt = Date.now();
    if (func !== "pauseVideo") movedAt = commandAt;
    player.command(func, ...args);
  };
  const here = () => time + (state === PLAYER.playing ? Date.now() / 1000 - timeAt : 0);

  /** Bring the player in line with the session. */
  function follow() {
    const want = play();
    // `pressed`: you may just have pressed play or pause on the video. Don't undo it.
    if (!want?.song || !player.ready() || pressed) return;
    const target = mine()!.position();
    const since = Date.now() - commandAt;
    if (want.song.id !== song.id) {
      song = want.song;
      state = settled = PLAYER.unstarted;
      loadedAt = Date.now();
      stuckSince = undefined;
      setDuration(0);
      cover();
      command(want.playing ? "loadVideoById" : "cueVideoById", song.video, target);
      return;
    }
    if (want.playing) {
      if (state === PLAYER.playing) {
        if (Math.abs(here() - target) > DRIFT && since > 4000) command("seekTo", target, true);
      } else if (state !== PLAYER.buffering && state !== PLAYER.ended && since > 2000) {
        command("seekTo", target, true);
        command("playVideo");
      }
    } else if (state === PLAYER.playing) {
      if (since > 500) command("pauseVideo");
    } else if (state === PLAYER.paused && Math.abs(time - target) > 0.3 && since > 1500) command("seekTo", target, true);
    if (!want.playing || state === PLAYER.playing) stuckSince = undefined;
    else stuckSince ??= Date.now();
    setBlocked(!!stuckSince && state !== PLAYER.buffering && Date.now() - stuckSince > 6000);
  }

  function info(i: PlayerInfo) {
    if (i.videoData?.video_id && i.videoData.video_id !== song.video) return; // still the last one
    if (i.duration) setDuration(i.duration);
    if (typeof i.currentTime === "number") {
      time = i.currentTime;
      timeAt = i.currentTimeLastUpdated_ ?? Date.now() / 1000;
    }
    if (typeof i.playerState !== "number" || i.playerState === state) return;
    state = i.playerState;
    const before = settled;
    if (state === PLAYER.playing || state === PLAYER.paused) settled = state;
    clearTimeout(pressed);
    pressed = undefined;
    cover();
    if (state === PLAYER.playing) {
      reveal = window.setTimeout(() => setShowing(true), BUTTON_MS);
      player.command("unloadModule", "captions"); // it can turn them on by itself
      failures = 0;
      setBlocked(false);
    }
    if (state === PLAYER.ended) {
      if (Date.now() - loadedAt > 1500) mine()?.next(song.id);
    } else if (
      (before === PLAYER.playing && state === PLAYER.paused) || (before === PLAYER.paused && state === PLAYER.playing)
    ) {
      // Not something we asked for: you pressed it on the video (or your
      // keyboard's media keys did). That goes for everyone, like the buttons.
      const [now, at, id] = [state, Date.now(), song.id];
      if (at - commandAt > 1500 && (now === PLAYER.paused || at - movedAt > 8000)) pressed = window.setTimeout(() => {
        pressed = undefined;
        const s = mine();
        if (state === now && commandAt < at && s?.playing()?.song?.id === id && s.playing()!.playing !== (now === PLAYER.playing))
          s.set(now === PLAYER.playing, here());
        else follow();
      }, 400);
    }
  }

  function failed(code: number) {
    // 5 and 153 are about this player, not the song.
    if (code === 5 || code === 153) return void setError(`YouTube couldn't play this here (error ${code}).`);
    if (++failures >= 5) {
      setError("YouTube isn't playing any of these. Paused.");
      failures = 0;
      return mine()?.set(false);
    }
    const note = "Skipped a song that can't be played outside YouTube.";
    setError(note);
    setTimeout(() => setError((e) => (e === note ? "" : e)), 8000);
    mine()?.next(song.id);
  }

  const start = Math.floor(mine()!.position());
  const player = embed(iframe, `${song.video}?controls=0&fs=0&disablekb=1&iv_load_policy=3&start=${start}${play()!.playing ? "&autoplay=1" : ""}`, {
    ready() {
      player.command("unMute");
      player.command("setVolume", Math.round(level() * 100));
      commandAt = Date.now() - 1000;
      follow();
    },
    info,
    error: failed,
  });
  createEffect(on(() => look(joinedIn()?.id).play, follow, { defer: true }));
  createEffect(on(level, (v) => player.command("setVolume", Math.round(v * 100)), { defer: true }));
  const timer = setInterval(follow, 1000);
  onCleanup(() => {
    clearInterval(timer);
    clearTimeout(pressed);
    player.close();
    setDuration(0);
    setBlocked(false);
    cover();
  });
}

function Player() {
  let box!: HTMLDivElement;
  // Stay over the slot: every frame while it's moving, else a look now and then.
  let frame = 0;
  let idle: number | undefined;
  let last = "";
  let still = 0;
  function place() {
    const slot = slots().at(-1);
    const r = slot?.getBoundingClientRect();
    const css = r?.width ? `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px` : "visibility:hidden;left:0;bottom:0;width:200px;height:200px";
    if (css !== last) {
      box.style.cssText = last = css;
      still = 0;
    }
    clearTimeout(idle);
    cancelAnimationFrame(frame);
    if (++still < 30) frame = requestAnimationFrame(place);
    else idle = window.setTimeout(place, 150);
  }
  createEffect(on(slots, () => {
    still = 0;
    place();
  }));
  window.addEventListener("resize", place);
  onCleanup(() => {
    clearTimeout(idle);
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", place);
  });

  return (
    // Just a picture: it can't be clicked. Except when blocked: the browser wants
    // a click on YouTube's own play button, so show all of it until then.
    <div class="listen-player" classList={{ blocked: blocked() }} ref={box}>
      <iframe ref={drive} title="YouTube player" tabindex={blocked() ? 0 : -1} />
      <img classList={{ gone: showing() || blocked() }} src={thumbnail(look(joinedIn()!.id).play!.song!.video)} alt="" draggable={false} />
    </div>
  );
}
