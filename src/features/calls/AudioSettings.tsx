// Settings → Audio: which output and microphone, how loud the mic is, and how loud calls
// play. Settings → Notifications (NotificationSettings below): how loud the
// ringtone, calling tone and new-message sound play. Values live in audio.ts (localStorage) and apply
// live, also to a call in progress.

import { createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { cameraDevice, listCameras, openCamera, setCameraDevice, stopStream } from "@/features/calls/video";
import {
  callVolume,
  canPickSpeaker,
  listMics,
  listSpeakers,
  messageVolume,
  micDevice,
  micGain,
  openMic,
  playMessageSound,
  ringbackVolume,
  ringVolume,
  setCallVolume,
  setMessageVolume,
  setMicDevice,
  setMicGain,
  setRingbackVolume,
  setRingVolume,
  forgetMySounds,
  hearMic,
  messageSound,
  ringbackSound,
  ringSound,
  setMessageSound,
  setRingbackSound,
  setRingSound,
  setSpeakerDevice,
  speakerDevice,
  type Mic,
} from "@/features/calls/audio";
import {
  autoLevel, echoCancel, noiseMode, sensitivity, setAutoLevel, setEchoCancel, setNoiseMode, setSensitivity, strongProblem,
  type GateLevel, type NoiseMode,
} from "@/features/calls/voiceFilter";
import { api, system } from "@/platform";
import { phone } from "@/app/phone";
import PushSetting from "@/features/notifications/PushSetting";
import Icon from "@/components/icons/Icon";
import { setSystemNotify, systemNotifyPref } from "@/features/notifications/systemNotify";
import { listSounds, type Sound } from "@/features/notifications/sounds";
import { previewing, previewSound, stopPreview, type PreviewKind } from "@/features/calls/ringer";

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="settings-section">
      <h3>{props.title}</h3>
      {props.children}
    </section>
  );
}

/** A labelled volume slider. `max` is the top of the range (1 = 100%). */
function Volume(props: {
  label: string;
  hint?: string;
  value: number;
  max?: number;
  onInput: (v: number) => void;
  /** Play a sample when the slider is let go. */
  onPreview?: (v: number) => void;
  /** The sample is playing: the play button becomes a stop button. */
  playing?: boolean;
  onStop?: () => void;
  /** More for the same sound, under the slider (the new-message sound picker). */
  children?: JSX.Element;
}) {
  const max = () => props.max ?? 1;
  const pct = () => Math.round(props.value * 100);
  return (
    <label class="settings-field settings-volume">
      <span class="settings-volume-head">
        <span>{props.label}</span>
        <span class="settings-volume-value">{pct() === 0 ? "Off" : `${pct()}%`}</span>
      </span>
      <Show when={props.hint}>
        <span class="settings-item-hint">{props.hint}</span>
      </Show>
      <span class="settings-volume-row">
        <input
          type="range"
          min={0}
          max={max() * 100}
          step={1}
          value={pct()}
          style={{ "--fill": `${(props.value / max()) * 100}%` }}
          onInput={(e) => props.onInput(Number(e.currentTarget.value) / 100)}
          onChange={(e) => props.onPreview?.(Number(e.currentTarget.value) / 100)}
        />
        <Show when={props.onPreview}>
          <button
            class="icon small"
            title={props.playing ? "Stop" : "Play a sample"}
            aria-label={props.playing ? "Stop" : "Play a sample"}
            onClick={(e) => {
              e.preventDefault();
              if (props.playing) props.onStop?.();
              else props.onPreview!(props.value);
            }}
          >
            <Icon name={props.playing ? "stop" : "play"} />
          </button>
        </Show>
      </span>
      {props.children}
    </label>
  );
}

const NOISE: { mode: NoiseMode; label: string; hint: string }[] = [
  { mode: "strong", label: "Strong", hint: "Removes typing, fans and other noise with AI, on this computer." },
  { mode: "standard", label: "Standard", hint: "Built in and light. Quiets steady noise like a fan." },
  { mode: "off", label: "Off", hint: "For music, or if another app already cleans up your voice." },
];
/** The sensitivity slider and its meter run from here to 0 dB. */
const QUIETEST = -80;

export default function AudioSettings() {
  const [mics, setMics] = createSignal<{ id: string; label: string }[]>([]);
  const [speakers, setSpeakers] = createSignal<{ id: string; label: string }[]>([]);
  const [cameras, setCameras] = createSignal<{ id: string; label: string }[]>([]);
  const refresh = () =>
    Promise.all([
      listMics().then(setMics).catch(() => setMics([])),
      listCameras().then(setCameras).catch(() => setCameras([])),
      listSpeakers().then(setSpeakers).catch(() => setSpeakers([])),
    ]);
  onMount(() => {
    void refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
  });
  onCleanup(() => navigator.mediaDevices?.removeEventListener("devicechange", refresh));

  // Mic test: open the chosen mic and show its level (after the volume).
  const [testing, setTesting] = createSignal(false);
  const [level, setLevel] = createSignal(0);
  /** What the voice gate hears: before it decides whether to let it through. */
  const [heard, setHeard] = createSignal<GateLevel | null>(null);
  const [hearing, setHearing] = createSignal(false);
  const listenBack = (on: boolean) => {
    if (mic && on !== hearing()) hearMic(mic, on);
    setHearing(on && !!mic);
  };
  const [testError, setTestError] = createSignal<string | null>(null);
  let mic: Mic | null = null;
  let frame = 0;

  function stopTest() {
    cancelAnimationFrame(frame);
    mic?.stop();
    mic = null;
    setLevel(0);
    setHeard(null);
    setHearing(false);
    setTesting(false);
  }

  async function startTest() {
    stopTest();
    setTestError(null);
    try {
      mic = await openMic();
    } catch (e) {
      setTestError(`Microphone unavailable: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    setTesting(true);
    mic.onLevel(setHeard);
    void refresh(); // names show once access is granted
    const analyser = mic.context.createAnalyser();
    analyser.fftSize = 1024;
    mic.output.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const tick = () => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const now = Math.min(1, Math.sqrt(sum / buf.length) * 5) ** 0.7;
      // rise fast, fall slowly, like a VU meter
      setLevel((l) => (now > l ? now : l * 0.9 + now * 0.1));
      frame = requestAnimationFrame(tick);
    };
    tick();
  }
  onCleanup(stopTest);

  // Camera preview: see yourself as others will (mirrored, like a mirror).
  const [preview, setPreview] = createSignal<MediaStream | null>(null);
  const [cameraError, setCameraError] = createSignal<string | null>(null);
  const stopPreview = () => {
    stopStream(preview());
    setPreview(null);
  };
  async function startPreview() {
    stopPreview();
    setCameraError(null);
    try {
      setPreview(await openCamera());
      void refresh(); // names show once access is granted
    } catch (e) {
      setCameraError(`Camera unavailable: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  onCleanup(stopPreview);
  const chooseCamera = (id: string) => {
    setCameraDevice(id);
    if (preview()) void startPreview();
  };

  const chooseMic = (id: string) => {
    setMicDevice(id);
    if (testing()) void startTest(); // listen to the new one
  };

  return (
    <>
      <Section title="Output">
        <label class="settings-field">
          <span class="settings-volume-head">
            <span>Output device</span>
            <button type="button" onClick={(e) => { e.preventDefault(); playMessageSound(0.6); }}>Play test sound</button>
          </span>
          <select value={speakerDevice()} disabled={!canPickSpeaker} onChange={(e) => setSpeakerDevice(e.currentTarget.value)}>
            <option value="">System default</option>
            <For each={speakers()}>{(s) => <option value={s.id} selected={s.id === speakerDevice()}>{s.label}</option>}</For>
          </select>
          <Show when={!canPickSpeaker}>
            <span class="settings-item-hint">This system plays everything through its default output; change it in your sound settings.</span>
          </Show>
        </label>
      </Section>

      <Section title="Microphone">
        <label class="settings-field">
          <span>Input device</span>
          <select value={micDevice()} onChange={(e) => chooseMic(e.currentTarget.value)}>
            <option value="">System default</option>
            <For each={mics()}>{(m) => <option value={m.id}>{m.label}</option>}</For>
          </select>
        </label>
        <Volume
          label="Microphone volume"
          hint="How loud you are in calls and voice messages."
          value={micGain()}
          max={2}
          onInput={setMicGain}
        />
        <div class="settings-field settings-mic-test">
          <span class="settings-volume-head">
            <span>Test your microphone</span>
            <button onClick={() => (testing() ? stopTest() : void startTest())}>
              {testing() ? "Stop" : "Start test"}
            </button>
          </span>
          <span class="settings-item-hint">
            <Show when={testError()} fallback="Speak and watch the bar; it moves with the volume above.">
              {testError()}
            </Show>
          </span>
          <span class="mic-meter" classList={{ live: testing() }}>
            <span style={{ transform: `scaleX(${level()})` }} />
          </span>
          <Show when={testing()}>
            <label class="settings-check">
              <input type="checkbox" checked={hearing()} onChange={(e) => listenBack(e.currentTarget.checked)} />
              <span>Hear yourself, as others will (use headphones)</span>
            </label>
          </Show>
        </div>
      </Section>

      <Section title="Voice clean-up">
        <div class="settings-field">
          <span>Noise suppression</span>
          <div class="settings-choice noise-choice" role="radiogroup" aria-label="Noise suppression">
            <For each={NOISE}>
              {(n) => (
                <label class="settings-choice-option" classList={{ on: noiseMode() === n.mode }}>
                  <input type="radio" name="noise" checked={noiseMode() === n.mode} onChange={() => setNoiseMode(n.mode)} />
                  <strong>{n.label}</strong>
                  <span class="settings-item-hint">{n.hint}</span>
                </label>
              )}
            </For>
          </div>
          <Show when={noiseMode() === "strong" && strongProblem()}>
            <span class="settings-item-hint error" role="status">{strongProblem()} Pick Strong again to retry.</span>
          </Show>
        </div>
        <label class="settings-toggle">
          <span>
            <span>Set voice sensitivity for me</span>
            <span class="settings-item-hint">Only sends sound while you&apos;re talking, going by how loud you usually are.</span>
          </span>
          <input type="checkbox" role="switch" checked={sensitivity() === "auto"}
            onChange={(e) => setSensitivity(e.currentTarget.checked ? "auto" : -50)} />
        </label>
        <Show when={sensitivity() !== "auto"}>
          <label class="settings-field settings-volume">
            <span class="settings-volume-head">
              <span>Voice sensitivity</span>
              <span class="settings-volume-value">{sensitivity()} dB</span>
            </span>
            <span class="settings-item-hint">
              Anything left of the handle isn&apos;t sent. {testing() ? "Talk, and put it just under where the bar goes." : "Start the microphone test above to see your level here."}
            </span>
            <span class="settings-volume-row">
              <input type="range" class="gate-range" classList={{ open: heard()?.open }} min={QUIETEST} max={0} step={1} value={sensitivity()}
                style={{ "--level": `${heard() ? Math.max(0, 100 - (heard()!.level / QUIETEST) * 100) : 0}%` }}
                onInput={(e) => setSensitivity(e.currentTarget.valueAsNumber)} />
            </span>
          </label>
        </Show>
        <label class="settings-toggle">
          <span>
            <span>Remove echo</span>
            <span class="settings-item-hint">Keeps your speakers out of your microphone. Turn it on if you use speakers, not headphones.</span>
          </span>
          <input type="checkbox" role="switch" checked={echoCancel()} onChange={(e) => setEchoCancel(e.currentTarget.checked)} />
        </label>
        <label class="settings-toggle">
          <span>
            <span>Even out my volume</span>
            <span class="settings-item-hint">Turns you up when you&apos;re quiet and down when you&apos;re loud.</span>
          </span>
          <input type="checkbox" role="switch" checked={autoLevel()} onChange={(e) => setAutoLevel(e.currentTarget.checked)} />
        </label>
      </Section>

      <Section title="Camera">
        <label class="settings-field">
          <span>Camera</span>
          <select onChange={(e) => chooseCamera(e.currentTarget.value)}>
            <option value="" selected={!cameraDevice()}>System default</option>
            <For each={cameras()}>{(c) => <option value={c.id} selected={c.id === cameraDevice()}>{c.label}</option>}</For>
          </select>
        </label>
        <div class="settings-field">
          <span class="settings-volume-head">
            <span>Preview</span>
            <button onClick={() => (preview() ? stopPreview() : void startPreview())}>
              {preview() ? "Stop" : "Check camera"}
            </button>
          </span>
          <span class="settings-item-hint">
            <Show when={cameraError()} fallback="Sent at up to 1920×1080, 30 frames a second.">
              {cameraError()}
            </Show>
          </span>
          <Show when={preview()}>
            {(s) => <video class="camera-preview" autoplay playsinline muted ref={(el) => (el.srcObject = s())} />}
          </Show>
        </div>
      </Section>

      <Section title="Calls">
        <Volume label="Call volume" hint="How loud the people you're calling are." value={callVolume()} onInput={setCallVolume} />
      </Section>
    </>
  );
}

/** Settings → Notifications. */
export function NotificationSettings() {
  // Re-read your Sounds folder when you come back to Hyper (after adding a file).
  const [messageSounds, setMessageSounds] = createSignal<Sound[]>([]);
  const [ringSounds, setRingSounds] = createSignal<Sound[]>([]);
  const refresh = () => {
    forgetMySounds();
    void listSounds("message").then(setMessageSounds);
    void listSounds("ring").then(setRingSounds);
  };
  onMount(() => {
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("sounds-changed", refresh);
  });
  onCleanup(() => {
    window.removeEventListener("focus", refresh);
    window.removeEventListener("sounds-changed", refresh);
    stopPreview();
  });
  /** A test sound's play/stop button. */
  const test = (kind: PreviewKind) => ({
    onPreview: (v: number) => previewSound(kind, v),
    playing: previewing() === kind,
    onStop: stopPreview,
  });

  return (
    <>
      <Show when={!(phone() && system.push)} fallback={<Section title="Notifications"><PushSetting /></Section>}>
      <Section title="System notifications">
        <label class="settings-toggle">
          <span>
            <span>Show notifications</span>
            <span class="settings-item-hint">
              Pop up a notification for new messages and incoming calls when Hyper isn&apos;t the window in front.
              Muted chats stay quiet.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={systemNotifyPref()}
            onChange={(e) => setSystemNotify(e.currentTarget.checked)}
          />
        </label>
      </Section>
      </Show>
      <Section title="Sounds">
        <Volume
          label="Ringtone"
          hint="When someone calls you."
          value={ringVolume()}
          onInput={setRingVolume}
          {...test("in")}
        >
          <SoundPicker
            label="Ringtone sound"
            sounds={ringSounds()}
            value={ringSound()}
            onPick={(id) => {
              setRingSound(id);
              previewSound("in", ringVolume());
            }}
          />
        </Volume>
        <Volume
          label="Calling tone"
          hint="While you're waiting for someone to answer."
          value={ringbackVolume()}
          onInput={setRingbackVolume}
          {...test("out")}
        >
          <SoundPicker
            label="Calling tone sound"
            sounds={ringSounds()}
            value={ringbackSound()}
            onPick={(id) => {
              setRingbackSound(id);
              previewSound("out", ringbackVolume());
            }}
          />
        </Volume>
        <Volume
          label="New message"
          hint="When a message arrives in a chat you're not looking at."
          value={messageVolume()}
          onInput={setMessageVolume}
          {...test("message")}
        >
          <SoundPicker
            label="New message sound"
            sounds={messageSounds()}
            value={messageSound()}
            onPick={(id) => {
              setMessageSound(id);
              previewSound("message", messageVolume());
            }}
          />
        </Volume>
      </Section>
    </>
  );
}

/** Which sound, under its volume slider: Hyper's, then yours; and the folder yours go in. */
function SoundPicker(props: { label: string; sounds: Sound[]; value: string; onPick: (id: string) => void }) {
  const [folderError, setFolderError] = createSignal<string | null>(null);
  const openFolder = () => {
    setFolderError(null);
    api.openSoundsFolder().then(() => window.dispatchEvent(new Event("sounds-changed"))).catch((e) => setFolderError(`Couldn't open the folder: ${e instanceof Error ? e.message : String(e)}`));
  };
  // A pick whose file is gone (deleted) still shows, so the list isn't silently wrong.
  const missing = () => props.sounds.length > 0 && !props.sounds.some((s) => s.id === props.value);
  return (
    <>
      <span class="settings-volume-row settings-sound-row">
        <select aria-label={props.label} value={props.value} onChange={(e) => props.onPick(e.currentTarget.value)}>
          <For each={props.sounds.filter((s) => !s.mine)}>{(s) => <option value={s.id} selected={s.id === props.value}>{s.label}</option>}</For>
          <Show when={props.sounds.some((s) => s.mine)}>
            <optgroup label="Your sounds">
              <For each={props.sounds.filter((s) => s.mine)}>{(s) => <option value={s.id} selected={s.id === props.value}>{s.label}</option>}</For>
            </optgroup>
          </Show>
          <Show when={missing()}>
            <option value={props.value} selected>{props.value.replace(/^\w+:(\w+\/)?/, "")} (missing)</option>
          </Show>
        </select>
        <button
          type="button"
          class="icon small"
          title={import.meta.env.MODE === "web" ? "Import a sound" : "Open the sounds folder: put your own audio files (mp3, ogg, wav) in it"}
          aria-label={import.meta.env.MODE === "web" ? "Import a sound" : "Open the sounds folder"}
          onClick={(e) => {
            e.preventDefault();
            openFolder();
          }}
        >
          <Icon name="folder" />
        </button>
      </span>
      <Show when={folderError()}>
        <span class="settings-item-hint error">{folderError()}</span>
      </Show>
    </>
  );
}
