// Our own right-click menu (the webview's built-in one can't be added to).
// Call openContextMenu(event, items) from an onContextMenu handler;
// <ContextMenuHost /> renders it. It fades in at the cursor, kept on screen,
// and closes on a click elsewhere, Esc, scrolling or leaving the window.
//
// An item with `confirm` asks again in place before it runs ("Delete
// message" → "Click again to delete"), for things that can't be undone.
// One with a `hotkey` also runs when you press that key while the menu's open.
// An item with `submenu` opens a panel beside the menu instead (on hover or
// click), and a `header` sits above the items (a message's quick reactions).

import { createSignal, For, onCleanup, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import Icon, { type IconName } from "@/components/icons/Icon";
import { phone } from "@/app/phone";
import { duration, reducedMotion } from "@/motion";

export type MenuItem = {
  label: string;
  icon?: IconName;
  danger?: boolean;
  /** Label shown after a first click; the second click runs it. */
  confirm?: string;
  /** Pressing this key (a KeyboardEvent `key`) while the menu is open runs it
   *  straight away, without the `confirm`. Not a letter: you may be typing. */
  hotkey?: { key: string; label: string };
  run: () => void;
  /** A panel beside the menu, opened by this item (then `run` isn't used). */
  submenu?: () => JSX.Element;
  /** A smaller second line under the label. */
  hint?: string;
  /** A line above this item, setting it apart (an "Unmute" at the foot). */
  divider?: boolean;
};

type Menu = { x: number; y: number; items: MenuItem[]; header?: () => JSX.Element };

const [menu, setMenu] = createSignal<Menu | null>(null);
const [closing, setClosing] = createSignal(false);
const [armed, setArmed] = createSignal<MenuItem | null>(null);
const [flyout, setFlyout] = createSignal<{ item: MenuItem; el: HTMLElement } | null>(null);
let closeTimer: number | undefined;

export function openContextMenu(e: MouseEvent, items: MenuItem[], opts: { header?: () => JSX.Element } = {}) {
  if (!items.length && !opts.header) return;
  e.preventDefault();
  clearTimeout(closeTimer);
  setClosing(false);
  setArmed(null);
  setFlyout(null);
  setMenu({ x: e.clientX, y: e.clientY, items, header: opts.header });
}

export function closeContextMenu() {
  if (!menu() || closing()) return;
  if (reducedMotion()) return setMenu(null);
  setClosing(true);
  closeTimer = window.setTimeout(() => {
    setMenu(null);
    setClosing(false);
  }, duration.menuOut);
}

export function ContextMenuHost() {
  const onDown = (e: Event) => {
    if (!menu() || (e.target as Element).closest?.(".context-menu")) return;
    closeContextMenu();
    if (!phone()) return;
    // The page is dimmed behind the sheet: that tap only closes it.
    const swallow = (c: Event) => { c.preventDefault(); c.stopImmediatePropagation(); };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, true), 500);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && menu()) {
      e.stopImmediatePropagation();
      closeContextMenu();
      return;
    }
    // Not while it fades out, for a held key, or in a search box in the menu.
    if (!menu() || closing() || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if ((e.target as Element).closest?.(".context-menu input")) return;
    const item = menu()!.items.find((i) => i.hotkey?.key === e.key);
    if (!item) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeContextMenu();
    item.run();
  };
  const close = () => closeContextMenu();
  // Scrolling the page closes it; scrolling inside it (a long picker) doesn't.
  const onScroll = (e: Event) => {
    if (!(e.target as Element).closest?.(".context-menu")) close();
  };
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  onCleanup(() => {
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    clearTimeout(closeTimer);
    setMenu(null);
  });

  // Opens down-right of the cursor, flipped where it would leave the window.
  const place = (el: HTMLDivElement, m: Menu) => {
    const { width, height } = el.getBoundingClientRect();
    const x = m.x + width + 8 > window.innerWidth ? Math.max(8, m.x - width) : m.x;
    const y = m.y + height + 8 > window.innerHeight ? Math.max(8, m.y - height) : m.y;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.transformOrigin = `${x === m.x ? "left" : "right"} ${y === m.y ? "top" : "bottom"}`;
  };

  function pick(item: MenuItem, el: HTMLElement) {
    if (item.submenu) return setFlyout({ item, el });
    if (item.confirm && armed() !== item) return setArmed(item);
    closeContextMenu();
    item.run();
  }

  // A submenu's panel: beside its item, on whichever side has room, kept
  // inside the window.
  const placeFlyout = (panel: HTMLDivElement, item: HTMLElement) => {
    const menu = panel.parentElement!.getBoundingClientRect();
    const row = item.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const right = menu.right + 6 + width <= window.innerWidth - 8;
    panel.style.left = right ? `${menu.width + 6}px` : `${-width - 6}px`;
    const top = Math.min(Math.max(row.top, 8), window.innerHeight - height - 8);
    panel.style.top = `${top - menu.top}px`;
    panel.style.transformOrigin = right ? "left top" : "right top";
  };

  return (
    <Show when={menu()} keyed>
      {(m) => (
        <Portal>
          <div
            class="context-menu"
            classList={{ closing: closing() }}
            role="menu"
            style={{ left: `${m.x}px`, top: `${m.y}px` }}
            ref={(el) => queueMicrotask(() => place(el, m))}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Show when={m.header}>
              <div class="context-header">{m.header!()}</div>
            </Show>
            <For each={m.items}>
              {(item) => (
                <>
                <Show when={item.divider}>
                  <div class="context-sep" role="separator" />
                </Show>
                <button
                  class="context-item"
                  classList={{
                    destructive: !!item.danger,
                    armed: armed() === item,
                    open: flyout()?.item === item,
                  }}
                  role="menuitem"
                  aria-haspopup={item.submenu ? "menu" : undefined}
                  aria-expanded={item.submenu ? flyout()?.item === item : undefined}
                  onPointerEnter={(e) => e.pointerType !== "touch" && setFlyout(item.submenu ? { item, el: e.currentTarget } : null)}
                  onClick={(e) => pick(item, e.currentTarget)}
                >
                  <Show when={item.icon}>
                    <Icon name={item.icon!} />
                  </Show>
                  <Show when={item.hint} fallback={<span>{armed() === item ? item.confirm : item.label}</span>}>
                    <span class="context-label">
                      <span>{armed() === item ? item.confirm : item.label}</span>
                      <span class="context-hint">{item.hint}</span>
                    </span>
                  </Show>
                  <Show when={item.hotkey}>
                    <kbd class="context-key">{item.hotkey!.label}</kbd>
                  </Show>
                  <Show when={item.submenu}>
                    <span class="context-chevron" aria-hidden="true">›</span>
                  </Show>
                </button>
                </>
              )}
            </For>
            <Show when={flyout()} keyed>
              {(f) => (
                <div
                  class="context-flyout"
                  role="menu"
                  ref={(el) => queueMicrotask(() => placeFlyout(el, f.el))}
                >
                  {f.item.submenu!()}
                </div>
              )}
            </Show>
          </div>
        </Portal>
      )}
    </Show>
  );
}
