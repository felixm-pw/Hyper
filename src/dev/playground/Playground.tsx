// Dev-only motion playground with fake data: open http://localhost:1420/#playground
// (no Rust backend needed). Not included in production builds.

import { pasteCode, typingCode } from "@/features/chat/composer/codeInput";
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { fakeDevices } from "@/dev/fixtures/fakeDevices";
import type { Category as ChannelCategory, Channel, Emoji, Invite, Item, Member, PackImage, Packs, Person, Profile, Room, RoomDetails, Server, UserPreview } from "@/types";
import type { EmojiPackApi } from "@/platform/contracts";
import Notifications from "@/features/notifications/Notifications";
import { randomInvite } from "@/dev/fixtures/fakeInvites";
import { BackupBanner } from "@/features/security/SecurityKeySetup";
import { attachTitle, createAttachments, DropZone, setUploadHomeserver, setUploadLimit } from "@/features/chat/composer/attachments";
import { ChannelList, ServerRail, VoiceBar } from "@/features/spaces/Servers";
import AddServer from "@/features/spaces/AddServer";
import NewChat from "@/features/chat/NewChat";
import FxTextarea, { type FxHandle } from "@/components/controls/FxTextarea";
import { draftFor, saveDraft } from "@/dev/playground/drafts";
import Icon from "@/components/icons/Icon";
import { gameText, runCommand } from "@/features/games/games";
import Message, { continues, DayDivider, startsDay } from "@/features/chat/messages/Message";
import { setOnline } from "@/features/chat/sidebar/chips";
import DmSidebar from "@/features/chat/sidebar/DmSidebar";
import { EmptyChats } from "@/features/chat/sidebar/RoomList";
import Lobby from "@/features/spaces/Lobby";
import Verification from "@/features/security/Verification";
import { LightboxHost } from "@/features/media/Lightbox";
import { LoginPreview, openLoginPreview } from "@/features/auth/Login";
import RecoveryBanner from "@/features/security/RecoveryBanner";
import {
  reconnectingPreview,
  callStatsShown,
  toggleCallStats,
  setVerifyBannerPreview,
  toggleReconnectingPreview,
  toggleVerifyBannerPreview,
  verifyBannerPreview,
  backupBannerPreview,
  setBackupBannerPreview,
  toggleBackupBannerPreview,
} from "@/dev/previews/devPreviews";
import { ContextMenuHost, type MenuItem } from "@/components/overlays/ContextMenu";
import { hiddenCount, hideChat, unhideAll, unhideMenuItem, visibleChats } from "@/features/chat/sidebar/hiddenChats";
import RoomSettings, { type RoomSettingsApi } from "@/features/chat/RoomSettings";
import { onEscapeBack, slideIn, snapshot } from "@/motion/paneSwap";
import { createStickyScroll } from "@/features/chat/timeline/stickyScroll";
import { createOlderLoader } from "@/features/chat/timeline/olderLoader";
import { onClickOutside } from "@/utils/clickOutside";
import { createExitable, PICKER_EXIT, PICKER_EXIT_OPTS } from "@/motion";
import { Face, RoomHeader } from "@/features/chat/sidebar/RoomFace";
import MediaPanel from "@/features/media/MediaPanel";
import { ListenBar, ListenButton, ListenPaneHost } from "@/features/listen/ListenTogether";
import { ListenPlayer } from "@/features/listen/ListenPlayer";
import { closePane as closeListen, followListening, paneOpen as listenOpen } from "@/features/listen/listening";
import { oneOpen } from "@/utils/oneOpen";
import { customPack } from "@/features/emoji/packNames";
import { fakeListenBackend } from "@/dev/fixtures/fakeListen";
import { CallButton, CallHost } from "@/features/calls/CallStage";
import { activeCall, inFakeCall, toggleFakeCamera, toggleFakeScreen, answer, decline, inCall, joinVoice, simulateIncoming, simulateMembers, useFakeCalls } from "@/features/calls/call";

// No backend here: calls just walk through their stages. In the console,
// `hyperRing()` makes the open chat call you; `hyperDm("Jun")` has someone
// message you (their chat jumps to the top).
useFakeCalls("@me:matrix.org");
import sampleVideo from "@/dev/fixtures/sample.webm";
import Backdrop from "@/app/Backdrop";
import Welcome from "@/features/chat/Welcome";
import { devToolsPref } from "@/features/settings/prefs";
import type { ReactionChoice } from "@/features/chat/messages/reactions";
import { alertCount, notifyMenuItem, setServerChannels, unmuteMenuItems, useFakeNotifyModes } from "@/features/notifications/notifyModes";
useFakeNotifyModes();
import EmojiPicker from "@/features/emoji/EmojiPicker";
import { createEmojiAutocomplete } from "@/features/chat/composer/EmojiAutocomplete";
import { inServer, landingChannel, lastDm, rememberChannel, rememberDm } from "@/features/spaces/landing";
import { MePanel, SettingsMenu, SettingsPanel, type Category } from "@/features/settings/Settings";


// Fake "profile pictures": a background, a subject blob and a highlight, so
// the accent picker has to find the dominant colour rather than the average.
const fakeAvatar = (bg: string, subject: string, extra: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
      <rect width="64" height="64" fill="${bg}"/>
      <circle cx="32" cy="40" r="22" fill="${subject}"/>
      <circle cx="32" cy="22" r="11" fill="${extra}"/>
    </svg>`,
  )}`;

// A store, so changing your picture in Settings shows everywhere.
const [profile, setProfileStore] = createStore<Profile>({
  userId: "@me:matrix.org",
  displayName: "me",
  avatar: fakeAvatar("#3b2a5c", "#b9b0ff", "#ffe08a"),
  deviceId: "HYPERDEVICE",
  deviceKey: "q3Zt9bWm4kXv2LpR8sYc1NfH6uJe0aDg5TiO7wEy",
});

const rooms: Room[] = [
  { id: "!a", name: "Mira", unread: 3, userId: "@mira:matrix.org", avatar: fakeAvatar("#1b2433", "#ff7a59", "#ffd2b8") },
  { id: "!b", name: "Theo", userId: "@theo:matrix.org", avatar: fakeAvatar("#e9eef2", "#2f7de1", "#16324f") },
  { id: "!c", name: "Sasha", avatar: fakeAvatar("#203a26", "#8ee06d", "#f4f1de") },
  { id: "!d", name: "Jun", unread: 1, userId: "@jun:monero.social" }, // no avatar: colour from ID
  { id: "!e", name: "the other groupchat", avatar: fakeAvatar("#2a2a2a", "#777777", "#cccccc"), group: true, members: 4 },
];

// Servers: two with pictures, one without (initials), with channels, a
// category, a channel you haven't joined, and voice channels.
const fakeServers: Server[] = [
  { id: "!s1", name: "Night Owls", avatar: fakeAvatar("#101a33", "#5b8cff", "#ffe08a"), unread: 5 },
  { id: "!s2", name: "osu! club", avatar: fakeAvatar("#3a1030", "#ff66aa", "#ffffff"), unread: 0 },
  { id: "!s3", name: "Rust Dev", unread: 2 },
];
// Invites waiting in the notifications pane: a DM, a group chat, a server.
const fakeInvites = (): Invite[] => [
  { roomId: "!i1", name: "Nova", kind: "dm", members: 1, inviterId: "@nova:matrix.org", inviterName: "Nova", at: Date.now() - 4 * 60_000 },
  {
    roomId: "!i2", name: "Weekend plans", kind: "group", members: 5, topic: "Cabin trip, who's driving?",
    inviterId: "@theo:matrix.org", inviterName: "Theo", avatar: fakeAvatar("#2a1d10", "#ffb347", "#fff3d6"), at: Date.now() - 3 * 3600_000,
  },
  {
    roomId: "!i3", name: "Pixel Pals", kind: "server", members: 214, topic: "Pixel art, game jams and memes",
    inviterId: "@sasha:matrix.org", inviterName: "Sasha", avatar: fakeAvatar("#10261f", "#3ddc97", "#e8fff4"), at: Date.now() - 2 * 86400_000,
  },
];
const ch = (id: string, name: string, kind: "text" | "voice" = "text", extra: Partial<Channel> = {}): Channel => ({
  id, name, kind, joined: true, unread: 0, members: 12, via: ["matrix.org"], ...extra,
});
const fakeChannels: Record<string, ChannelCategory[]> = {
  "!s1": [
    { id: null, name: "", channels: [ch("!c1", "general", "text", { unread: 3, topic: "Say hi" }), ch("!c2", "memes", "text", { unread: 2 }), ch("!c3", "announcements", "text", { joined: false })] },
    { id: "!sub1", name: "Hangout", channels: [ch("!v1", "Lounge", "voice"), ch("!v2", "Gaming", "voice"), ch("!c4", "screenshots")] },
    { id: "!sub2", name: "Clubs", channels: [
      ch("!c9", "book-club", "text", { joined: false, members: 48, topic: "One book a month, spoilers in threads" }),
      ch("!c10", "film-night", "text", { joined: false, members: 131, topic: "Fridays, 9pm UTC" }),
      ch("!c11", "pixel-art", "text", { joined: false, members: 22 }),
      ch("!v4", "Study Room", "voice", { joined: false, members: 7 }),
    ] },
  ],
  "!s2": [{ id: null, name: "", channels: [ch("!c5", "scores"), ch("!c6", "maps"), ch("!v3", "Multi", "voice")] }],
  "!s3": [{ id: null, name: "", channels: [ch("!c7", "help", "text", { unread: 2 }), ch("!c8", "showcase")] }],
};
/** A busy channel's readers, for the stacked "seen by". */
const fakeCrowd: Room[] = "PLBRARZDIRRTLDCPRLNEAHIABKEMTGCSGSAOELSMFVBMKSSMRDGDVMAJBGS".split("").map((l, n) => ({
  id: `@reader${n}:matrix.org`, userId: `@reader${n}:matrix.org`, name: `${l}reader${n}`, avatar: null,
}));
const fakePeopleIn = (_room: string, ids: string[]): Promise<Person[]> =>
  Promise.resolve(ids.map((id) => ({ userId: id, name: id.slice(1).split(":")[0], avatar: id.includes("mira") ? rooms[0].avatar : null })));

// New chat: a few people to "find" ("@nobody:…" isn't found; Mira you already have).
const fakePeople: Record<string, UserPreview> = {
  "@ada:matrix.org": { userId: "@ada:matrix.org", displayName: "Ada", avatar: fakeAvatar("#2b1f3a", "#c77dff", "#f1e3ff") },
  "@mira:matrix.org": { userId: "@mira:matrix.org", displayName: "Mira", avatar: rooms[0].avatar, existingRoom: "!a" },
};
const fakeLookup = (id: string) =>
  new Promise<UserPreview>((ok, fail) =>
    setTimeout(() => {
      if (id.startsWith("@nobody")) return fail("No one with that Matrix ID was found");
      ok(fakePeople[id] ?? { userId: id });
    }, 500),
  );

const dot = (c: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="${c}"/></svg>`)}`;
const fakeEmoji = ["#ff6b9a", "#ffd166", "#06d6a0", "#4cc9f0", "#b9b0ff", "#f78c6b"].map((c, i) => ({
  shortcode: `blob${i}`,
  url: dot(c),
}));

// Fake emoji packs, kept in memory, with a little network delay.
const fakePacks: Packs = {
  images: fakeEmoji.map((e) => ({ shortcode: e.shortcode, mxc: "mxc://fake/" + e.shortcode, url: e.url, stickerOnly: false })),
};
const later = <T,>(v: () => T) =>
  new Promise<T>((resolve, reject) => setTimeout(() => { try { resolve(v()); } catch (e) { reject(e); } }, 350));
const copy = () => structuredClone(fakePacks);
const fakeEmojiApi: EmojiPackApi = {
  packs: () => later(copy),
  uploadSticker: async ({ file }) => URL.createObjectURL(file),
  removeCustomPack: (id) => later(() => {
    fakePacks.images = fakePacks.images.filter(i => customPack(i)?.id !== id);
    return copy();
  }),
  saveStickers: (stickers) => later(() => {
    for (const s of stickers) fakePacks.images.push({ ...s, url: s.mxc, stickerOnly: !!s.stickerPack, sticker: !!s.stickerPack });
    return copy();
  }),
  add: (file, code) => later(() => {
    let c = code, n = 2;
    while (fakePacks.images.some((p) => p.shortcode === c)) c = code + "_" + n++;
    fakePacks.images.push({ shortcode: c, mxc: "", url: URL.createObjectURL(file), stickerOnly: false });
    fakePacks.images.sort((a, b) => a.shortcode.localeCompare(b.shortcode));
    return copy();
  }),
  rename: (from, to) => later(() => {
    if (fakePacks.images.some((p) => p.shortcode === to)) throw ":" + to + ": is already in your pack";
    const p = fakePacks.images.find((p) => p.shortcode === from) as PackImage;
    p.shortcode = to;
    return copy();
  }),
  removeStickers: entries => later(() => {
    fakePacks.images = fakePacks.images.filter(i => !entries.some(e => e.shortcode === i.shortcode));
    return copy();
  }),
  renameStickerPack: (entries, to) => later(() => {
    for (const i of fakePacks.images) if (entries.some(e => e.shortcode === i.shortcode)) i.stickerPack = to;
    return copy();
  }),
  remove: (code) => later(() => {
    fakePacks.images = fakePacks.images.filter((p) => p.shortcode !== code);
    return copy();
  }),
  // 7TV: the real public API for lookups (no backend here), fake uploads.
  sevenTvPreview: async (link) => {
    const m = link.match(/(emotes|emote-sets)\/([0-9A-Za-z]{10,40})/);
    if (!m) throw "Paste a link to a 7TV emote or emote set.";
    const r = await fetch(`https://7tv.io/v3/${m[1]}/${m[2]}`);
    if (!r.ok) throw "7TV doesn't have that.";
    const j = await r.json();
    const have = new Set(fakePacks.images.map((p) => p.mxc));
    const toEmote = (e: any, name: string, flags = 0) => {
      const base = "https:" + e.host.url;
      const file = e.host.files.find((f: any) => f.name === (e.animated ? "2x.webp" : "2x.png")) ?? e.host.files[0];
      return {
        id: e.id, shortcode: name.replace(/[^\p{L}\p{N}_+-]+/gu, "_"), animated: e.animated, overlay: (e.flags & 256) !== 0 || (flags & 1) !== 0,
        previewUrl: base + "/1x.webp", fileUrl: base + "/" + file.name, mime: e.animated ? "image/webp" : "image/png",
        width: file.width, height: file.height, size: file.size, alreadyAdded: have.has("7tv:" + e.id),
      };
    };
    return m[1] === "emotes"
      ? { kind: "emote", title: j.name, by: j.owner?.display_name, emotes: [toEmote(j, j.name)] }
      : { kind: "set", title: j.name, by: j.owner?.display_name, emotes: j.emotes.map((se: any) => toEmote(se.data, se.name, se.flags)) };
  },
  sevenTvImport: async (emotes, onProgress) => {
    for (let i = 0; i < emotes.length; i++) {
      await new Promise((r) => setTimeout(r, 60));
      onProgress(i + 1, emotes.length);
    }
    for (const e of emotes) fakePacks.images.push({ shortcode: e.shortcode, mxc: "7tv:" + e.id, url: e.previewUrl, stickerOnly: false });
    fakePacks.images.sort((a, b) => a.shortcode.localeCompare(b.shortcode));
    return { packs: copy(), added: emotes.length, failed: [] };
  },
};

const emoticon = (e: { shortcode: string; url: string }) =>
  `<img data-mx-emoticon src="${e.url}" alt=":${e.shortcode}:" title=":${e.shortcode}:" height="32">`;

let n = 0;
const msg = (own: boolean, body: string): Item => ({
  id: `m${++n}`,
  sender: own ? "@me:matrix.org" : "@friend:monero.social",
  senderName: own ? "me" : "friend",
  senderAvatar: own ? null : rooms[0].avatar, // Mira's picture: compact view colours the name from it
  own,
  deletable: own,
  editable: own,
  replyable: true,
  target: `e:m${n}`,
  ts: Date.now() + n,
  kind: "text",
  body,
});

export default function Playground() {
  onCleanup(followListening(fakeListenBackend));
  // chips.ts: one of each status, and Mira going away and back
  setOnline("@theo:matrix.org", "offline");
  setOnline("@jun:monero.social", "away");
  let miraOn = true;
  const mira = setInterval(() => setOnline(rooms[0].userId!, (miraOn = !miraOn) ? "online" : "offline"), 15000);
  setOnline(rooms[0].userId!, "online");
  onCleanup(() => clearInterval(mira));
  const [current, setCurrent] = createSignal<Room | null>(location.search.includes("welcome") ? null : rooms[0]);
  // Servers: ?server opens the first one. Two people are already in Lounge.
  const [server, setServer] = createSignal<string | null>(location.search.includes("server") ? "!s1" : null);
  const [channels, setChannels] = createStore(structuredClone(fakeChannels));
  setServerChannels(fakeServers.map((s) => ({
    id: s.id,
    channels: (fakeChannels[s.id] ?? []).flatMap((c) => c.channels).filter((c) => c.joined).map((c) => c.id),
  })));
  simulateMembers("!v1", ["@mira:matrix.org", "@theo:matrix.org"], { muted: ["@theo:matrix.org"] });
  const [serverList, setServerList] = createStore<Server[]>([...fakeServers]);
  const [invites, setInvites] = createSignal<Invite[]>(fakeInvites());
  const [notificationsOpen, setNotificationsOpen] = createSignal(false);
  const openServer = () => serverList.find((s) => s.id === server());
  const [addServer, setAddServer] = createSignal(false);
  const [newChat, setNewChat] = createSignal(false);
  /** Playground: a new server with the two starter channels. */
  async function fakeCreateServer(name: string, _public: boolean, icon?: Blob) {
    await new Promise((r) => setTimeout(r, 900));
    if (/fail/i.test(name)) throw "M_FORBIDDEN: You aren't allowed to create rooms on this server";
    const id = `!new${serverList.length}`;
    setChannels(id, [{ id: null, name: "", channels: [ch(`${id}g`, "general"), ch(`${id}v`, "General", "voice")] }]);
    setServerList(serverList.length, { id, name, avatar: icon ? URL.createObjectURL(icon) : null, unread: 0 });
    return id;
  }
  async function fakeJoinServer(link: string) {
    await new Promise((r) => setTimeout(r, 700));
    if (/room/i.test(link)) return { id: "!s1", isSpace: false };
    if (!/^(https:\/\/matrix\.to\/|matrix:|[#!])/.test(link)) throw "Paste an invite link, or an address like #name:server";
    return { id: "!s2", isSpace: true };
  }
  // The open server's Lobby, over the chat (Lobby.tsx).
  const [lobby, setLobby] = createSignal(false);
  function openLobby() {
    if (lobby() && !settings()) return;
    snapshot(mainEl);
    if (settings()) setSettings(null);
    setNotificationsOpen(false);
    setLobby(true);
  }
  // The Notifications page (the rail's bell), over the chat like the Lobby.
  function openNotifications() {
    if (notificationsOpen() && !settings()) return;
    snapshot(mainEl);
    if (settings()) setSettings(null);
    setLobby(false);
    setNotificationsOpen(true);
  }
  function closeNotifications() {
    if (!notificationsOpen()) return;
    snapshot(mainEl);
    setNotificationsOpen(false);
    const under = mainEl.querySelector<HTMLElement>(".room-view:not(.pane-ghost)");
    if (under) slideIn(under, true);
  }
  /** Back to what's under the Lobby (a chat, or the welcome screen): it slides
   *  in over a frozen copy of the Lobby, as any switch does (paneSwap.ts). */
  function closeLobby() {
    if (!lobby()) return;
    snapshot(mainEl);
    setLobby(false);
    const under = mainEl.querySelector<HTMLElement>(".room-view:not(.pane-ghost)");
    if (under) slideIn(under, true);
  }
  function joinFakeChannel(c: Channel) {
    const s = openServer()!;
    for (const cat of channels[s.id]) {
      const i = cat.channels.findIndex((x) => x.id === c.id);
      if (i >= 0) setChannels(s.id, channels[s.id].indexOf(cat), "channels", i, "joined", true);
    }
  }
  function openFakeChannel(c: Channel) {
    if (lobby() && current()?.id === c.id) closeLobby(); // the chat under it
    if (notificationsOpen() && current()?.id === c.id) closeNotifications();
    const s = openServer()!;
    if (!c.joined) {
      for (const cat of channels[s.id]) {
        const i = cat.channels.findIndex((x) => x.id === c.id);
        if (i >= 0) setChannels(s.id, channels[s.id].indexOf(cat), "channels", i, "joined", true);
      }
    }
    if (c.kind === "voice" && !inCall(c.id) && !(activeCall() && !activeCall()!.voice)) {
      return void joinVoice(c.id, { server: s, channel: c });
    }
    if (current()?.id !== c.id) {
      snapshot(mainEl); // the old view (or the Lobby), for the new one to slide over
      setLobby(false);
      setNotificationsOpen(false);
      setSettings(null);
      setCurrent({ id: c.id, name: c.name, avatar: s.avatar, channel: c.kind });
      sticky.reset();
    }
    if (c.kind === "text") rememberChannel(s.id, c.id);
  }
  /** The rail: a server opens its last (or first) text channel; DMs your last DM. */
  function goTo(id: string | null) {
    if (id !== server()) setLobby(false);
    setServer(id);
    if (id) {
      const list = channels[id] ?? [];
      if (inServer(list, current()?.id)) return;
      const c = landingChannel(id, list);
      if (c) openFakeChannel(c);
      return;
    }
    if (!current()?.channel) return;
    const dm = roomList.find((r) => r.id === lastDm());
    snapshot(mainEl);
    setSettings(null);
    setNotificationsOpen(false);
    if (!dm) leaving = true;
    setCurrent(dm ?? null);
    sticky.reset();
  }
  (window as unknown as { hyperRing: () => void }).hyperRing = () => {
    const r = current();
    if (r) simulateIncoming(r.id);
  };
  const [items, setItems] = createStore<Item[]>([
    msg(false, "hey, did the build finish?"),
    msg(true, "compiling matrix-sdk… it's a big one"),
    msg(false, "try typing below, then delete a few characters"),
    { ...msg(false, "sunset.png"), kind: "image", mediaUrl: fakeAvatar("#ff9a62", "#7b3f9e", "#ffe08a") },
    { ...msg(true, "cat.jpg"), kind: "image", mediaUrl: fakeAvatar("#2a3b4c", "#e0a96d", "#fff3e0") },
    // a picture sent with text: one message, the text under it
    { ...msg(false, "beach.png"), kind: "image", mediaUrl: fakeAvatar("#4cc9f0", "#f4a261", "#fff3e0"), caption: "look at this view from today", width: 800, height: 500 },
    { ...msg(true, "mine.png"), kind: "image", mediaUrl: fakeAvatar("#b9b0ff", "#3b3470", "#fed"), caption: "same place last year", width: 600, height: 600, editable: true },
    { ...msg(false, "clip.webm"), kind: "video", mediaUrl: sampleVideo },
    msg(false, "check this out https://github.com/matrix-org/matrix-rust-sdk and https://remixicon.com"),
    { ...msg(false, "voice-1.webm"), kind: "audio", mediaUrl: "" },
    { ...msg(true, "New CV.pdf"), kind: "file", mediaUrl: "data:application/pdf;base64,JVBERi0xLjQKJSBwbGF5Z3JvdW5kCg==", mime: "application/pdf", size: 184_320 },
    { ...msg(false, "game-jam-build.zip"), kind: "file", mediaUrl: "data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==", size: 48_200_000 },
    // emoji on their own (big, no bubble) next to emoji inside text (normal)
    { ...msg(true, ":blob0:"), html: emoticon(fakeEmoji[0]) },
    {
      ...msg(false, "😂"),
      reactions: [
        { key: "😂", count: 2, mine: true, senders: ["@me:matrix.org", "@friend:monero.social"] },
        { key: "mxc://fake/blob4", url: dot("#b9b0ff"), count: 1, mine: false, senders: ["@friend:monero.social"] },
      ],
    },
    { ...msg(false, "🔥 🔥 🔥") },
    { ...msg(true, ":blob2: :blob3:"), html: emoticon(fakeEmoji[2]) + " " + emoticon(fakeEmoji[3]) },
    ...(() => {
      // a reply to it
      const ha: Item = { ...msg(false, "ha :blob1: nice"), html: "ha " + emoticon(fakeEmoji[1]) + " nice" };
      const reply: Item = { ...msg(true, "same"), replyTo: { target: ha.target!, sender: ha.sender, senderName: ha.senderName, body: ha.body, kind: "text" } };
      return [ha, reply];
    })(),
    { ...msg(true, "🇬🇧 👍🏽 👨‍👩‍👧") },
    // enhanced embeds: a repo link on its own, and two in one message
    msg(true, "https://github.com/tauri-apps/tauri"),
    msg(false, "also look at https://github.com/solidjs/solid and https://github.com/atom/atom."),
    // formatted (HTML) link, as Cinny sends them, and a repo that does not exist (link stays)
    { ...msg(true, "this one: https://github.com/microsoft/vscode"), html: 'this one: <a href="https://github.com/microsoft/vscode">https://github.com/microsoft/vscode</a>' },
    msg(false, "broken https://github.com/hyper-nobody-xyz/does-not-exist-123"),
    // YouTube: a link on its own, a short link with text
    msg(true, "https://www.youtube.com/watch?v=bEJ97p1SPtE"),
    msg(false, "lol watch this https://youtu.be/dQw4w9WgXcQ?t=10"),
    // markdown, and a code block
    msg(false, "**Markdown** works *too*, with ~~less~~ `inline code` and [links](https://matrix.org)\n# A heading\n> a quote\n> on two lines\n- one\n- two\n  - and inside it\n1. first\n2. second"),
    msg(true, "try this:\n```ts\n// Greets everyone, once.\nexport function greet(names: string[], loud = false) {\n  const seen = new Set<string>();\n\n  for (const name of names) {\n    if (seen.has(name)) continue;\n    seen.add(name);\n    console.log(loud ? `HI ${name.toUpperCase()}!` : `hi ${name}`);\n  }\n  return seen.size; // 0 if nobody came\n}\n```\nlooks good?"),
  ]);
  // A draft per chat, as in Composer.tsx (drafts.ts).
  const draftKey = () => current()?.id ?? "";
  const [text, setShown] = createSignal(draftFor(draftKey()));
  const setText = (value: string) => {
    setShown(value);
    saveDraft(draftKey(), value);
  };
  createEffect(on(draftKey, (id) => setShown(draftFor(id)), { defer: true }));
  const pickerFx = createExitable(PICKER_EXIT, PICKER_EXIT_OPTS);
  const picker = pickerFx.open;
  const setPicker = pickerFx.set;
  let pickerEl: HTMLDivElement | undefined;
  let pickerButton: HTMLButtonElement | undefined;
  onClickOutside(() => [pickerEl, pickerButton], () => setPicker(false), ".context-menu"); // its right-click menu is part of it
  const [mediaOpen, setMediaOpen] = createSignal(false);
  // Still on screen: stays true while the panel slides away after closing.
  const [mediaShown, setMediaShown] = createSignal(false);
  const [chatSetOpen, setChatSetOpen] = createSignal(false);
  const [chatSetShown, setChatSetShown] = createSignal(false);
  const [serverSetOpen, setServerSetOpen] = createSignal(false);
  const [serverSetShown, setServerSetShown] = createSignal(false);
  const canManage = () => {
    const id = server();
    if (!id) return false;
    const d = detailsFor(id);
    return d.canRename || d.canSetAvatar || d.canSetTopic;
  };
  oneOpen(
    [listenOpen, closeListen],
    [mediaOpen, () => setMediaOpen(false)],
    [chatSetOpen, () => setChatSetOpen(false)],
    [serverSetOpen, () => setServerSetOpen(false)],
  );
  createEffect(on(server, () => (setServerSetOpen(false), setServerSetShown(false))));
  // Going to another chat or page closes the panes.
  createEffect(on([() => current()?.id, () => settings() !== null, lobby, notificationsOpen], () => {
    closeListen();
    setMediaOpen(false); setMediaShown(false);
    setChatSetOpen(false); setChatSetShown(false);
  }, { defer: true }));
  // Fake "Mira is typing": on for a few seconds, off for a few.
  const [peerTyping, setPeerTyping] = createSignal<string[]>([]);
  const typingTimer = setInterval(() => setPeerTyping((t) => (t.length ? [] : ["Mira"])), 3500);
  onCleanup(() => clearInterval(typingTimer));
  const [settings, setSettings] = createSignal<Category | null>((new URLSearchParams(location.search).get("settings") as Category | null) ?? null);
  const [menuShown, setMenuShown] = createSignal(settings() !== null);
  // `?many`: hundreds of contacts, to check the list scrolls and stays quick.
  const extra: Room[] = location.search.includes("many")
    ? Array.from({ length: 300 }, (_, i) => ({ id: `!many${i}`, name: `Contact ${i + 1}`, userId: `@contact${i}:matrix.org` }))
    : [];
  const [roomList, setRoomList] = createStore<Room[]>([...rooms, ...extra]);
  /** Something happened in a DM: to the top of the list, unless you're in it, like the real app. */
  function bumpRoom(id: string, unread = false) {
    const room = roomList.find((r) => r.id === id);
    if (!room) return;
    const moved = { ...room, unread: (room.unread ?? 0) + (unread && current()?.id !== id ? 1 : 0) };
    const list = current()?.id === id ? roomList.map((r) => (r.id === id ? moved : r)) : [moved, ...roomList.filter((r) => r.id !== id)];
    setRoomList(reconcile(list, { key: "id" }));
  }
  // Chat settings (the cog), made up: a group with a few people (you're its
  // admin), DMs with just the two of you. Changes stick for the session.
  const fakeDetails = new Map<string, RoomDetails>();
  const person = (userId: string, name: string, role: Member["role"] = ""): Member => ({ userId, name, role, invited: false });
  function detailsFor(id: string): RoomDetails {
    let d = fakeDetails.get(id);
    if (d) return d;
    // A server: you own Night Owls and Rust Dev, not osu! club (no cog there).
    const srv = serverList.find((x) => x.id === id);
    if (srv) {
      const mine = srv.id !== "!s2";
      d = {
        id, displayName: srv.name, name: srv.name, topic: "Late-night chats and co-op games.", avatar: srv.avatar ?? null,
        direct: false, encrypted: false,
        members: [person("@me:matrix.org", "me", mine ? "admin" : ""), person("@mira:matrix.org", "Mira", mine ? "mod" : "admin"), person("@theo:matrix.org", "Theo"), person("@friend:monero.social", "friend")],
        canRename: mine, canSetTopic: mine, canSetAvatar: mine, canInvite: true, canDelete: mine,
      };
      fakeDetails.set(id, d);
      return d;
    }
    const room = roomList.find((r) => r.id === id);
    const name = room?.name ?? id;
    const me = person("@me:matrix.org", "me", room?.group ? "admin" : "");
    const members = room?.group
      ? id === "!e"
        ? [me, person("@mira:matrix.org", "Mira"), person("@theo:matrix.org", "Theo", "mod"), person("@friend:monero.social", "friend")]
        : [me]
      : [me, person(room?.userId ?? `@${name.toLowerCase()}:matrix.org`, name)];
    d = {
      id, displayName: name, name: room?.group ? name : null, topic: null, avatar: room?.avatar ?? null,
      direct: !room?.group, encrypted: true, members,
      canRename: true, canSetTopic: true, canSetAvatar: true, canInvite: true,
    };
    fakeDetails.set(id, d);
    return d;
  }
  const slow = () => new Promise((r) => setTimeout(r, 400));
  const fakeRoomApi: RoomSettingsApi = {
    details: async (id) => ({ ...detailsFor(id) }),
    rename: async (id, name) => {
      await slow();
      if (/fail/i.test(name)) throw "M_FORBIDDEN: You don't have permission to rename this room";
      fakeDetails.set(id, { ...detailsFor(id), name, displayName: name });
      setRoomList((r) => r.id === id, "name", name);
      setServerList((x) => x.id === id, "name", name);
    },
    setTopic: async (id, topic) => {
      await slow();
      fakeDetails.set(id, { ...detailsFor(id), topic });
    },
    setAvatar: async (id, image) => {
      await slow();
      const url = URL.createObjectURL(image);
      fakeDetails.set(id, { ...detailsFor(id), avatar: url });
      setRoomList((r) => r.id === id, "avatar", url);
      setServerList((x) => x.id === id, "avatar", url);
      return url;
    },
    invite: async (id, userId) => {
      await slow();
      if (/nobody/i.test(userId)) throw "M_NOT_FOUND: Unknown user";
      const d = detailsFor(id);
      fakeDetails.set(id, { ...d, members: [...d.members, { ...person(userId, userId.slice(1).split(":")[0]), invited: true }] });
      setRoomList((r) => r.id === id, "members", d.members.length + 1);
    },
    leave: async () => {
      await slow();
    },
    deleteServer: async () => {
      await slow();
    },
  };
  // Developer tools: a group with only you in it.
  function createTestGroup() {
    const n = roomList.filter((r) => r.name.startsWith("Test group")).length + 1;
    const room: Room = { id: `!test${n}`, name: `Test group ${n}`, group: true, members: 1 };
    setRoomList(reconcile([room, ...roomList], { key: "id" }));
    setServer(null);
    snapshot(mainEl);
    setSettings(null);
    setCurrent(room);
    sticky.reset();
  }
  const devMenu = (room?: Room): MenuItem[] =>
    devToolsPref()
      ? [
          ...(room
            ? [
                { label: "Test new message", icon: "code" as const, run: () => bumpRoom(room.id, true) },
                { label: "Receive fake call", icon: "code" as const, run: () => simulateIncoming(room.id, { userId: room.userId ?? room.id, name: room.name }) },
              ]
            : []),
          ...(activeCall()
            ? [{ label: callStatsShown() ? "Hide call stats" : "Show call stats", icon: "code" as const, hint: "Video quality in the call", run: toggleCallStats }]
            : []),
          ...(inFakeCall()
            ? [
                { label: "Toggle their camera", icon: "code" as const, hint: "In the fake call", run: toggleFakeCamera },
                { label: "Toggle their screen share", icon: "code" as const, hint: "In the fake call", run: toggleFakeScreen },
              ]
            : []),
          { label: "Add fake invite", icon: "code", hint: "A random chat or server invite", run: () => setInvites((all) => [randomInvite(), ...all]) },
          { label: "Create test group", icon: "code", run: createTestGroup },
          { label: "Show login screen", icon: "code", run: openLoginPreview },
          { label: verifyBannerPreview() ? "Hide verify banner" : "Show verify banner", icon: "code", run: toggleVerifyBannerPreview },
          { label: backupBannerPreview() ? "Hide backup banner" : "Show backup banner", icon: "code", hint: "Security Key setup (made-up key)", run: toggleBackupBannerPreview },
          { label: reconnectingPreview() ? "Hide reconnecting" : "Show reconnecting", icon: "code", run: toggleReconnectingPreview },
        ]
      : [];
  function openDm(room: Room) {
    if (settings() && room.id === current()?.id) return closeSettings();
    if (notificationsOpen() && room.id === current()?.id) return closeNotifications();
    if (room.id === current()?.id) return;
    snapshot(mainEl);
    setSettings(null);
    setNotificationsOpen(false);
    setCurrent(room);
    setRoomList((r) => r.id === room.id, "unread", 0);
    rememberDm(room.id);
    sticky.reset();
  }
  // A call ringing from a chat you're not in: a toast, as in the app.
  const callerRoom = () => {
    const c = activeCall();
    return c?.stage === "incoming" && c.roomId !== current()?.id ? roomList.find((r) => r.id === c.roomId) : undefined;
  };
  (window as unknown as { hyperDm: (name: string) => void }).hyperDm = (name) => {
    const room = roomList.find((r) => r.name.toLowerCase().startsWith(name.toLowerCase()));
    if (room) bumpRoom(room.id, true);
  };
  async function startFakeChat(u: UserPreview) {
    await new Promise((r) => setTimeout(r, 600));
    let room = roomList.find((r) => r.id === u.existingRoom);
    if (!room) {
      room = { id: `!new${roomList.length}`, name: u.displayName ?? u.userId, avatar: u.avatar, userId: u.userId };
      setRoomList(roomList.length, room);
    }
    if (room.id === current()?.id) return;
    snapshot(mainEl);
    setSettings(null);
    setNotificationsOpen(false);
    setCurrent(room);
    sticky.reset();
  }
  function openSettings(cat: Category = "account") {
    if (settings() === cat) return;
    snapshot(mainEl);
    setMediaOpen(false);
    setChatSetOpen(false);
    setChatSetShown(false);
    setMediaShown(false);
    setSettings(cat);
    setMenuShown(true);
  }
  function closeSettings() {
    if (!settings()) return;
    if (!current()) leaving = true;
    snapshot(mainEl);
    setSettings(null);
    sticky.reset();
  }
  let leaving = false;
  onEscapeBack(() => {
    if (settings()) return closeSettings();
    // The Lobby goes to the welcome screen too, like a chat does (it slides off as one).
    if (lobby() && !current()) {
      closeLobby();
      return true;
    }
    if (notificationsOpen() && !current()) {
      closeNotifications();
      return true;
    }
    if (!current()) return;
    leaving = true;
    snapshot(mainEl);
    setLobby(false);
    setNotificationsOpen(false);
    setMediaOpen(false);
    setChatSetOpen(false);
    setChatSetShown(false);
    setMediaShown(false);
    setCurrent(null);
  });
  let live = false;
  setTimeout(() => (live = true));
  const sticky = createStickyScroll();
  let fx: FxHandle | undefined;
  let input!: HTMLTextAreaElement;
  let mainEl!: HTMLElement;

  function push(m: Item) {
    sticky.update(() => setItems(items.length, m));
  }

  // Reactions and replies, made up. Your custom emoji as the app has them.
  const customEmoji: Emoji[] = fakeEmoji.map((e) => ({ ...e, mxc: `mxc://fake/${e.shortcode}`, pack: "Blobs" }));
  const suggest = createEmojiAutocomplete({ text, setText, input: () => input, emojis: () => customEmoji });
  function fakeReact(it: Item, c: ReactionChoice) {
    const list = [...(it.reactions ?? [])];
    const i = list.findIndex((r) => r.key === c.key);
    const me = "@me:matrix.org";
    if (i < 0) list.push({ key: c.key, url: c.url, count: 1, mine: true, senders: [me] });
    else if (list[i].mine) {
      const senders = list[i].senders.filter((u) => u !== me);
      if (senders.length) list[i] = { ...list[i], mine: false, count: senders.length, senders };
      else list.splice(i, 1);
    } else list[i] = { ...list[i], mine: true, count: list[i].count + 1, senders: [...list[i].senders, me] };
    setItems((x) => x.id === it.id, "reactions", list);
  }
  const [replying, setReplying] = createSignal<Item | null>(null);
  function jumpTo(target: string) {
    const it = items.find((i) => i.target === target);
    const el = it && document.querySelector<HTMLElement>(`.timeline [data-id="${CSS.escape(it.id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  }

  // Fake history: each call adds a few older messages (some with media) above.
  let page = 0;
  const morePages = () => page < 10; // a call, so Solid re-reads it (a bare `page < 10` prop is fixed)
  async function loadOlder() {
    await new Promise((r) => setTimeout(r, 300));
    page++;
    const t = Date.now() - page * 86_400_000; // a day per page, so day dividers show
    const older: Item[] = [
      { ...msg(false, `old message ${page}a`), ts: t },
      { ...msg(true, `photo-${page}.png`), ts: t + 1, kind: "image", mediaUrl: fakeAvatar("#334", "#" + ((page * 47) % 900 + 100), "#fed") },
      { ...msg(false, `see https://example.org/${page}`), ts: t + 2 },
      { ...msg(true, `old message ${page}b`), ts: t + 3 },
    ];
    sticky.update(() => setItems((list) => [...older, ...list]));
  }

  // ten fake pages, then the "start of the chat"
  const olderLoader = createOlderLoader({ load: loadOlder, atStart: () => page >= 10 });

  const [editingId, setEditingId] = createSignal<string | null>(null);

  // files waiting to send; the playground's pretend server takes up to 100 MB
  setUploadLimit(1024 * 1024 * 1024); // what matrix.org reports
  setUploadHomeserver("https://matrix.org"); // so the plan picked in Account settings applies
  const [error, setError] = createSignal<string | null>(null);
  const files = createAttachments();
  let composerEl!: HTMLDivElement;
  let fileInput!: HTMLInputElement;
  function send() {
    const body = text().trim();
    if (!body && !files.pending().length) return;
    const command = files.pending().length ? null : runCommand(body);
    setError(command && "error" in command ? command.error : null);
    if (command && "error" in command) return;
    for (const p of files.take()) {
      push({
        ...msg(true, p.file.name),
        kind: p.url ? "image" : "file",
        mediaUrl: p.url ?? URL.createObjectURL(p.file),
        mime: p.file.type || null,
        size: p.file.size,
      });
    }
    if (!body) return;
    fx?.launch();
    setText("");
    const r = replying();
    setReplying(null);
    push({
      ...msg(true, command ? gameText(command.game) : body),
      ...(command ? { game: command.game, editable: false } : {}),
      replyTo: r && { target: r.target!, sender: r.sender, senderName: r.senderName, body: r.kind === "image" ? "Photo" : r.body, kind: r.kind },
    });
    const room = current();
    if (room && !room.channel) bumpRoom(room.id);
    // They play along.
    const theirs = command && runCommand(body);
    if (theirs && "game" in theirs) setTimeout(() => push({ ...msg(false, gameText(theirs.game)), game: theirs.game }), 2200);
    else setTimeout(() => push(msg(false, "nice ✨")), 900);
  }

  return (
    <div class="chat">
      <Backdrop />
      <ServerRail
        servers={serverList}
        active={server()}
        dmUnread={roomList.reduce((n, r) => n + (r.unread ?? 0), invites().length)}
        unreadOf={(s) =>
          (channels[s.id] ?? []).flatMap((c) => c.channels).filter((c) => c.joined)
            .reduce((n, c) => n + alertCount({ id: c.id, unread: c.unread }), 0)
        }
        menu={(s) => [
          notifyMenuItem(s.id),
          {
            label: "Leave server",
            icon: "logout",
            danger: true,
            confirm: "Click again to leave",
            run: () => {
              setServerList(serverList.filter((x) => x.id !== s.id));
              if (server() === s.id) goTo(null);
            },
          },
          ...unmuteMenuItems(s.id, s.name),
        ]}
        dmMenu={() => [unhideMenuItem(roomList)]}
        onSelect={(id) => {
          closeSettings();
          const before = current();
          goTo(id);
          // nothing new opened (the server or DM you're in): slide back to it
          if (notificationsOpen() && current() === before) closeNotifications();
        }}
        onAddServer={() => setAddServer(true)}
      />
      <aside class="sidebar">
        <div class="sidebar-body">
          <Show when={openServer()}>
            {(s) => (
              <ChannelList
                server={s()}
                categories={channels[s().id]}
                unreads={{}}
                currentId={settings() ? undefined : current()?.id}
                me={{ id: profile.userId, userId: profile.userId, name: profile.displayName ?? "me", avatar: profile.avatar }}
                people={fakePeopleIn}
                onSelect={openFakeChannel}
                lobbyOpen={lobby() && !settings()}
                onLobby={() => (lobby() && !settings() ? closeLobby() : openLobby())}
                settingsOpen={serverSetOpen()}
                onSettings={
                  canManage()
                    ? () => {
                        setServerSetOpen(!serverSetOpen());
                        if (serverSetOpen()) setServerSetShown(true);
                      }
                    : undefined
                }
              />
            )}
          </Show>
          <Show when={!openServer()}>
          <DmSidebar
            rooms={visibleChats(roomList)}
            all={roomList}
            onNewChat={() => setNewChat(true)}
            invites={{
              open: notificationsOpen() && !settings(),
              count: invites().length,
              onToggle: () => (notificationsOpen() && !settings() ? closeNotifications() : openNotifications()),
              menu: () => devMenu(),
            }}
            currentId={settings() || notificationsOpen() ? undefined : current()?.id}
            empty={<EmptyChats hidden={hiddenCount(roomList)} onNewChat={() => setNewChat(true)} onUnhide={unhideAll} />}
            menu={(room) => [
              notifyMenuItem(room.id),
              {
                label: "Hide until new message",
                icon: "close",
                run: () => {
                  hideChat(room);
                  if (current()?.id !== room.id) return;
                  leaving = true;
                  snapshot(mainEl);
                  setCurrent(null);
                },
              },
              ...devMenu(room),
              ...unmuteMenuItems(room.id, room.name),
            ]}
            listMenu={() => devMenu()}
            onSelect={openDm}
          />
          </Show>
          <Show when={menuShown()}>
            <SettingsMenu
              open={settings() !== null}
              active={settings()}
              onSelect={openSettings}
              onGone={() => setMenuShown(false)}
            />
          </Show>
        </div>
      </aside>
      {/* a floating box under the rail and the sidebar: your call, the music, then you */}
      <div class="sidebar-card">
        <VoiceBar
          onOpen={(w) => {
            setServer(w.server.id);
            openFakeChannel(w.channel);
          }}
          chat={(id) => roomList.find((r) => r.id === id)}
          onOpenChat={(id) => {
            const dm = roomList.find((r) => r.id === id);
            if (!dm) return;
            setServer(null);
            openDm(dm);
          }}
        />
        <ListenBar />
        <MePanel
          profile={profile}
          settingsOpen={settings() !== null}
          onSettings={() => (settings() ? closeSettings() : openSettings())}
          status={
            <Show when={reconnectingPreview()}>
              <span class="sync-status"><span class="sync-spinner" aria-hidden="true" />Reconnecting…</span>
            </Show>
          }
        />
      </div>
      <main class="main" ref={mainEl}>
        <Show when={verifyBannerPreview()}>
          <RecoveryBanner preview onDone={() => {}} onClose={() => setVerifyBannerPreview(false)} />
        </Show>
        <Show when={backupBannerPreview()}>
          <BackupBanner preview onDone={() => setBackupBannerPreview(false)} onClose={() => setBackupBannerPreview(false)} />
        </Show>
        <Show when={notificationsOpen() && !settings()}>
          <div class="room-view notifications-view" ref={slideIn}>
            <Notifications
              invites={invites()}
              onAccept={async (inv) => {
                await new Promise((r) => setTimeout(r, 600));
                setInvites((all) => all.filter((i) => i.roomId !== inv.roomId));
                if (inv.kind === "server") {
                  setServerList([...serverList, { id: inv.roomId, name: inv.name, avatar: inv.avatar ?? undefined, unread: 0 }]);
                  setChannels(inv.roomId, [
                    { id: null, name: "", channels: [ch(`${inv.roomId}g`, "general", "text", { topic: inv.topic ?? undefined })] },
                  ]);
                  goTo(inv.roomId); // its #general slides in over this page
                  return;
                }
                const room: Room = {
                  id: inv.roomId, name: inv.name, avatar: inv.avatar ?? inv.inviterAvatar, group: inv.kind === "group",
                  userId: inv.kind === "dm" ? inv.inviterId : undefined, members: inv.members + 1,
                };
                setRoomList([room, ...roomList]);
                setServer(null);
                openDm(room); // slides in over this page
              }}
              onDecline={async (inv) => {
                await new Promise((r) => setTimeout(r, 400));
                setInvites((all) => all.filter((i) => i.roomId !== inv.roomId));
              }}
            />
          </div>
        </Show>
        <Show when={lobby() && !settings() ? openServer() : undefined} keyed>
          {(s) => (
            <div class="room-view lobby-view" ref={slideIn}>
              <Lobby
                server={s}
                categories={channels[s.id]}
                onOpen={openFakeChannel}
                onJoin={async (ch) => {
                  await new Promise((r) => setTimeout(r, 600));
                  joinFakeChannel(ch);
                }}
              />
            </div>
          )}
        </Show>
        <Show when={settings()} keyed>
          {(cat) => (
            <div class="room-view" ref={slideIn}>
              <SettingsPanel
                category={cat}
                profile={profile}
                homeserver="https://matrix.org"
                recovery="Enabled"
                emoji={fakeEmojiApi}
                onEmojisChanged={() => {}}
                onSignOut={() => alert("signed out (playground)")}
                onVerify={async () => alert("verification request sent (playground)")}
                devices={fakeDevices}
                changeAvatar={async (image) => {
                  await new Promise((r) => setTimeout(r, 900));
                  setProfileStore("avatar", URL.createObjectURL(image));
                }}
                changeName={async (name) => {
                  await new Promise((r) => setTimeout(r, 500));
                  setProfileStore("displayName", name || undefined);
                }}
              />
            </div>
          )}
        </Show>
        <Show when={settings() ? null : current()} keyed fallback={<Show when={!settings()}><div class="room-view welcome-view" ref={(el) => { if (leaving) { leaving = false; slideIn(el); } }}><Welcome chats={rooms.length} unread={rooms.reduce((n, r) => n + (r.unread ?? 0), 0)} /></div></Show>}>
          {(room) => (
            <div class="room-view" ref={slideIn}>
              <RoomHeader
                room={roomList.find((r) => r.id === room.id) ?? room}
                typing={peerTyping()}
                actions={<>
                  <Show when={room.channel !== "text"}>
                    <CallButton roomId={room.id} voice={room.channel === "voice"} />
                  </Show>
                  <ListenButton roomId={room.id} name={room.name} />
                  <button class="icon glass" title="Media" data-media-toggle aria-pressed={mediaOpen()} onClick={() => {
                    setMediaOpen(!mediaOpen());
                    if (mediaOpen()) setMediaShown(true);
                  }}>
                    <Icon name="gallery" />
                  </button>
                  <Show when={!room.channel}>
                    <button
                      class="icon glass"
                      title={room.group ? "Group settings" : "Chat settings"}
                      data-room-settings-toggle
                      aria-pressed={chatSetOpen()}
                      onClick={() => {
                        setChatSetOpen(!chatSetOpen());
                        if (chatSetOpen()) setChatSetShown(true);
                      }}
                    >
                      <Icon name="settings" />
                    </button>
                  </Show>
                </>}
              />
              <CallHost room={room} me={{ id: "@me:matrix.org", userId: "@me:matrix.org", name: "me" }} />
              <div class="room-body" classList={{ "pane-open": listenOpen() || mediaOpen() || chatSetOpen() || serverSetOpen() }}>
              <div
                class="timeline"
                ref={(el) => {
                  sticky.scrollRef(el);
                  olderLoader.ref(el);
                }}
                onScroll={() => {
                  sticky.onScroll();
                  olderLoader.check();
                }}
              >
                <div class="timeline-content" ref={sticky.contentRef}>
                  <p class="older muted">{olderLoader.loading() ? "Loading older messages…" : page >= 10 ? "This is the start of your conversation." : ""}</p>
                  <For each={items}>
                    {(item, i) => (
                      <>
                      <Show when={startsDay(items[i() - 1], item)}>
                        <DayDivider ts={item.ts} />
                      </Show>
                      <Message
                        item={item}
                        me="@me:matrix.org"
                        animate={live && Date.now() - item.ts < 1000}
                        grouped={continues(items[i() - 1], item)}
                        followed={continues(item, items[i() + 1])}
                        // Fake receipt: the contact has read your newest message.
                        seen={
                          // a channel: lots of people have read the newest message (stacked faces and a count)
                          current()?.channel && i() === items.length - 1
                            ? fakeCrowd
                            : item.own && !items.slice(i() + 1).some((x) => x.own) && current() ? [current()!] : undefined
                        }
                        onDelete={(it) =>
                          setItems((x) => x.id === it.id, { kind: "deleted", body: "Message deleted", html: null, mediaUrl: null, deletable: false, editable: false })
                        }
                        // The fake "friend" is whoever's chat is open: their name takes that chat's glow.
                        avatarOf={(u) => (u === "@friend:monero.social" ? current()?.avatar : undefined)}
                        onEdit={(it) => setEditingId(it.id)}
                        onReact={fakeReact}
                        onReply={(it) => {
                          setEditingId(null);
                          setReplying(it);
                          input.focus();
                        }}
                        onJumpTo={jumpTo}
                        emojis={customEmoji}
                        nameOf={(u) => (u === "@me:matrix.org" ? "You" : u === "@friend:monero.social" ? "friend" : u)}
                        editing={editingId() === item.id}
                        onEditDone={(it, t) => {
                          setEditingId(null);
                          input.focus();
                          const body = t?.trim();
                          if (body === "" && it.caption == null)
                            return setItems((x) => x.id === it.id, { kind: "deleted", body: "Message deleted", html: null, mediaUrl: null, deletable: false, editable: false });
                          if (!body || body === (it.caption ?? it.body)) return;
                          if (it.caption != null) setItems((x) => x.id === it.id, { caption: body, html: null, edited: true });
                          else setItems((x) => x.id === it.id, { body, html: null, edited: true });
                        }}
                      />
                      </>
                    )}
                  </For>
                </div>
              </div>
              <div class="composer" ref={composerEl}>
                <DropZone
                  anchor={() => composerEl}
                  onFiles={(f) => {
                    files.add(f);
                    input.focus();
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
                    <EmojiPicker
                      emojis={customEmoji}
                      onPick={(e) => {
                        setText(text() + (e.shortcode ? `:${e.shortcode}:` : e.key));
                        setPicker(false);
                        input.focus();
                      }}
                    />
                  </div>
                </Show>
                {suggest.view()}
                <div class="composer-box">
                <Show when={replying()}>
                  {(r) => (
                    <div class="composer-reply">
                      <Icon name="reply" />
                      <span>Replying to</span>
                      <strong>{r().own ? "yourself" : r().senderName ?? r().sender}</strong>
                      <span class="composer-reply-text">{r().kind === "image" ? "Photo" : r().body}</span>
                      <button class="icon" title="Cancel reply (Esc)" aria-label="Cancel reply" onClick={() => setReplying(null)}>
                        <Icon name="close" />
                      </button>
                    </div>
                  )}
                </Show>
                <Show when={error()}>
                  <p class="error pad" onClick={() => setError(null)}>{error()}</p>
                </Show>
                {files.tray()}
                <div class="row">
                  <button class="icon" title="Emoji" ref={pickerButton} onClick={() => setPicker(!picker())}>
                    <Icon name="emotion" />
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    hidden
                    onChange={(e) => {
                      files.add([...(e.currentTarget.files ?? [])]);
                      e.currentTarget.value = "";
                    }}
                  />
                  <FxTextarea
                    ref={(el) => (input = el)}
                    handle={(h) => (fx = h)}
                    placeholder="Message"
                    value={text()}
                    onValue={(v) => {
                      const prev = text();
                      setText(v);
                      if (!typingCode(input)) suggest.onTyped(prev, v);
                    }}
                    onPaste={(e) => pasteCode(e, input)}
                    onKeyDown={(e) => {
                      if (suggest.onKeyDown(e)) return;
                      if (e.key === "Enter" && !e.shiftKey) {
                        if (typingCode(input)) return;
                        e.preventDefault();
                        send();
                      } else if (e.key === "Escape" && replying()) {
                        e.preventDefault();
                        setReplying(null);
                      } else if (e.key === "ArrowUp" && !text()) {
                        const last = [...items].reverse().find((x) => x.editable);
                        if (last) {
                          e.preventDefault();
                          setEditingId(last.id);
                        }
                      }
                    }}
                  />
                  <button class="icon" title={attachTitle()} aria-label="Attach files" onClick={() => fileInput.click()}>
                    <Icon name="attachment" />
                  </button>
                  <button class="icon" title="Record voice note">
                    <Icon name="mic" />
                  </button>
                  <button class="icon primary" title="Send" onClick={send} disabled={!text().trim() && !files.pending().length}>
                    <Icon name="send" />
                  </button>
                </div>
                </div>
              </div>
              <Show when={!lobby() && !notificationsOpen()}><ListenPaneHost /></Show>
              <Show when={mediaShown()}>
                <MediaPanel
                  open={mediaOpen()}
                  onGone={() => setMediaShown(false)}
                  items={items}
                  canLoadOlder={morePages()} // stops where "This is the start of your conversation." shows
                  onLoadOlder={loadOlder}
                  onOpenLink={(url) => window.open(url)}
                  onClose={() => setMediaOpen(false)}
                />
              </Show>
              <Show when={chatSetShown()}>
                <RoomSettings
                  room={roomList.find((r) => r.id === room.id) ?? room}
                  api={fakeRoomApi}
                  myServer="matrix.org"
                  suggest={roomList.filter((r) => !r.group && !r.channel).map((r) => ({ ...r, userId: r.userId ?? `@${r.name.toLowerCase()}:matrix.org` }))}
                  me="@me:matrix.org"
                  open={chatSetOpen()}
                  onClose={() => setChatSetOpen(false)}
                  onGone={() => setChatSetShown(false)}
                  onLeft={() => {
                    setRoomList(reconcile(roomList.filter((r) => r.id !== room.id), { key: "id" }));
                    leaving = true;
                    snapshot(mainEl);
                    setChatSetOpen(false);
                    setChatSetShown(false);
                    setCurrent(null);
                  }}
                />
              </Show>
              <Show when={serverSetShown() && openServer()}>
                {(sv) => (
                  <RoomSettings
                    server
                    room={{ id: sv().id, name: sv().name, avatar: sv().avatar, group: true }}
                    api={fakeRoomApi}
                    myServer="matrix.org"
                    suggest={roomList.filter((r) => !r.group && !r.channel).map((r) => ({ ...r, userId: r.userId ?? `@${r.name.toLowerCase()}:matrix.org` }))}
                    me="@me:matrix.org"
                    open={serverSetOpen()}
                    onClose={() => setServerSetOpen(false)}
                    onGone={() => setServerSetShown(false)}
                    onLeft={() => {
                      const id = sv().id;
                      setServerSetOpen(false);
                      goTo(null);
                      setServerList(serverList.filter((x) => x.id !== id));
                    }}
                  />
                )}
              </Show>
              </div>
            </div>
          )}
        </Show>
        <Show when={settings() || !current() || lobby() || notificationsOpen()}><ListenPaneHost /></Show>
      </main>
      <ListenPlayer />

      <Show when={location.search.includes("verify")}>
        <Verification
          demo={{
            stage: "emojis",
            device: "Cinny on Firefox",
            emojis: [
              { symbol: "🐶", description: "Dog" },
              { symbol: "🔑", description: "Key" },
              { symbol: "🎸", description: "Guitar" },
              { symbol: "🌵", description: "Cactus" },
              { symbol: "🚀", description: "Rocket" },
              { symbol: "🍄", description: "Mushroom" },
              { symbol: "📕", description: "Book" },
            ],
          }}
        />
      </Show>
      <AddServer
        open={addServer()}
        onClose={() => setAddServer(false)}
        me="me"
        create={fakeCreateServer}
        join={fakeJoinServer}
        onDone={(id) => {
          setAddServer(false);
          closeSettings();
          goTo(id);
        }}
      />
      <NewChat
        open={newChat()}
        onClose={() => setNewChat(false)}
        myServer="matrix.org"
        lookup={fakeLookup}
        start={async (u) => {
          closeSettings();
          setServer(null);
          await startFakeChat(u);
          setNewChat(false);
        }}
      />
      <Show when={callerRoom()}>
        {(r) => (
          <div class="call-toast" role="alertdialog" aria-label={`${r().name} is calling`}>
            <Face room={r()} />
            <span class="call-toast-text">{r().name} is calling…</span>
            <button class="call-toast-decline" onClick={decline}>Decline</button>
            <button
              class="call-toast-answer"
              onClick={() => {
                setServer(null);
                openDm(r());
                answer();
              }}
            >
              Answer
            </button>
          </div>
        )}
      </Show>
      <LightboxHost />
      <LoginPreview />
      <ContextMenuHost />
    </div>
  );
}
