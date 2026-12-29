import { Face } from "@/features/chat/sidebar/RoomFace";
import { phone } from "@/app/phone";
import { preview, render, type Part } from "@/utils/markdown";
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js";
import { duration, EASE, play } from "@/motion";
import type { Emoji, Item, Reaction, Room } from "@/types";
import { accentFromId, cachedGlow, glowFromImage } from "@/styles/accent";
import EmbedCards, { createEmbeds } from "@/features/chat/messages/embeds/Embeds";
import { stripLinksHtml } from "@/features/chat/messages/embeds/strip";
import CodeBlock from "@/features/chat/messages/CodeBlock";
import { chatStyle, embedsPref } from "@/features/settings/prefs";
import { openLightbox } from "@/features/media/Lightbox";
import { downloadMedia, mediaMenuItems, openMedia } from "@/features/media/mediaActions";
import { fileSize } from "@/features/chat/composer/attachments";
import VideoTile from "@/features/media/VideoTile";
import { closeContextMenu, openContextMenu, type MenuItem } from "@/components/overlays/ContextMenu";
import { quickReactions, usedReaction, type ReactionChoice } from "@/features/chat/messages/reactions";
import EmojiPicker, { ReactionIcon } from "@/features/emoji/EmojiPicker";
import Icon from "@/components/icons/Icon";
import { pasteCode, typingCode } from "@/features/chat/composer/codeInput";
import GameCard from "@/features/games/GameCard";
import { readGame } from "@/features/games/games";

/** `item` is the first message of a new day (or the first one loaded). */
export function startsDay(prev: Item | undefined, item: Item): boolean {
  if (!prev) return true;
  return new Date(prev.ts).toDateString() !== new Date(item.ts).toDateString();
}

/** A line across the timeline with the date, where the day changes. */
export function DayDivider(props: { ts: number }) {
  const label = () =>
    new Date(props.ts).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  return (
    <div class="day-divider" role="separator">
      <span>{label()}</span>
    </div>
  );
}

/** Same sender, same minute on the clock: shown as one group. */
/**
 * The compact view's time column fits this locale's time ("00:25" or
 * "12:25 AM"), measured once with the widest digits, so every row lines up
 * with no spare space before the times.
 */
let timeColumnSet = false;
function fitTimeColumn() {
  if (timeColumnSet) return;
  timeColumnSet = true;
  const sample = new Date(2000, 0, 1, 22, 58)
    .toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    .replace(/d/g, "0"); // digits are all as wide as 0 (tabular)
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return;
  ctx.font = `11px ${getComputedStyle(document.body).fontFamily}`;
  document.documentElement.style.setProperty("--c-time-w", `${Math.ceil(ctx.measureText(sample).width) + 2}px`);
}

export function continues(prev: Item | undefined, item: Item | undefined): boolean {
  if (!prev || !item || prev.sender !== item.sender) return false;
  // On a phone, like Discord: one name and picture for a run of messages. A reply starts a new one.
  if (phone()) return !item.replyTo && item.ts - prev.ts < 7 * 60_000 && !startsDay(prev, item);
  const minute = (ts: number) => Math.floor(ts / 60_000);
  return minute(prev.ts) === minute(item.ts);
}

const parser = new DOMParser();
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const EMOJI = /^(\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]️?⃣)/u;
/** Most emoji in a message that's still shown big, without a bubble. */
const JUMBO_MAX = 5;

/**
 * How many emoji a message is made of, if it's nothing but emoji (custom
 * :shortcode: images and/or standard emoji, spaces between are fine), else 0.
 */
export function emojiOnlyCount(it: Item, html = it.html): number {
  if (it.kind !== "text" && it.kind !== "emote") return 0;
  let text = it.body;
  let count = 0;
  if (html) {
    const doc = parser.parseFromString(html, "text/html");
    const imgs = doc.body.querySelectorAll("img");
    for (const img of imgs) {
      if (!img.hasAttribute("data-mx-emoticon")) return 0;
      img.remove();
      count++;
    }
    if (doc.body.querySelector("a, code, pre, blockquote")) return 0;
    text = doc.body.textContent ?? "";
  }
  for (const { segment } of segmenter.segment(text)) {
    if (/^\s+$/u.test(segment)) continue;
    if (!EMOJI.test(segment)) return 0;
    count++;
  }
  return count <= JUMBO_MAX ? count : 0;
}

/** What we take from a message's HTML: which emoji it uses, and whether it's formatted. */
function readHtml(html: string | null | undefined): { emoji: Map<string, string> | null; rich: boolean } {
  if (!html) return { emoji: null, rich: false };
  const doc = parser.parseFromString(html, "text/html");
  const emoji = new Map<string, string>();
  for (const img of doc.querySelectorAll<HTMLImageElement>("img[data-mx-emoticon]")) {
    // Clients vary between :name: and name, and may leave alt empty.
    for (const label of [img.getAttribute("alt"), img.getAttribute("title")]) {
      const code = /^:?([\w.+-]+):?$/.exec(label ?? "")?.[1];
      if (code) emoji.set(code, img.getAttribute("src") ?? "");
    }
  }
  return { emoji: emoji.size ? emoji : null, rich: !!doc.querySelector(RICH) };
}
const RICH = "strong, b, em, i, del, s, u, code, pre, blockquote, ul, ol, h1, h2, h3, h4, h5, h6, table, details, hr, [data-mx-spoiler]";

/** The pencil after an edited message. Big emoji-only messages go without it. */
const EditedTag = () => (
  <span class="edited-tag" role="img" aria-label="Edited" title="Edited"><Icon name="edit" /></span>
);

/**
 * One timeline message. `animate` = it just arrived (not history).
 * `grouped` = continues the previous message (name and time are hidden);
 * `followed` = the next message continues this one.
 */
export default function Message(props: {
  item: Item;
  animate: boolean;
  grouped?: boolean;
  followed?: boolean;
  /** Who has read up to this message. */
  seen?: Room[];
  /** Offered in the right-click menu for your own messages. */
  onDelete?: (item: Item) => void;
  /** React (or take your reaction back): the menu's reactions, and the
   *  reactions under the message. */
  onReact?: (item: Item, choice: ReactionChoice) => void;
  /** Reply to it (the right-click menu). */
  onReply?: (item: Item) => void;
  /** Go to the message a reply quotes (its target). */
  onJumpTo?: (target: string) => void;
  /** Something from its menu failed (a download, say). */
  onError?: (message: string) => void;
  /** Your custom emoji, for Add Reaction. */
  emojis?: Emoji[];
  /** Someone's name, for who reacted. */
  nameOf?: (userId: string) => string;
  /** Offered in the right-click menu for your own text messages. */
  onEdit?: (item: Item) => void;
  /** This message is being edited, in place. */
  editing?: boolean;
  /** Editing finished: the new text, or null if cancelled. */
  onEditDone?: (item: Item, text: string | null) => void;
  /**
   * The chat's own picture for a member, if it has one for them (a DM's
   * avatar is what their sidebar glow is made from).
   */
  avatarOf?: (userId: string) => string | null | undefined;
  /** Your user ID: a reply to your own message keeps a plain white accent. */
  me?: string;
}) {
  const compact = () => chatStyle() === "compact";
  // A picture/video/file sent with text: editing changes just that text.
  const captioned = () => props.item.caption != null;
  // Compact view: the other person's name in the colour of their avatar
  // (the same colour as the glow behind them in the sidebar).
  const [nameColor, setNameColor] = createSignal<string | undefined>();
  createEffect(() => {
    const it = props.item;
    if (!compact() || it.own) return setNameColor(undefined);
    const url = props.avatarOf?.(it.sender) ?? it.senderAvatar;
    const fallback = accentFromId(it.sender); // what the sidebar uses without a picture
    if (!url) return setNameColor(fallback);
    setNameColor(cachedGlow(url)); // plain text colour until it's worked out
    void glowFromImage(url).then((c) => {
      if ((props.avatarOf?.(it.sender) ?? props.item.senderAvatar) === url) setNameColor(c ?? fallback);
    });
  });
  // A reply's accent: the colour of whoever wrote the original (white if you).
  const [replyColor, setReplyColor] = createSignal<string | undefined>();
  createEffect(() => {
    const sender = props.item.replyTo?.sender;
    if (!sender) return setReplyColor(undefined);
    if (sender === props.me) return setReplyColor("var(--text)");
    const url = props.avatarOf?.(sender);
    const fallback = accentFromId(sender);
    if (!url) return setReplyColor(fallback);
    setReplyColor(cachedGlow(url) ?? fallback);
    void glowFromImage(url).then((c) => {
      if (props.item.replyTo?.sender === sender && props.avatarOf?.(sender) === url) setReplyColor(c ?? fallback);
    });
  });
  createEffect(() => compact() && fitTimeColumn());
  const time = () =>
    new Date(props.item.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const plainBody = () => {
    const it = props.item;
    // A reply from an older client starts with a quote of what it replies to
    // ("> <@them:server> hi", then a blank line): the quote shows above instead.
    return it.replyTo ? it.body.replace(/^(> .*\n)+\n?/, "") : it.body;
  };
  // Everything is drawn from the plain text, markdown included (utils/markdown.ts).
  // Of the sender's own HTML only the custom emoji's pictures are used. Legacy
  // messages can contain only the literal shortcode: those come from the same
  // live pack as the picker.
  const words = () => props.item.caption ?? (TEXT_KINDS.has(props.item.kind) ? plainBody() : null);
  const sent = createMemo(() => readHtml(props.item.html));
  const draw = (hide: string[]) => {
    const emojis = props.emojis;
    const theirs = sent().emoji;
    return render(words() ?? "", {
      hide,
      emoji: (code) => (theirs ? theirs.get(code) : emojis?.find((e) => e.shortcode === code)?.url),
    });
  };
  const whole = createMemo(() => draw([]));
  /** Formatted by an app that doesn't put markdown in the plain text: as they made it (cleaned by the platform). */
  const theirHtml = () => (sent().rich && !whole().rich ? props.item.html! : null);
  const messageHtml = () => theirHtml() ?? whole().parts.map((p) => ("code" in p ? "<pre></pre>" : p.html)).join("");
  const game = createMemo(() => props.item.kind === "text" ? readGame(props.item.game) : undefined, undefined, { equals: (a, b) => a?.id === b?.id });
  // Emoji on their own: shown big, no bubble. Fewer emoji, bigger.
  const jumbo = createMemo(() => emojiOnlyCount(props.item, messageHtml()));
  const jumboSize = () => (jumbo() === 1 ? 64 : jumbo() <= 3 ? 48 : 40);

  // Enhanced embeds: a card per supported link. A link with a card is taken
  // out of the text; if nothing else is left, there's no bubble, just the card.
  const { embeds, hiddenLinks } = createEmbeds(() =>
    embedsPref() && TEXT_KINDS.has(props.item.kind) ? (theirHtml() ? plainBody() : whole().links.join("\n")) : "",
  );
  // The same parts stay the same objects, so a code block you're in isn't made anew.
  const shown = createMemo<Part[]>((last) => {
    const links = hiddenLinks();
    const html = theirHtml();
    const parts: Part[] = html ? [{ html: links.length ? stripLinksHtml(html, links) : html }] : links.length ? draw(links).parts : whole().parts;
    return parts.filter((p) => "code" in p || p.html).map((p, i) => (JSON.stringify(last[i]) === JSON.stringify(p) ? last[i] : p));
  }, []);
  const onlyLinks = () => hiddenLinks().length > 0 && !shown().length;
  /** Starts with a title or a divider: goes under the name, so the lines below it line up. */
  const titled = () => {
    const first = words() !== null && !game() ? shown()[0] : undefined;
    return !!first && "html" in first && /^\s*<h[1-6r]\b/i.test(first.html);
  };
  const hasCode = createMemo(() => words() !== null && !game() && shown().some((p) => "code" in p));
  const Text = () => (
    <For each={shown()}>
      {(p) => ("code" in p ? <CodeBlock code={p.code} lang={p.lang} /> : <span class="md" innerHTML={p.html} />)}
    </For>
  );

  // Right-click: quick reactions along the top (like Discord), then Add
  // Reaction, Reply, copy, open, edit, delete.
  function onContextMenu(e: MouseEvent) {
    const it = props.item;
    const el = e.currentTarget as HTMLElement;
    const items: MenuItem[] = [];
    const canReact = !!props.onReact && !!it.replyable;
    const react = (choice: ReactionChoice) => {
      closeContextMenu();
      usedReaction(choice);
      props.onReact!(it, choice);
    };
    if (canReact) {
      items.push({
        label: "Add Reaction",
        icon: "emotion",
        run: () => {},
        submenu: () => <EmojiPicker emojis={props.emojis ?? []} onPick={react} />,
      });
    }
    if (it.replyable && props.onReply) {
      items.push({ label: "Reply", icon: "reply", run: () => props.onReply!(it) });
    }
    const selected = window.getSelection()?.toString() ?? "";
    const selectionHere = selected && el.contains(window.getSelection()!.anchorNode);
    // A link in the text, or an embed card (GitHub, YouTube), which carries its link in data-href.
    const linkEl = (e.target as HTMLElement).closest<HTMLElement>("a[href^='http'], [data-href]");
    const link = linkEl && { href: linkEl.dataset.href ?? (linkEl as HTMLAnchorElement).href };
    if (selectionHere) {
      items.push({ label: "Copy selection", icon: "copy", run: () => navigator.clipboard.writeText(selected) });
    } else if (TEXT_KINDS.has(it.kind) && it.body) {
      items.push({ label: "Copy text", icon: "copy", run: () => navigator.clipboard.writeText(it.body) });
    } else if (it.caption) {
      items.push({ label: "Copy text", icon: "copy", run: () => navigator.clipboard.writeText(it.caption!) });
    }
    if (link) items.push({ label: "Copy link", icon: "link", run: () => navigator.clipboard.writeText(link.href) });
    if (it.mediaUrl && it.kind === "image") {
      items.push({ label: "Open image", icon: "gallery", run: () => openLightbox(it.mediaUrl!, it.body) });
    }
    if (it.mediaUrl && it.kind === "video") {
      items.push({ label: "Play video", icon: "play", run: () => openLightbox(it.mediaUrl!, it.body, "video") });
    }
    items.push(...mediaMenuItems(it.mediaUrl, it.body, it.kind, props.onError));
    if (it.editable && props.onEdit) {
      items.push({ label: "Edit message", icon: "edit", run: () => props.onEdit!(it) });
    }
    if (it.deletable && props.onDelete) {
      items.push({
        label: "Delete message",
        hotkey: { key: "Delete", label: "Del" },
        icon: "trash",
        danger: true,
        run: () => props.onDelete!(it),
      });
    }
    openContextMenu(e, items, canReact ? { header: () => <QuickReactions emojis={props.emojis ?? []} mine={it.reactions ?? []} onPick={react} /> } : {});
  }

  return (
    <div
      class="msg"
      data-id={props.item.id}
      onContextMenu={onContextMenu}
      classList={{
        own: props.item.own,
        notice: props.item.kind === "notice",
        deleted: props.item.kind === "deleted",
        utd: props.item.kind === "utd",
        sticker: props.item.kind === "sticker",
        media: props.item.kind === "image" || props.item.kind === "video",
        grouped: !!props.grouped,
        followed: !!props.followed,
        jumbo: jumbo() > 0,
        game: !!game(),
        "own-line": !!game() || hasCode() || titled() || OWN_LINE.has(props.item.kind),
        "has-code": hasCode(),
        editing: !!props.editing,
        compact: compact(),
      }}
      style={jumbo() ? { "--jumbo": `${jumboSize()}px` } : undefined}
      ref={(el) => {
        if (!props.animate) return;
        const dx = compact() ? 0 : props.item.own ? 18 : -18;
        play(
          el,
          [
            { opacity: 0, transform: `translate(${dx}px, 12px) scale(0.97)` },
            { opacity: 1, transform: "none" },
          ],
          { duration: duration.message, easing: EASE.outQuint },
        );
      }}
    >
      <Show when={compact()}>
        {/* time (first line of a group only; on hover for the rest), name, message */}
        <span class="c-time" title={new Date(props.item.ts).toLocaleString()}>{time()}</span>
        <span class="sender" title={props.item.sender} style={{ "--name": nameColor() }}>
          {props.item.senderName ?? props.item.sender}
        </span>
      </Show>
      <Show when={!compact() && !props.grouped}>
      <div class="meta">
        <span class="sender" title={props.item.sender}>
          {props.item.senderName ?? props.item.sender}
        </span>
        <span class="time">{time()}</span>
      </div>
      </Show>
      <Show when={props.item.replyTo}>
        {(r) => (
          <button
            class="reply-quote"
            style={replyColor() ? { "--reply-c": replyColor() } : undefined}
            title="Go to the original message"
            onClick={() => props.onJumpTo?.(r().target)}
          >
            <Icon name="reply" />
            <Show when={r().sender} fallback={<span class="reply-quote-text muted">Loading the original message…</span>}>
              <strong>{r().senderName ?? r().sender}</strong>
              <span class="reply-quote-text">{preview(r().body ?? "")}</span>
            </Show>
          </button>
        )}
      </Show>
      <Show when={props.editing && !captioned()}>
        <EditBox body={props.item.body} onDone={(text) => props.onEditDone?.(props.item, text)} />
      </Show>
      {/* a captioned picture stays while its caption is edited (under it) */}
      <Show when={!onlyLinks() && (!props.editing || captioned())}>
      <div class="body" title={props.grouped && !compact() ? time() : undefined}>
        {(() => {
          const it = props.item;
          switch (it.kind) {
            case "image":
              return (
                <img
                  class="attachment zoomable"
                  src={it.mediaUrl ?? ""}
                  alt={it.body}
                  loading="lazy"
                  style={mediaBox(it)}
                  onClick={() => openLightbox(it.mediaUrl ?? "", it.body)}
                />
              );
            case "sticker":
              return <img class="sticker-img" src={it.mediaUrl ?? ""} alt={it.body} title={it.body} loading="lazy" />;
            case "utd":
              return <span class="text">🔒 {it.body}</span>;
            case "audio":
              return <audio controls preload="none" src={it.mediaUrl ?? ""} />;
            case "video":
              return <VideoTile src={it.mediaUrl ?? ""} alt={it.body} />;
            case "file":
              return <FileCard item={it} onError={props.onError} />;
            case "deleted":
            case "other":
              return <span class="text">{it.body}</span>;
            default:
              if (game()) return <GameCard game={game()!} sender={it.sender} name={it.senderName ?? it.sender} own={it.own} animate={props.animate} />;
              // Only platform-sanitised or locally generated markup reaches this span.
              return (
                <>
                  <Text />
                  <Show when={it.edited && !jumbo()}>
                    <EditedTag />
                  </Show>
                </>
              );
          }
        })()}
      </div>
      </Show>
      <Show when={props.editing && captioned()}>
        <EditBox caption body={props.item.caption!} onDone={(text) => props.onEditDone?.(props.item, text)} />
      </Show>
      <Show when={props.item.caption && !props.editing}>
        {/* text sent with the picture: right under it, in its own bubble */}
        <div class="body caption">
          <Text />
          <Show when={props.item.edited}>
            <EditedTag />
          </Show>
        </div>
      </Show>
      <Show when={embeds().length}>
        <div class="embeds">
          <EmbedCards embeds={embeds()} />
        </div>
      </Show>
      <Show when={props.item.reactions?.length}>
        <div class="reactions">
          <For each={props.item.reactions}>
            {(r) => (
              <button
                class="reaction"
                classList={{ mine: r.mine }}
                title={`${r.senders.map((u) => props.nameOf?.(u) ?? u).join(", ")} reacted with ${r.key.startsWith("mxc://") ? "a custom emoji" : r.key}`}
                aria-pressed={r.mine}
                disabled={!props.onReact}
                onClick={() => props.onReact?.(props.item, { key: r.key, url: r.url })}
              >
                <Show when={r.url} fallback={<span class="reaction-emoji">{r.key.startsWith("mxc://") ? "?" : r.key}</span>}>
                  <img src={r.url!} alt="" draggable={false} />
                </Show>
                <span class="reaction-count">{r.count}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.seen?.length}>
        {/* More than SEEN_FACES readers (a busy channel): that many faces, stacked, then how many in all */}
        <div class="seen" classList={{ stacked: props.seen!.length > SEEN_FACES }} title={seenTitle(props.seen!)}>
          <Show when={props.item.own}>
            <span class="seen-label">Seen</span>
          </Show>
          {/* By person: `seen` is made afresh on every change to the chat, and a new face pops in */}
          <For each={props.seen!.slice(0, SEEN_FACES).map((r) => r.id)}>
            {(id) => {
              const room = createMemo<Room>((last) => props.seen?.find((r) => r.id === id) ?? last, props.seen!.find((r) => r.id === id)!);
              return <SeenFace room={room()} />;
            }}
          </For>
          <Show when={props.seen!.length > SEEN_FACES}>
            <span class="seen-count">{props.seen!.length}</span>
          </Show>
        </div>
      </Show>
      <Show when={phone() && !props.grouped}>
        <span class="msg-face">
          <Face room={{ id: props.item.sender, userId: props.item.sender, name: props.item.senderName ?? props.item.sender, avatar: props.avatarOf?.(props.item.sender) ?? props.item.senderAvatar ?? null }} />
        </span>
      </Show>
    </div>
  );
}

/**
 * A message being edited, in its bubble: grows with the text, Enter saves,
 * Shift+Enter adds a line, Esc cancels.
 */
function EditBox(props: { body: string; caption?: boolean; onDone: (text: string | null) => void }) {
  let box!: HTMLTextAreaElement;
  let mirror!: HTMLDivElement;
  const [empty, setEmpty] = createSignal(false);
  let done = false;
  const finish = (text: string | null) => {
    if (done) return;
    done = true;
    props.onDone(text);
  };
  // The same text sits invisibly behind the box and gives it its height, so
  // it never shrinks and grows back while you type (which moves the chat).
  const fit = () => { mirror.textContent = `${box.value}\u200b`; };
  /** Scrolls only if the line you're typing on is out of sight, and only that far. */
  const keepCaret = () => {
    const view = box.closest(".timeline")?.getBoundingClientRect();
    if (!view) return;
    const at = document.createRange();
    const text = mirror.firstChild!;
    at.setStart(text, box.selectionEnd);
    at.setEnd(text, box.selectionEnd + 1);
    const line = [...at.getClientRects()].at(-1);
    if (!line) return;
    const by = Math.max(0, line.bottom + 10 - view.bottom) || Math.min(0, line.top - 10 - view.top);
    if (by) box.closest(".timeline")!.scrollTop += by;
  };
  onMount(() => {
    box.value = props.body;
    fit();
    box.focus();
    box.selectionStart = box.selectionEnd = box.value.length;
    box.closest(".msg")?.scrollIntoView({ block: "nearest" });
  });
  return (
    <div class="edit-box">
      <div class="edit-grow">
      <div class="edit-mirror" ref={mirror} aria-hidden="true" />
      <textarea
        ref={box}
        rows={1}
        spellcheck
        onInput={() => { fit(); keepCaret(); setEmpty(!box.value.trim()); }}
        onPaste={(e) => pasteCode(e, box)}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey && !phone() && !typingCode(box)) {
            e.preventDefault();
            finish(box.value);
          } else if (e.key === "Escape") {
            e.preventDefault(); // don't also close the chat
            finish(null);
          }
        }}
      />
      </div>
      <div class="edit-hint">
        {phone() ? "" : "Esc to "}<button class="link" onMouseDown={(e) => e.preventDefault()} onClick={() => finish(null)}>{phone() ? "Cancel" : "cancel"}</button>
        {phone() ? "" : " · Enter to "}<button class="link" onMouseDown={(e) => e.preventDefault()} onClick={() => finish(box.value)}>{empty() && !props.caption ? (phone() ? "Delete" : "delete") : phone() ? "Save" : "save"}</button>
      </div>
    </div>
  );
}

/** Kinds whose text can hold links worth an embed. */
const TEXT_KINDS = new Set<Item["kind"]>(["text", "emote", "notice"]);

/** Kinds that go on the line under the name in the compact view, so they line up whatever the name's length. */
const OWN_LINE = new Set<Item["kind"]>(["image", "video", "sticker", "audio", "file"]);

/** A picture's size on screen, known before it loads (from the size its
 *  sender gave), so nothing jumps when it arrives. Fits in 360×360. */
const MEDIA_MAX = 360;
function mediaBox(it: Item): JSX.CSSProperties | undefined {
  if (!it.width || !it.height) return undefined;
  const scale = Math.min(1, MEDIA_MAX / it.width, MEDIA_MAX / it.height);
  return { width: `${Math.round(it.width * scale)}px`, "aspect-ratio": `${it.width} / ${it.height}`, height: "auto" };
}

const SEEN_FACES = 5;
/** "Seen by a, b, c": the first 15 names, then how many more. */
function seenTitle(seen: Room[]) {
  const names = seen.slice(0, 15).map((r) => r.name);
  const more = seen.length - names.length;
  return `Seen by ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** A tiny round face for "seen by": their avatar, or a coloured initial. */
function SeenFace(props: { room: Room }) {
  // A picture that fails is tried again a few times (a just-changed one can
  // fail while the server is still making its thumbnail), and a new picture
  // starts afresh instead of staying on the letter.
  const [tries, setTries] = createSignal(0);
  const [failed, setFailed] = createSignal(false);
  let retry: number | undefined;
  createEffect(
    on(
      () => props.room.avatar,
      () => {
        clearTimeout(retry);
        setTries(0);
        setFailed(false);
      },
    ),
  );
  onCleanup(() => clearTimeout(retry));
  const src = () => (tries() ? `${props.room.avatar}?retry=${tries()}` : props.room.avatar!);
  const onError = () => {
    if (tries() >= 3) return setFailed(true);
    const next = tries() + 1;
    retry = window.setTimeout(() => setTries(next), 1500 * next);
  };
  const initial = () => Array.from(props.room.name.replace(/^[@#!]/, "").trim() || "?")[0].toUpperCase();
  return (
    <span class="seen-face" style={{ "--face": accentFromId(props.room.userId ?? props.room.id) }}>
      <Show when={props.room.avatar && !failed()} fallback={initial()}>
        <img src={src()} alt="" draggable={false} onError={onError} />
      </Show>
    </span>
  );
}

/** The menu's top row: your most used reactions (lit if you've used it here). */
function QuickReactions(props: { emojis: Emoji[]; mine: Reaction[]; onPick: (choice: ReactionChoice) => void }) {
  return (
    <div class="quick-reactions">
      <For each={quickReactions()}>
        {(c) => (
          <button
            class="quick-reaction"
            classList={{ mine: props.mine.some((r) => r.key === c.key && r.mine) }}
            title={c.shortcode ? `:${c.shortcode}:` : c.key}
            onClick={() => props.onPick(c)}
          >
            <ReactionIcon choice={c} emojis={props.emojis} />
          </button>
        )}
      </For>
    </div>
  );
}


/** A file in a chat (a PDF, say): a card like the link embeds (the GitHub
 *  one): its type's icon, name, and size. Clicking it opens it in the
 *  computer's own app (its PDF viewer, usually your browser), never inside
 *  Hyper's window; the corner button saves it to Downloads. */
function FileCard(props: { item: Item; onError?: (m: string) => void }) {
  const ext = () => (props.item.body.includes(".") ? props.item.body.split(".").pop()!.toLowerCase() : "");
  const kind = () => {
    const e = ext();
    const mime = props.item.mime ?? "";
    if (e === "pdf" || mime === "application/pdf") return "pdf";
    if (["zip", "rar", "7z", "gz", "tar"].includes(e)) return "zip";
    if (["txt", "md", "doc", "docx", "odt", "rtf", "csv"].includes(e) || mime.startsWith("text/")) return "text";
    return "file";
  };
  const icon = () => ({ pdf: "filePdf", zip: "fileZip", text: "fileText", file: "fileGeneric" })[kind()] as "filePdf";
  const label = () =>
    ({ pdf: "PDF document", zip: "Archive", text: "Document", file: ext() ? `${ext().toUpperCase()} file` : "File" })[kind()];
  const name = () => {
    // the extension is in the label above; keep the name itself
    const b = props.item.body;
    return ext() && b.length > ext().length + 1 ? b.slice(0, -(ext().length + 1)) : b;
  };
  const [opening, setOpening] = createSignal(false);
  const open = async () => {
    if (!props.item.mediaUrl || opening()) return;
    setOpening(true);
    await openMedia(props.item.mediaUrl, props.item.body, props.onError);
    setTimeout(() => setOpening(false), 600);
  };
  return (
    <div
      class={`embed file-card ${kind()}`}
      classList={{ opening: opening() }}
      role="button"
      tabIndex={0}
      title={`Open ${props.item.body}`}
      onClick={() => void open()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void open();
        }
      }}
    >
      <button
        class="file-card-save"
        title="Download"
        aria-label="Download"
        onClick={(e) => {
          e.stopPropagation();
          if (props.item.mediaUrl) void downloadMedia(props.item.mediaUrl, props.item.body, props.onError);
        }}
      >
        <Icon name="download" />
      </button>
      <span class="gh-head">
        <span class="file-card-icon"><Icon name={icon()} /></span>
        <span class="gh-title">
          <span class="gh-owner">
            {label()}
            <Show when={props.item.size != null}> · {fileSize(props.item.size!)}</Show>
            <Show when={opening()}> · Opening…</Show>
          </span>
          <span class="gh-name">{name()}</span>
        </span>
      </span>
    </div>
  );
}
