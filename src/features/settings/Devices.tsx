// Settings → Security → Devices: everywhere your account is signed in, this
// device first, then the most recently active. Press one to see its details,
// rename it or delete it (which signs it out).

import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { events, openUrl } from "@/platform";
import type { DevicesApi } from "@/platform/contracts";
import type { SignedInDevice } from "@/types";
import Icon from "@/components/icons/Icon";
import { ago } from "@/utils/ago";
import { errorText } from "@/utils/errorText";

const isPhone = (name: string) => /iphone|ipad|android|\bios\b|phone|mobile/i.test(name);

/** What the open device's card is asking. */
type Mode = "details" | "rename" | "delete" | "password" | "approve";

export default function Devices(props: {
  source: DevicesApi;
  /** This device's own verification, as far as known: looks again when it changes. */
  verified?: boolean;
  /** Deleting the device you're on is signing out. */
  onSignOut: () => void;
}) {
  // matched by ID, so looking again keeps the open card (and what you're typing)
  const [state, setState] = createStore<{ list: SignedInDevice[] }>({ list: [] });
  const [loaded, setLoaded] = createSignal(false);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  let read = 0;
  async function refresh() {
    const mine = ++read;
    try {
      const list = await props.source.listDevices();
      if (mine !== read) return;
      list.sort((a, b) => Number(b.current) - Number(a.current) || (b.lastSeen ?? 0) - (a.lastSeen ?? 0));
      setState("list", reconcile(list, { key: "id" }));
      setLoaded(true);
      setLoadError(null);
    } catch (e) {
      if (mine === read) setLoadError(errorText(e));
    }
  }
  onMount(() => void refresh());
  createEffect(on(() => props.verified, () => void refresh(), { defer: true }));

  // You verified one of them: its new signature takes a moment to come back from the server.
  let timer: number | undefined;
  const off = events.verification((e) => {
    if (e.stage !== "done") return;
    clearTimeout(timer);
    timer = window.setTimeout(() => void refresh(), 1500);
  });
  off.catch(() => {});

  const [open, setOpen] = createSignal<string | null>(null);
  const [mode, setMode] = createSignal<Mode>("details");
  const [text, setText] = createSignal(""); // the new name, or the password
  const [approveUrl, setApproveUrl] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  function show(next: Mode, value = "") {
    setText(value);
    setError(null);
    setMode(next);
  }
  function toggle(id: string) {
    if (busy()) return;
    show("details");
    setOpen(open() === id ? null : id);
  }

  // Back from the account page: see if it's gone.
  const onFocus = () => mode() === "approve" && void refresh();
  window.addEventListener("focus", onFocus);

  onCleanup(() => {
    read++;
    clearTimeout(timer);
    window.removeEventListener("focus", onFocus);
    off.then((stop) => stop(), () => {});
  });

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      show("details");
      await refresh();
    } catch (e) {
      const msg = errorText(e);
      if (msg.startsWith("APPROVE ")) {
        setApproveUrl(msg.slice(8).trim());
        show("approve");
      } else if (msg === "PASSWORD") show("password");
      else setError(msg);
    } finally {
      setBusy(false);
    }
  }
  const rename = (d: SignedInDevice) => {
    const name = text().trim();
    if (!name || name === d.name) return show("details");
    void run(() => props.source.renameDevice(d.id, name));
  };
  const remove = (id: string) => {
    const password = mode() === "password" ? text() : undefined;
    void run(() => props.source.deleteDevice(id, password));
  };
  const openPage = (url: string) => void openUrl(url).catch(() => window.open(url, "_blank", "noopener"));
  const focus = (el: HTMLInputElement) => queueMicrotask(() => { el.focus(); el.select(); });

  /** The steps after Delete: are you sure, then your password or the account page if the server wants it. */
  function Removal(p: { device: SignedInDevice; name: string }) {
    const cancel = () => show("details");
    const label = () => (busy() ? "Deleting…" : "Delete device");
    return (
      <Switch>
        <Match when={mode() === "delete" && p.device.current}>
          <p class="device-ask">
            Sign out of this device? You'll need your Security Key to read old messages after signing back in.
          </p>
          <div class="device-actions">
            <button onClick={cancel}>Cancel</button>
            <button class="device-delete" onClick={props.onSignOut}>Sign out</button>
          </div>
        </Match>
        <Match when={mode() === "delete"}>
          <p class="device-ask">Delete {p.name}? It gets signed out, and has to sign in again to use your account.</p>
          <div class="device-actions">
            <button disabled={busy()} onClick={cancel}>Cancel</button>
            <button class="device-delete" disabled={busy()} onClick={() => remove(p.device.id)}>{label()}</button>
          </div>
        </Match>
        <Match when={mode() === "password"}>
          <p class="device-ask">Your server asks for your password before it deletes {p.name}.</p>
          <form class="device-actions" onSubmit={(e) => { e.preventDefault(); if (text()) remove(p.device.id); }}>
            <input type="password" aria-label="Password" autocomplete="current-password" value={text()} disabled={busy()}
              ref={focus} onInput={(e) => setText(e.currentTarget.value)} />
            <button type="button" disabled={busy()} onClick={cancel}>Cancel</button>
            <button type="submit" class="device-delete" disabled={busy() || !text()}>{label()}</button>
          </form>
        </Match>
        <Match when={mode() === "approve"}>
          <p class="device-ask">
            Your server only deletes devices on its own website. Confirm it there, then come back: {p.name} will
            disappear from this list.
          </p>
          <div class="device-actions">
            <button onClick={cancel}>Cancel</button>
            <button class="primary" onClick={() => openPage(approveUrl())}><Icon name="external" /> Open account page</button>
          </div>
        </Match>
      </Switch>
    );
  }

  return (
    <>
      <Show when={loadError()}>
        <p class="settings-note error" role="alert">
          Couldn't load your devices: {loadError()} <button class="link" onClick={() => void refresh()}>Try again</button>
        </p>
      </Show>
      <Show when={!loaded() && !loadError()}>
        <p class="muted loading-note"><span class="sync-spinner" aria-hidden="true" />Loading your devices…</p>
      </Show>
      <div class="device-list" classList={{ empty: !state.list.length }}>
        <For each={state.list}>
          {(d) => {
            const name = () => d.name || "Unnamed device";
            const isOpen = () => open() === d.id;
            return (
              <div class="device" classList={{ open: isOpen() }}>
                <button class="device-head" aria-expanded={isOpen()} onClick={() => toggle(d.id)}>
                  <Icon name={isPhone(name()) ? "smartphone" : "devices"} />
                  <span class="device-text">
                    <span class="device-name">{name()}</span>
                    <span class="settings-item-hint">
                      {d.current ? "This device" : d.lastSeen ? `Last active ${ago(d.lastSeen)}` : "Last active time unknown"}
                    </span>
                  </span>
                  <Show when={d.verified != null}>
                    <span class={`pill ${d.verified ? "good" : "warn"}`}>{d.verified ? "Verified" : "Not verified"}</span>
                  </Show>
                  <span class="device-arrow"><Icon name="chevronRight" /></span>
                </button>
                <div class="device-more">
                  <div class="device-more-in">
                    <dl class="device-facts">
                      <dt>IP address</dt>
                      <dd class="mono">{d.ip || "Not shared by the server"}</dd>
                      <dt>Last active</dt>
                      <dd>{d.lastSeen ? new Date(d.lastSeen).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Unknown"}</dd>
                      <dt>Device ID</dt>
                      <dd class="mono">{d.id}</dd>
                    </dl>
                    <Show when={isOpen()}>
                      <Switch>
                        <Match when={mode() === "details"}>
                          <div class="device-actions">
                            <button onClick={() => show("rename", d.name ?? "")}><Icon name="edit" /> Rename</button>
                            <button class="device-delete" onClick={() => show("delete")}>
                              <Icon name={d.current ? "logout" : "trash"} /> {d.current ? "Sign out" : "Delete"}
                            </button>
                          </div>
                        </Match>
                        <Match when={mode() === "rename"}>
                          <form class="device-actions" onSubmit={(e) => { e.preventDefault(); rename(d); }}>
                            <input aria-label="Device name" maxLength={100} value={text()} disabled={busy()} ref={focus}
                              onInput={(e) => setText(e.currentTarget.value)}
                              onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); show("details"); } }} />
                            <button type="button" disabled={busy()} onClick={() => show("details")}>Cancel</button>
                            <button type="submit" class="primary" disabled={busy() || !text().trim()}>{busy() ? "Saving…" : "Save"}</button>
                          </form>
                        </Match>
                      </Switch>
                      <Removal device={d} name={name()} />
                      <Show when={error()}>
                        <p class="settings-note error" role="alert">{error()}</p>
                      </Show>
                    </Show>
                  </div>
                </div>
              </div>
            );
          }}
        </For>
      </div>
      <Show when={state.list.some((d) => d.current && d.verified === false)}>
        <p class="settings-note muted">Verify this device to see which of the others are verified.</p>
      </Show>
    </>
  );
}
