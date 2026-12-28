// The bug button in the corner of a call: what its video is really doing, and
// a report to copy (callReport.ts).

import { createSignal, For, onCleanup, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import { callReport, callSnapshot, type VideoLine } from "@/features/calls/callReport";

const size = (d?: { w: number; h: number }) => (d ? `${d.w}×${d.h}` : "–");

export default function CallInfo() {
  const [open, setOpen] = createSignal(false);
  const [copied, setCopied] = createSignal<"" | "yes" | "no">("");
  let timer: number | undefined;
  onCleanup(() => clearTimeout(timer));
  async function copy() {
    const ok = await navigator.clipboard.writeText(callReport()).then(() => true, () => false);
    setCopied(ok ? "yes" : "no");
    clearTimeout(timer);
    timer = window.setTimeout(() => setCopied(""), 1800);
  }
  const rate = (v: VideoLine) => [v.fps === undefined ? "" : `${v.fps} fps`, v.kbps === undefined ? "" : `${(v.kbps / 1000).toFixed(1)} Mbps`].filter(Boolean).join(" · ");

  return (
    <div class="call-info" onDblClick={(e) => e.stopPropagation()}>
      <button
        class="call-info-button"
        classList={{ on: open() }}
        title={open() ? "Close call info" : "Call info"}
        aria-label="Call info"
        aria-expanded={open()}
        onClick={() => setOpen(!open())}
      >
        <Icon name="bug" />
      </button>
      <div class="call-info-panel" classList={{ open: open() }} inert={!open()} role="region" aria-label="Call info">
        <div class="call-info-head">
          <strong>Call info</strong>
          <button class="call-info-copy" onClick={() => void copy()} aria-live="polite">
            <Icon name={copied() === "yes" ? "check" : "copy"} /> {copied() === "yes" ? "Copied" : copied() === "no" ? "Couldn't copy" : "Copy report"}
          </button>
        </div>
        <Show when={open() && callSnapshot()} fallback={<p class="call-info-quiet">Nothing measured yet.</p>}>
          {(s) => (
            <>
              <For each={s().findings}>{(f) => <p class="call-info-finding">{f}</p>}</For>
              <Show when={s().videos.length > 0} fallback={<p class="call-info-quiet">No video in the call.</p>}>
                <For each={s().videos}>
                  {(v) => (
                    <dl>
                      <dt>{v.title}</dt>
                      <dd>{v.out ? "Captured" : "Shared at"} {size(v.from)}</dd>
                      <dd>{v.out ? "Leaving" : "Arriving"} {size(v.size)}<Show when={rate(v)}> · {rate(v)}</Show></dd>
                      <dd class="call-info-quiet">{[v.codec, v.engine, v.limited && `held back by ${v.limited}`].filter(Boolean).join(" · ")}</dd>
                    </dl>
                  )}
                </For>
              </Show>
              <For each={s().links}>
                {(l) => <p class="call-info-quiet">{l.way === "sending" ? "Sending" : "Receiving"} over {l.how}<Show when={l.rttMs !== undefined}> · {l.rttMs} ms</Show></p>}
              </For>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}
