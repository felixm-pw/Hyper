// Listen Together: a button in the chat's header, the pane it opens (built
// like the chat settings), and a small player at the bottom of the sidebar
// while you're listening. The session is in listening.ts, the video in
// ListenPlayer.tsx.

import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import { createPanelMotion } from "@/motion";
import { errorText } from "@/utils/errorText";
import { onClickOutside } from "@/utils/clickOutside";
import { blocked, duration, videoSlot } from "./ListenPlayer";
import {
  addLink, changeVolume, closePane, error, join, joinedIn, leave, level, look, mine, paneGone, paneOpen, paneShown,
  person, place, playNext, setError, toggleMuted, togglePane, togglePlaying,
} from "./listening";
import { lookUp, meta, thumbnail } from "./youtube";
import type { Song } from "./sync";
import "./listen.css";

const clock = (s: number) => {
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, String(Math.floor(s % 60)).padStart(2, "0")];
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
const title = (song: Song) => meta(song.video)?.title || "YouTube video";
const artist = (song: Song) => meta(song.video)?.artist ?? "";
/** "You, Mira and Theo" */
const names = (roomId: string, ids: string[]) => {
  const all = ids.map((id) => person(roomId, id).name!);
  return all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};

/** The music button in a chat's header: lit while someone's listening there. */
export function ListenButton(props: { roomId: string; name: string; onPress?: () => void }) {
  const listeners = () => look(props.roomId).listeners;
  const label = () => listeners().length
    ? `Listen together: ${names(props.roomId, listeners())} listening`
    : "Listen together";
  return (
    <button class="icon glass" classList={{ "listen-live": listeners().length > 0 }}
      title={label()} aria-label={label()} data-listen-toggle aria-pressed={paneOpen()}
      onClick={() => { props.onPress?.(); togglePane({ id: props.roomId, name: props.name }); }}>
      <Icon name="music" />
    </button>
  );
}

/** Where the pane goes. Two of these exist (in the chat, and over other pages): one shows at a time. */
export const ListenPaneHost = () => <Show when={paneShown()}><ListenPane open={paneOpen()} onGone={paneGone} /></Show>;

function ListenPane(props: { open: boolean; onGone: () => void }) {
  let panel!: HTMLDivElement;
  createPanelMotion(() => panel, props);
  // The page changed under it while it was sliding away: don't slide back in.
  onMount(() => { if (!props.open) props.onGone(); });
  const close = () => props.open && closePane();
  onClickOutside(() => [panel], close, "[data-listen-toggle], .listen-player");
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) close();
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  const room = () => place().id;
  const joined = () => joinedIn()?.id === room();
  const session = () => look(room());
  const song = () => session().play?.song;
  const queue = rows(() => session().queue);

  const [link, setLink] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [more, setMore] = createSignal<string>();
  async function add(text = link().trim()) {
    if (!text || busy()) return;
    setBusy(true);
    setError("");
    setMore(undefined);
    try {
      setMore((await addLink(text)).more);
      setLink("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="media-panel listen-pane" ref={panel} role="dialog" aria-label="Listen together">
      <div class="media-head room-settings-head">
        <span class="media-title">Listen together</span>
      </div>
      {/* doesn't scroll: the video floats over it */}
      <section class="listen-now">
        <Show when={song()} fallback={
          <div class="listen-art listen-idle">
            <Icon name="music" />
            <span>{joined() ? "Nothing playing. Add a song below." : "Nothing playing."}</span>
          </div>
        }>
          {(song) => (
            <>
              <Show when={joined() && props.open} fallback={<div class="listen-art"><Thumb song={song()} /></div>}>
                <div class="listen-art" ref={videoSlot} />
              </Show>
              <strong class="listen-title" title={title(song())}>{title(song())}</strong>
              <span class="listen-artist">{artist(song())}</span>
              <Show when={joined()}>
                <Progress />
                <div class="listen-controls">
                  <PlayButton /><NextButton /><Volume />
                </div>
              </Show>
            </>
          )}
        </Show>
        <Show when={joined() || session().listeners.length}>
          <div class="listen-people">
            <span class="listen-faces" aria-hidden="true">
              <For each={session().listeners.slice(0, 6)}>{(id) => (
                <Show when={person(room(), id).avatar} fallback={<span>{person(room(), id).name![0]?.toUpperCase()}</span>}>
                  {(src) => <img src={src()} alt="" draggable={false} />}
                </Show>
              )}</For>
            </span>
            <span class="muted">
              {names(room(), session().listeners)} {session().listeners.length === 1 && !joined() ? "is" : "are"} listening
            </span>
            <Show when={joined()}>
              <button class="danger listen-leave" onClick={leave}><Icon name="logout" /> Leave</button>
            </Show>
          </div>
        </Show>
        <Show when={!joined()}>
          <button class="primary listen-join" onClick={() => join()}>
            <Icon name="headphone" /> {joinedIn() ? "Switch to this chat" : session().live ? "Join" : "Start listening"}
          </button>
        </Show>
        <Show when={joined() && blocked()}><p class="muted listen-note">Press play on the video to start it.</p></Show>
        <Show when={error()}><p class="error listen-note" role="alert">{error()}</p></Show>
      </section>

      <div class="room-settings-body listen-queue">
        <h3>Up next<Show when={session().queue.length}> ({session().queue.length})</Show></h3>
        <Show when={joined()}>
          <form class="seventv-bar" onSubmit={(e) => { e.preventDefault(); void add(); }}>
            <input aria-label="YouTube link" placeholder="Paste a YouTube song or playlist link"
              spellcheck={false} autocomplete="off" value={link()} onInput={(e) => setLink(e.currentTarget.value)} />
            <button type="submit" disabled={!link().trim() || busy()}>{busy() ? "Adding…" : "Add"}</button>
          </form>
          <Show when={more()}>
            {(list) => (
              <button class="link listen-more" disabled={busy()}
                onClick={() => void add(`https://www.youtube.com/playlist?list=${list()}`)}>
                Add the whole playlist too
              </button>
            )}
          </Show>
        </Show>
        <For each={queue()} fallback={<p class="muted listen-empty">The queue is empty.</p>}>
          {(song) => (
            <div class="listen-row" ref={(el) => whenSeen(el, song)}>
              <button class="listen-row-art" disabled={!joined()} title="Play now" aria-label={`Play ${title(song)} now`}
                onClick={() => mine()?.start(song.id)}>
                <img src={thumbnail(song.video)} alt="" loading="lazy" draggable={false} />
                <Icon name="play" />
              </button>
              <span class="listen-row-text">
                <span title={title(song)}>{title(song)}</span>
                <small>{artist(song) && `${artist(song)} · `}added by {person(room(), song.by).name!.replace(/^You$/, "you")}</small>
              </span>
              <Show when={joined()}>
                <button class="icon small listen-row-remove" title="Remove" aria-label={`Remove ${title(song)}`}
                  onClick={() => mine()?.remove(song.id)}><Icon name="close" /></button>
              </Show>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

/** The same objects for the same songs, so rows stay put when the queue changes. */
function rows(queue: () => Song[]) {
  const known = new Map<string, Song>();
  return () => queue().map((s) => {
    if (!known.has(s.id)) known.set(s.id, s);
    return known.get(s.id)!;
  });
}
/** Titles are only looked up for songs you scroll to. */
function whenSeen(el: HTMLElement, song: Song) {
  const watcher = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    watcher.disconnect();
    void lookUp(song.video);
  }, { rootMargin: "200px" });
  watcher.observe(el);
  onCleanup(() => watcher.disconnect());
}

function Thumb(props: { song: Song }) {
  createEffect(() => void lookUp(props.song.video));
  return <img src={thumbnail(props.song.video)} alt="" draggable={false} />;
}

/** At the bottom of the sidebar while you're listening, like the voice bar. */
export function ListenBar() {
  return (
    <Show when={joinedIn()}>
      {(at) => {
        const song = () => look(at().id).play?.song;
        createEffect(() => { const s = song(); if (s) void lookUp(s.video); });
        return (
          <div class="voice-status listen-bar" data-listen-toggle>
            <div class="listen-bar-top">
              <button class="listen-bar-song" title="Open Listen together" onClick={() => togglePane(at())}>
                <Show when={song()} fallback={<span class="listen-bar-none"><Icon name="music" /></span>}>
                  {(song) => <Thumb song={song()} />}
                </Show>
                <span class="listen-row-text">
                  <span>{song() ? title(song()!) : "Nothing playing"}</span>
                  <small>{song() && blocked() ? "Open this and press play" : song() ? artist(song()!) : "Add a song"}</small>
                </span>
              </button>
              <PlayButton /><NextButton />
            </div>
            <Volume />
          </div>
        );
      }}
    </Show>
  );
}

function Progress() {
  const read = () => Math.min(mine()?.position() ?? 0, duration() || Infinity);
  const [now, setNow] = createSignal(read());
  const [held, setHeld] = createSignal<number>();
  const timer = setInterval(() => setNow(read()), 250);
  onCleanup(() => clearInterval(timer));
  createEffect(() => { look(joinedIn()?.id); setNow(read()); });
  const at = () => held() ?? now();
  return (
    <div class="listen-progress">
      <span>{clock(at())}</span>
      <input type="range" class="listen-range" aria-label="Position" min="0" max={duration() || 1} step="1"
        disabled={!duration()} value={at()} style={{ "--fill": `${duration() ? (at() / duration()) * 100 : 0}%` }}
        onInput={(e) => setHeld(e.currentTarget.valueAsNumber)}
        onChange={(e) => {
          const s = mine();
          s?.set(!!s.playing()?.playing, e.currentTarget.valueAsNumber);
          setHeld(undefined);
        }} />
      <span>{duration() ? clock(duration()) : "–:––"}</span>
    </div>
  );
}
const playing = () => look(joinedIn()?.id).play;
const PlayButton = () => (
  <button class="icon listen-play" disabled={!playing()?.song} onClick={togglePlaying}
    title={playing()?.playing ? "Pause for everyone" : "Play for everyone"} aria-label={playing()?.playing ? "Pause" : "Play"}>
    <Icon name={playing()?.playing ? "pause" : "play"} />
  </button>
);
const NextButton = () => (
  <button class="icon" disabled={!look(joinedIn()?.id).queue.length} onClick={playNext} title="Next song for everyone" aria-label="Next song">
    <Icon name="skipNext" />
  </button>
);
const Volume = () => (
  <div class="listen-volume">
    <button class="icon small" title={level() ? "Mute, just for you" : "Unmute"} aria-label={level() ? "Mute" : "Unmute"} onClick={toggleMuted}>
      <Icon name={level() ? "volume" : "volumeMute"} />
    </button>
    <input type="range" class="listen-range" aria-label="Your volume" title="Your volume" min="0" max="1" step="0.01"
      value={level()} style={{ "--fill": `${level() * 100}%` }} onInput={(e) => changeVolume(e.currentTarget.valueAsNumber)} />
  </div>
);
