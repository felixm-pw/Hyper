import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import type { createRoomDrafts } from "@/features/chat/composer/roomDrafts";
import { api } from "@/platform";
import { errorText } from "@/utils/errorText";
import type { Emoji, Item, PackImage } from "@/types";
import { gameText, runCommand } from "@/features/games/games";

import FxTextarea, { type FxHandle } from "@/components/controls/FxTextarea";
import { pasteCode, typingCode } from "@/features/chat/composer/codeInput";
import { preview } from "@/utils/markdown";
import { phone } from "@/app/phone";
import Icon from "@/components/icons/Icon";
import ComposerPicker from "@/features/stickers/ComposerPicker";
import { createEmojiAutocomplete } from "@/features/chat/composer/EmojiAutocomplete";
import type { ReactionChoice } from "@/features/chat/messages/reactions";
import { onClickOutside } from "@/utils/clickOutside";
import { createExitable, PICKER_EXIT, PICKER_EXIT_OPTS } from "@/motion";
import VoiceBar from "@/features/calls/VoiceBar";
import { createVoiceRecorder, voiceWaveform } from "@/features/chat/composer/voiceRecorder";
import { attachTitle, createAttachments, DropZone, loadUploadLimit } from "@/features/chat/composer/attachments";

export default function Composer(props: {
  roomId: string;
  drafts: ReturnType<typeof createRoomDrafts>;
  emojis: Emoji[];
  onError: (e: string | null) => void;
  /** Start editing a message (it's edited in place, in its bubble). */
  onEdit: (item: Item) => void;
  /** Your newest message that can be edited (for the up arrow). */
  lastEditable: () => Item | undefined;
  /** Gets a function that puts the cursor back in the message box. */
  focusHandle?: (focus: () => void) => void;
  /** The message being replied to: what you send next answers it. */
  replyTo?: Item | null;
  /** Stop replying (the bar's ✕, Esc, or once it's sent). */
  onCancelReply?: () => void;
}) {
  let draftRoom = props.roomId;
  const [text, setShown] = createSignal("");
  const setText = (value: string) => {
    setShown(value);
    props.drafts.save(draftRoom, value);
  };
  createEffect(on(() => props.roomId, (id) => {
    draftRoom = id;
    let active = true;
    props.drafts.read(id, (value) => { if (active) setShown(value); });
    onCleanup(() => {
      active = false;
      props.drafts.flush(id);
    });
  }));
  /** Put text back in a chat's box after a failed send, even if you have moved on. */
  const restore = (roomId: string, body: string) => (roomId === draftRoom ? setText(body) : props.drafts.save(roomId, body));
  props.focusHandle?.(() => input?.focus());
  // The picker plays a short closing animation (it stays mounted meanwhile).
  const pickerFx = createExitable(PICKER_EXIT, PICKER_EXIT_OPTS);
  const picker = pickerFx.open;
  const setPicker = pickerFx.set;
  let pickerEl: HTMLDivElement | undefined;
  let pickerButton: HTMLButtonElement | undefined;
  // A press anywhere else closes the emoji picker.
  onClickOutside(() => [pickerEl, pickerButton], () => setPicker(false), ".context-menu"); // its right-click menu is part of it
  const [uploading, setUploading] = createSignal(false);
  let input!: HTMLTextAreaElement;
  let fileInput!: HTMLInputElement;
  let fx: FxHandle | undefined;

  // "You are typing", as the others see it. Sent while there's text and you
  // typed in the last few seconds; cleared on send, on emptying the box, after
  // a pause, and when you switch chats.
  let typingRoom: string | null = null;
  let typingSent = 0;
  let typingIdle: number | undefined;
  function setTyping(on: boolean) {
    clearTimeout(typingIdle);
    if (on) {
      const now = Date.now();
      if (typingRoom !== props.roomId || now - typingSent > 3000) {
        if (typingRoom && typingRoom !== props.roomId) api.sendTyping(typingRoom, false).catch(() => {});
        typingRoom = props.roomId;
        typingSent = now;
        api.sendTyping(props.roomId, true).catch(() => {});
      }
      typingIdle = window.setTimeout(() => setTyping(false), 6000);
    } else if (typingRoom) {
      api.sendTyping(typingRoom, false).catch(() => {});
      typingRoom = null;
    }
  }
  createEffect(on(() => props.roomId, () => setTyping(false), { defer: true }));
  onCleanup(() => setTyping(false));

  // :name autocomplete, and :name: → emoji (see EmojiAutocomplete).
  const suggest = createEmojiAutocomplete({ text, setText, input: () => input, emojis: () => props.emojis });
  function onValue(value: string) {
    const prev = text();
    setText(value);
    if (!typingCode(input)) suggest.onTyped(prev, value); // no emoji in code
    setTyping(!!value.trim());
  }

  // Files picked, pasted or dragged in wait above the message box (pictures
  // with a preview) until you press Send, then go out before the text.
  const files = createAttachments();
  const pending = files.pending;
  const addPending = files.add;
  createEffect(on(() => props.roomId, files.clear, { defer: true }));
  loadUploadLimit();
  let root!: HTMLDivElement;

  let plainPaste = false; // Ctrl+Shift+V: as it is
  function onPaste(e: ClipboardEvent) {
    const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!images.length) {
      if (!plainPaste) pasteCode(e, input); // code gets its ```, other text pastes as usual
      return;
    }
    e.preventDefault();
    // Screenshots arrive as "image.png"; give them a name worth keeping.
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    addPending(
      images.map((f, i) =>
        f.name && f.name !== "image.png"
          ? f
          : new File([f], `pasted-${stamp}${images.length > 1 ? `-${i + 1}` : ""}.${f.type.split("/")[1] || "png"}`, { type: f.type }),
      ),
    );
  }

  // Up right after sending means the message just sent, which may take a
  // moment to appear: `before` is what was newest until then.
  let sent: { before?: string; at: number } | null = null;
  const [editSent, setEditSent] = createSignal(false);
  const newestIfSent = () => {
    const last = props.lastEditable();
    return !sent || last?.id !== sent.before || performance.now() - sent.at > 3000 ? last : null;
  };
  createEffect(() => {
    if (!editSent()) return;
    if (text()) return void setEditSent(false); // typing something new instead
    const last = newestIfSent();
    if (!last) return;
    setEditSent(false);
    props.onEdit(last);
  });
  createEffect(on(() => props.roomId, () => { sent = null; setEditSent(false); }));

  let badCommand = false; // its help is showing
  async function send() {
    const body = text().trim();
    if (!body && !pending().length) return;
    const roomId = props.roomId;
    const command = pending().length ? null : runCommand(body);
    if (command && "error" in command) {
      badCommand = true;
      return props.onError(command.error); // left in the box to fix
    }
    if (badCommand) props.onError(null);
    badCommand = false;
    const sending = files.take();
    if (body) fx?.launch();
    setText("");
    setTyping(false);
    const replyTo = props.replyTo;
    if (replyTo) props.onCancelReply?.();
    // Text sent with pictures is one message with them, not a second one:
    // it goes as the last picture's caption (shown under it), and a reply
    // rides on the first.
    for (const [i, p] of sending.entries()) {
      const last = i === sending.length - 1;
      const ok = await upload(p.file, p.file.name, p.file.type || "application/octet-stream", {
        caption: last ? body || undefined : undefined,
        replyTo: i === 0 ? replyTo?.target ?? undefined : undefined,
      });
      if (ok) files.done(p);
      else {
        files.putBack(p); // keep it to try again
        if (last && body) restore(roomId, body);
      }
    }
    if (!body || sending.length) return;
    sent = command ? null : { before: props.lastEditable()?.id, at: performance.now() };
    try {
      if (command) await api.sendGame(roomId, gameText(command.game), command.game, replyTo?.target);
      else if (replyTo) await api.sendReply(roomId, replyTo.target!, body);
      else await api.sendText(roomId, body);
    } catch (e) {
      props.onError(errorText(e));
      sent = null;
      setEditSent(false);
      restore(roomId, body);
    }
  }

  // A custom emoji goes in as :shortcode: (sent as a picture), a standard one as itself.
  // A space follows, as with autocomplete, so you can keep typing.
  function insertEmoji(e: ReactionChoice) {
    const code = e.shortcode ? `:${e.shortcode}:` : e.key;
    const start = input.selectionStart ?? text().length;
    const end = input.selectionEnd ?? start;
    const after = text().slice(end);
    setText(text().slice(0, start) + code + (after.startsWith(" ") ? "" : " ") + after);
    setPicker(false);
    if (!phone()) input.focus(); // there it would bring the keyboard up
    input.selectionStart = input.selectionEnd = start + code.length + 1;
  }

  async function sendSticker(image: PackImage) {
    const reply = props.replyTo;
    const room = props.roomId;
    setPicker(false);
    try {
      const { w, h, mimetype, size } = image.info ?? {};
      const eventId = reply?.target?.replace(/^e:/, "");
      if (reply && !eventId?.startsWith("$")) throw Error("Wait for the original message to send before replying.");
      await api.sendSticker(room, {
        body: image.shortcode, url: image.mxc, info: { w, h, mimetype, size },
        ...(eventId ? { "m.relates_to": { "m.in_reply_to": { event_id: eventId } } } : {}),
      });
      if (reply && props.replyTo === reply && props.roomId === room) props.onCancelReply?.();
    } catch (error) {
      props.onError(errorText(error));
    }
  }

  async function upload(
    file: Blob,
    name: string,
    mime: string,
    opts: { caption?: string; replyTo?: string } = {},
  ): Promise<boolean> {
    setUploading(true);
    try {
      const size = mime.startsWith("image/") ? await imageSize(file) : undefined;
      await api.sendAttachment(props.roomId, file, name, mime, { ...opts, size });
      return true;
    } catch (e) {
      props.onError(errorText(e));
      return false;
    } finally {
      setUploading(false);
    }
  }

  // Voice notes. The message box slides down and the voice bar takes its
  // place; the record button becomes stop, then discard once there's a clip
  // to review. Send sends the clip (stopping first if still recording).
  const voice = createVoiceRecorder((m) => props.onError(m));
  const voiceOn = () => voice.stage() !== "idle";
  // The bar stays up while it fades out, then goes.
  const [voiceShown, setVoiceShown] = createSignal(false);
  let voiceGone: number | undefined;
  createEffect(
    on(voiceOn, (on) => {
      clearTimeout(voiceGone);
      if (on) return setVoiceShown(true);
      // Kept (and the slot clipped) until both have finished rolling.
      voiceGone = window.setTimeout(() => setVoiceShown(false), 400);
    }),
  );
  onCleanup(() => clearTimeout(voiceGone));
  let micButton!: HTMLButtonElement;

  function onVoiceButton() {
    const s = voice.stage();
    if (s === "idle") voice.start();
    else if (s === "recording") voice.stop();
    else voice.discard();
  }
  async function sendVoice() {
    if (uploading()) return;
    const roomId = props.roomId;
    setUploading(true);
    try {
      const c = await voice.stop();
      if (!c) return;
      const voiceInfo = { duration: Math.max(1, Math.round(c.duration * 1000)), waveform: voiceWaveform(voice.levels()) };
      const file = c.blob.type === "audio/ogg" ? c.blob : await (await import("./oggVoice")).toOgg(c.blob);
      if (voice.clip() !== c || props.roomId !== roomId) return;
      await api.sendAttachment(roomId, file, c.name, file.type, { voice: voiceInfo });
      if (voice.clip() === c) voice.done();
    } catch (e) {
      props.onError(errorText(e));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div class="composer" ref={root}>
      <DropZone
        anchor={() => root}
        onFiles={(f) => {
          addPending(f);
          input.focus(); // type a message to go with them, Enter sends
        }}
      />
      <Show when={pickerFx.shown()}>
        <div
          class="picker"
          classList={{ closing: pickerFx.closing() }}
          ref={(e) => {
            pickerEl = e;
            pickerFx.ref(e);
          }}
        >
          <ComposerPicker emojis={props.emojis} onPick={insertEmoji} onSticker={sendSticker} />
        </div>
      </Show>

      {suggest.view()}

      {/* the floating box: what you're replying to, files, then the message and its buttons */}
      <div class="composer-box">
      <Show when={props.replyTo}>
        {(r) => (
          <div class="composer-reply">
            <Icon name="reply" />
            <span>Replying to</span>
            <strong>{r().own ? "yourself" : r().senderName ?? r().sender}</strong>
            <span class="composer-reply-text">{replySnippet(r())}</span>
            <button class="icon" title="Cancel reply (Esc)" aria-label="Cancel reply" onClick={() => props.onCancelReply?.()}>
              <Icon name="close" />
            </button>
          </div>
        )}
      </Show>

      {files.tray()}

      <div class="row" classList={{ typed: !voiceOn() && (!!text().trim() || pending().length > 0) }}>
        <div class="composer-slot" classList={{ voice: voiceShown() }}>
        <div class="composer-text" classList={{ away: voiceOn() }} inert={voiceOn() || undefined}>
        <button class="icon" title={attachTitle()} aria-label="Attach files" onClick={() => fileInput.click()}>
          <Icon name="attachment" />
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            addPending([...(e.currentTarget.files ?? [])]);
            e.currentTarget.value = "";
            input.focus();
          }}
        />
        <FxTextarea
          ref={(el) => (input = el)}
          handle={(h) => (fx = h)}
          placeholder="Message"
          value={text()}
          onValue={onValue}
          onPaste={onPaste}
          onKeyDown={(e) => {
            plainPaste = e.shiftKey;
            if (suggest.onKeyDown(e)) return;
            if (e.key === "Enter" && !e.shiftKey) {
              if (phone() || typingCode(input)) return; // a new line; on a phone the button sends. Or a new line in the ``` block
              e.preventDefault();
              send();
            } else if (e.key === "Escape" && props.replyTo) {
              e.preventDefault(); // just stop replying, don't leave the chat
              props.onCancelReply?.();
            } else if (e.key === "ArrowUp" && !text() && !e.shiftKey && !e.isComposing) {
              const last = newestIfSent();
              if (last === null) setEditSent(true); // as soon as it's there
              else if (last) {
                e.preventDefault();
                props.onEdit(last);
              }
            }
          }}
        />
        <button class="icon" title="Emoji" ref={pickerButton} onClick={() => setPicker(!picker())}>
          <Icon name="emotion" />
        </button>
        </div>
        <Show when={voiceShown()}>
          <VoiceBar voice={voice} from={micButton} leaving={!voiceOn()} />
        </Show>
        </div>
        <button
          class="icon voice-button"
          disabled={uploading()}
          ref={micButton}
          classList={{ recording: voice.stage() === "recording" }}
          title={{ idle: "Record voice note", recording: "Stop recording", review: "Discard voice note" }[voice.stage()]}
          onClick={onVoiceButton}
        >
          <Icon name={{ idle: "mic", recording: "stop", review: "trash" }[voice.stage()] as "mic"} />
        </button>
        <button
          class="icon primary"
          title={voiceOn() ? "Send voice note" : "Send"}
          onClick={() => (voiceOn() ? sendVoice() : send())}
          disabled={voiceOn() ? uploading() : !text().trim() && !pending().length}
        >
          <Icon name="send" />
        </button>
      </div>
      </div>
      <Show when={uploading()}>
        <p class="muted pad">Uploading…</p>
      </Show>
    </div>
  );
}

/** What a message says, in a few words (for the "Replying to" bar). */
function replySnippet(it: Item): string {
  switch (it.kind) {
    case "image": return "Photo";
    case "video": return "Video";
    case "audio": return "Voice note";
    case "sticker": return "Sticker";
    case "file": return it.body;
    default: return preview(it.body);
  }
}

/** A picture's size in pixels (undefined if it can't be read). */
async function imageSize(file: Blob): Promise<{ width: number; height: number } | undefined> {
  try {
    const bmp = await createImageBitmap(file);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return size;
  } catch {
    return undefined;
  }
}
