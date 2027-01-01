import { createTimeline } from "./timeline/createTimeline";
import { createReadReceipts } from "./timeline/readReceipts";
import { createSpaces } from "@/features/spaces/createSpaces";
import { createChannelCounts } from "@/features/notifications/channelCounts";
import { createInvites } from "@/features/notifications/invites";
import { createRoomDrafts } from "@/features/chat/composer/roomDrafts";
import { createEffect, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { openUrl, api, emojiPacks, events, system } from "@/platform";
import { errorText } from "@/utils/errorText";
import type { Emoji, Profile, RecoveryState, SyncState, Room, Session, Server, Channel, Category as ChannelCategory, UserPreview, Invite } from "@/types";
import Notifications from "@/features/notifications/Notifications";
import { randomInvite } from "@/dev/fixtures/fakeInvites";
import { setUploadHomeserver } from "@/features/chat/composer/attachments";
import { BackupBanner } from "@/features/security/SecurityKeySetup";
import { ChannelList, ServerRail, VoiceBar } from "@/features/spaces/Servers";
import AddServer from "@/features/spaces/AddServer";
import NewChat from "@/features/chat/NewChat";
import Conversation, { createMessageActions } from "./Conversation";
import { byActivity } from "@/features/chat/sidebar/activity";
import DmSidebar from "@/features/chat/sidebar/DmSidebar";
import { EmptyChats } from "@/features/chat/sidebar/RoomList";
import Lobby from "@/features/spaces/Lobby";
import Verification from "@/features/security/Verification";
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
import { LightboxHost } from "@/features/media/Lightbox";
import { LoginPreview, openLoginPreview } from "@/features/auth/Login";
import { ContextMenuHost, type MenuItem } from "@/components/overlays/ContextMenu";
import { hiddenCount, hideChat, unhideAll, unhideChat, unhideMenuItem, visibleChats } from "@/features/chat/sidebar/hiddenChats";
import { forgetSyncTimes, startSettingsSync } from "@/features/settings/settingsSync";
import { onEscapeBack, slideIn, snapshot } from "@/motion/paneSwap";
import Backdrop from "@/app/Backdrop";
import { goBack, phone, showFront, showing } from "@/app/phone";
import { inServer, landingChannel, lastDm, rememberChannel, rememberDm } from "@/features/spaces/landing";
import { Face, RoomHeader } from "@/features/chat/sidebar/RoomFace";
import MediaPanel from "@/features/media/MediaPanel";
import { ListenBar, ListenButton, ListenPaneHost } from "@/features/listen/ListenTogether";
import { ListenPlayer } from "@/features/listen/ListenPlayer";
import { closePane as closeListen, followListening, matrixBackend, paneOpen as listenOpen } from "@/features/listen/listening";
import { oneOpen } from "@/utils/oneOpen";
import RoomSettings, { type RoomSettingsApi } from "@/features/chat/RoomSettings";
import { CallButton, CallHost } from "@/features/calls/CallStage";
import { activeCall, inFakeCall, toggleFakeCamera, toggleFakeScreen, answer, decline, followCalls, inCall, joinVoice, onCallError, simulateIncoming } from "@/features/calls/call";
import { playMessageSound } from "@/features/calls/audio";
import { notifyCall, notifyMessage, onNotificationClick } from "@/features/notifications/systemNotify";
import { setMediaErrorHandler } from "@/features/media/mediaActions";
import { alertCount, followNotifyModes, isMuted, notifyMenuItem, notifyMode, unmuteMenuItems } from "@/features/notifications/notifyModes";
import Icon from "@/components/icons/Icon";
import Welcome from "@/features/chat/Welcome";
import { MePanel, SettingsMenu, SettingsPanel, type Category } from "@/features/settings/Settings";
import { devToolsPref } from "@/features/settings/prefs";

export default function Chat(props: { session: Session; onLogout: () => void }) {
  // Reconciled by id: rows keep their DOM (and don't replay their entrance
  // animation) when the list is re-sent; only real changes update.
  const [rooms, setRoomStore] = createStore<Room[]>([]);
  const setRooms = (list: Room[]) => setRoomStore(reconcile(byActivity(list, lookingAt), { key: "id" }));
  const [current, setCurrent] = createSignal<Room | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const timeline = createTimeline({ current, markRead: () => receipts.markRead(), setError });
  const { items, atStart, older, sticky } = timeline;
  const actions = createMessageActions();
  const [emojis, setEmojis] = createSignal<Emoji[]>([]);
  const [recovery, setRecovery] = createSignal<RecoveryState>("Unknown");
  const [backupHidden, setBackupHidden] = createSignal(false);
  // The verify bar's ×: hidden until Hyper next starts.
  const [verifyHidden, setVerifyHidden] = createSignal(false);
  const [search, setSearch] = createSignal<"open" | "closing" | null>(null);
  const closeSearch = () => { if (search() === "open") setSearch("closing"); };
  const [mediaOpen, setMediaOpen] = createSignal(false);
  // Still on screen: stays true while the panel slides away after closing.
  const [mediaShown, setMediaShown] = createSignal(false);
  // The chat's settings (the cog), a panel like the media one; one at a time.
  const [chatSetOpen, setChatSetOpen] = createSignal(false);
  const [chatSetShown, setChatSetShown] = createSignal(false);
  // The server's settings (the cog in its channel list, if you can manage it).
  const [serverSetOpen, setServerSetOpen] = createSignal(false);
  const [serverSetShown, setServerSetShown] = createSignal(false);
  const closePanels = () => {
    setSearch(null);
    setMediaOpen(false); setMediaShown(false);
    setChatSetOpen(false); setChatSetShown(false);
    setServerSetOpen(false); setServerSetShown(false);
  };
  oneOpen(
    [() => search() === "open", closeSearch],
    [listenOpen, closeListen],
    [mediaOpen, () => setMediaOpen(false)],
    [chatSetOpen, () => setChatSetOpen(false)],
    [serverSetOpen, () => setServerSetOpen(false)],
  );
  const roomSettingsApi: RoomSettingsApi = {
    details: api.roomDetails,
    rename: api.setRoomName,
    setTopic: api.setRoomTopic,
    setAvatar: api.setRoomAvatar,
    invite: api.inviteToRoom,
    leave: api.leaveRoom,
    deleteServer: api.deleteServer,
  };
  const [profile, setProfile] = createSignal<Profile>({ userId: props.session.userId });
  // Open settings category (its panel covers the chat side), and whether the
  // category menu is still on screen (it outlives "open" while sliding away).
  const [settings, setSettings] = createSignal<Category | null>(null);
  const [menuShown, setMenuShown] = createSignal(false);
  let mainEl!: HTMLElement;
  // Register cleanup synchronously (before any await) so Solid tracks it.
  // The new message sound (Settings → Notifications): a chat's unread count
  // (or, set to mentions only, its mentions) went up, and you aren't looking
  // at that chat: it isn't the open one, settings cover it, or Hyper isn't the
  // focused window. DMs and groups come in by "rooms", server channels by
  // "unreads" / "mentions". Muted ones never sound.
  const [readersEpoch, setReadersEpoch] = createSignal(0);
  onCleanup(followNotifyModes());
  onCleanup(goBack); // signed out from a page: the next sign-in starts at the lists
  onCleanup(setMediaErrorHandler(setError));
  // Your settings follow your account (settingsSync.ts).
  onCleanup(startSettingsSync());
  if (!phone()) onCleanup(followListening(matrixBackend)); // calls and music are for computers
  const lookingAt = (id: string) =>
    id === current()?.id && showing() && !settings() && !lobby() && !notificationsOpen() && document.hasFocus() && document.visibilityState === "visible";
  const sounds = (id: string, unreadGrew: boolean, mentionGrew: boolean) =>
    !isMuted(id) && (notifyMode(id) === "mentions" ? mentionGrew : unreadGrew) && !lookingAt(id);
  // Until the first list arrives the DM list says "Syncing"; after that, empty means empty.
  const [roomsLoaded, setRoomsLoaded] = createSignal(false);
  const offRooms = events.rooms((list) => {
    const previous = new Map(rooms.map((r) => [r.id, r]));
    const louder = list.filter((r) => {
      const was = previous.get(r.id);
      return sounds(r.id, (r.unread ?? 0) > (was?.unread ?? 0), (r.mentions ?? 0) > (was?.mentions ?? 0));
    });
    if (louder.length && rooms.length) {
      playMessageSound();
      // And a system notification, when Hyper isn't the window in front.
      for (const r of louder) void notifyMessage(r.id, r.name, !r.group);
    }
    // Someone changed their name or picture: read receipt faces ask again.
    if (list.some((r) => { const was = previous.get(r.id); return was && (was.avatar !== r.avatar || was.name !== r.name); }))
      setReadersEpoch((n) => n + 1);
    setRooms(list);
    setRoomsLoaded(true);
    goToAccepted();
  });
  const drafts = createRoomDrafts(props.session.userId, setError);
  // Starts "Unknown" and settles after the first sync; follow it live.
  const [deviceVerified, setDeviceVerified] = createSignal<boolean>();
  let recoveryRevision = 0;
  const offRecovery = events.recoveryState((state) => void refreshRecovery(state));
  const [syncState, setSyncState] = createSignal<SyncState>("running");
  const offSync = events.syncState(setSyncState);
  // Who else is typing in the open chat.
  // Voice calls in your chats: incoming ones ring; errors show like others.
  if (!phone()) onCleanup(followCalls((roomId) => rooms.some((r) => r.id === roomId)));
  onCallError(setError);
  setUploadHomeserver(props.session.homeserver);
  const callerRoom = () => {
    const c = activeCall();
    return c?.stage === "incoming" && c.roomId !== current()?.id ? rooms.find((r) => r.id === c.roomId) : undefined;
  };

  const [typing, setTyping] = createSignal<string[]>([]);
  const offTyping = events.typing((roomId, names) => {
    if (roomId === current()?.id) setTyping(names);
  });
  onCleanup(() => {
    offRooms.then((off) => off());
    offRecovery.then((off) => off());
    offSync.then((off) => off());
    offTyping.then((off) => off());
  });

  const { servers, server, setServers, selectServer, openServer, categories, channelError, loadChannels, hasLoaded } =
    createSpaces(goToAccepted);
  const { unreads, mentions } = createChannelCounts(sounds);
  // You can manage the open server (change its name, picture or description):
  // its channel list shows a settings cog.
  const [canManage, setCanManage] = createSignal(false);
  createEffect(
    on(server, (id) => {
      setCanManage(false);
      setServerSetOpen(false);
      setServerSetShown(false);
      if (!id) return;
      api
        .roomDetails(id)
        .then((d) => server() === id && setCanManage(d.canRename || d.canSetAvatar || d.canSetTopic))
        .catch(() => {});
    }),
  );
  const [addServer, setAddServer] = createSignal(false);
  const [newChat, setNewChat] = createSignal(false);
  // The open server's Lobby, over the chat (Lobby.tsx).
  const [lobby, setLobby] = createSignal(false);
  function openLobby() {
    showFront();
    if (lobby() && !settings()) return;
    snapshot(mainEl);
    if (settings()) setSettings(null);
    closePanels();
    setNotificationsOpen(false);
    setLobby(true);
  }
  // The Notifications page (the rail's bell), over the chat like the Lobby.
  function openNotifications() {
    showFront();
    if (notificationsOpen() && !settings()) return;
    snapshot(mainEl);
    if (settings()) setSettings(null);
    closePanels();
    setLobby(false);
    setNotificationsOpen(true);
  }
  /** Back to what's under it (a chat, or the welcome screen), sliding in over it. */
  function closeNotifications() {
    if (!notificationsOpen()) return;
    snapshot(mainEl);
    setNotificationsOpen(false);
    const under = mainEl.querySelector<HTMLElement>(".room-view:not(.pane-ghost)");
    if (under) slideIn(under, true);
    queueMicrotask(receipts.markRead);
  }
  /** Back to what's under the Lobby (a chat, or the welcome screen): it slides
   *  in over a frozen copy of the Lobby, as any switch does (paneSwap.ts). */
  function closeLobby() {
    if (!lobby()) return;
    snapshot(mainEl);
    setLobby(false);
    const under = mainEl.querySelector<HTMLElement>(".room-view:not(.pane-ghost)");
    if (under) slideIn(under, true);
    queueMicrotask(receipts.markRead);
  }
  const meRoom = (): Room => ({
    id: profile().userId,
    userId: profile().userId,
    name: profile().displayName ?? profile().userId,
    avatar: profile().avatar,
  });

  // Someone calling: a system notification too, when Hyper isn't in front.
  createEffect(
    on(
      () => (activeCall()?.stage === "incoming" ? activeCall()!.roomId : null),
      (roomId) => roomId && notifyCall(rooms.find((r) => r.id === roomId)?.name ?? "Someone", roomId),
    ),
  );
  // A system notification was clicked: open its chat (a DM or group, or a
  // server channel, found through the servers you are in).
  const openFromNotification = async (roomId: string) => {
    if (invites().some((i) => i.roomId === roomId)) return openNotifications();
    const chat = rooms.find((r) => r.id === roomId);
    if (chat) {
      selectServer(null);
      return void open(chat);
    }
    for (const s of servers) {
      const cats = await api.spaceChannels(s.id).catch(() => [] as ChannelCategory[]);
      const ch = cats.flatMap((c) => c.channels).find((c) => c.id === roomId);
      if (!ch) continue;
      selectServer(s.id);
      return void open({ id: ch.id, name: ch.name, avatar: s.avatar, channel: ch.kind });
    }
  };
  onCleanup(onNotificationClick(openFromNotification));
  onCleanup(system.push?.onOpen(openFromNotification) ?? (() => {}));

  // Picking a server on the rail opens a channel in it (the last text channel
  // you were in, else the first) once its channels are in; picking DMs opens
  // your last DM. Anything you open meanwhile wins.
  let landOn: string | null = null;
  async function leaveServer(s: Server) {
    try {
      await api.leaveServer(s.id);
      if (server() === s.id) goTo(null);
      setServers(await api.listSpaces());
    } catch (e) {
      setError(`Couldn't leave ${s.name}: ${errorText(e)}`);
    }
  }

  function goTo(id: string | null) {
    if (id !== server()) setLobby(false);
    selectServer(id);
    if (phone()) return void (landOn = null); // its channels are the screen: you pick one
    if (id) {
      landOn = id;
      const list = categories();
      if (list && hasLoaded(id)) land(list);
      return;
    }
    landOn = null;
    if (!current()?.channel) return; // already in a DM (or nowhere)
    const dm = rooms.find((r) => r.id === lastDm());
    if (dm) void open(dm);
    else toWelcome();
  }
  function land(list: ChannelCategory[]) {
    const id = landOn;
    if (!id || server() !== id) return;
    // A server you just made or joined can list nothing until sync brings
    // its channels in: wait for them.
    if (!list.some((c) => c.channels.length)) return;
    landOn = null;
    if (inServer(list, current()?.id)) return; // already in one of its channels
    const ch = landingChannel(id, list);
    if (ch) void openChannel(ch);
    else openLobby(); // in none of its channels yet: pick some
  }
  createEffect(on(categories, (list) => list && land(list), { defer: true }));

  const { invites, setInvites, acceptInvite, declineInvite } = createInvites((invite) => {
    accepted = invite;
    goToAccepted();
  });
  const [notificationsOpen, setNotificationsOpen] = createSignal(false);
  // Listen together is over every page: going to another one closes it.
  createEffect(on([() => current()?.id, () => settings() !== null, lobby, notificationsOpen], closeListen, { defer: true }));
  /** Just accepted: go there once it shows up (the server on the rail, the chat in the list). */
  let accepted: Invite | null = null;
  function goToAccepted() {
    const a = accepted;
    if (!a) return;
    if (a.kind === "server") {
      if (!servers.some((s) => s.id === a.roomId)) return;
      accepted = null;
      closeSettings();
      goTo(a.roomId);
      return;
    }
    const room = rooms.find((r) => r.id === a.roomId);
    if (!room) return;
    accepted = null;
    closeSettings();
    selectServer(null);
    void open(room);
  }

  // Developer tools: right-click a DM → "Test new message", to try the
  // list's move animation and unread count. Only changes the list here; the
  // next real update from the server puts the count back.
  function fakeNewMessage(id: string) {
    const room = rooms.find((r) => r.id === id);
    if (!room) return;
    setRooms([{ ...room, unread: (room.unread ?? 0) + 1, activity: Date.now() }, ...rooms.filter((r) => r.id !== id)]);
  }

  // Developer tools: a group chat with nobody else in it, to try groups.
  async function createTestGroup() {
    const n = rooms.filter((r) => r.name.startsWith("Test group")).length + 1;
    const name = `Test group ${n}`;
    try {
      const id = await api.createTestGroup(name);
      setRooms(await api.listRooms().catch(() => [...rooms]));
      selectServer(null);
      await open(rooms.find((r) => r.id === id) ?? { id, name, group: true, members: 1 });
    } catch (e) {
      setError(`Couldn't make a test group: ${errorText(e)}`);
    }
  }
  /** Out of the list until someone sends a new message (Discord's Close DM). */
  function hideDm(room: Room) {
    hideChat(room);
    if (current()?.id === room.id) toWelcome();
  }
  /** The DM list's right-click menu: developer tools. */
  const devMenu = (room?: Room): MenuItem[] =>
    devToolsPref()
      ? [
          ...(room
            ? [
                { label: "Test new message", icon: "code" as const, run: () => fakeNewMessage(room.id) },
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
          { label: "Create test group", icon: "code", run: () => void createTestGroup() },
          { label: "Show login screen", icon: "code", run: openLoginPreview },
          { label: verifyBannerPreview() ? "Hide verify banner" : "Show verify banner", icon: "code", run: toggleVerifyBannerPreview },
          { label: backupBannerPreview() ? "Hide backup banner" : "Show backup banner", icon: "code", hint: "Security Key setup (made-up key)", run: toggleBackupBannerPreview },
          { label: reconnectingPreview() ? "Hide reconnecting" : "Show reconnecting", icon: "code", run: toggleReconnectingPreview },
        ]
      : [];

  /** Start a DM with someone (or open the one you have) and go to it (New chat). */
  async function startDm(u: UserPreview) {
    const id = u.existingRoom ?? (await api.createDm(u.userId));
    setRooms(await api.listRooms().catch(() => [...rooms]));
    const room = rooms.find((r) => r.id === id) ?? { id, name: u.displayName ?? u.userId, avatar: u.avatar, userId: u.userId };
    selectServer(null);
    await open(room);
  }

  /** Open a channel: join it first if need be; a voice channel also connects. */
  async function openChannel(ch: Channel) {
    const s = openServer();
    if (!ch.joined) {
      try {
        await api.joinChannel(ch.id, ch.via);
      } catch (e) {
        return setError(`Couldn't join #${ch.name}: ${errorText(e)}`);
      }
      if (s) void loadChannels(s.id);
    }
    // A voice channel: the first click connects you (Discord style); clicking
    // it again, once you're in it, opens its chat. Busy in a one-to-one call:
    // just open it.
    if (ch.kind === "voice" && !phone() && s && !inCall(ch.id) && !(activeCall() && !activeCall()!.voice)) {
      return void joinVoice(ch.id, { server: s, channel: ch });
    }
    await open({ id: ch.id, name: ch.name, avatar: s?.avatar, channel: ch.kind });
  }

  const receipts = createReadReceipts({
    current, rooms, items, readersEpoch,
    visible: () => showing() && !settings() && !lobby() && !notificationsOpen() && sticky.stuck,
  });

  onMount(async () => {
    setRooms(await api.listRooms().catch(() => []));
    setRoomsLoaded(true);
    refreshRecovery();
    api.myProfile().then(setProfile).catch((e) => console.warn("profile:", e));
    api.listEmojis().then(setEmojis).catch((e) => console.warn("emoji packs:", e));
  });

  async function refreshRecovery(state?: RecoveryState) {
    const revision = ++recoveryRevision;
    const [backup, verified] = await Promise.all([
      state ?? api.recoveryState().catch((): RecoveryState => "Unknown"),
      api.deviceVerified?.().catch(() => undefined),
    ]);
    if (revision !== recoveryRevision) return;
    setDeviceVerified(verified);
    setRecovery(backup);
  }

  // On a phone, back at the lists: once it has slid away, whatever was over the
  // chat closes. The chat itself stays, so coming back to it is instant.
  createEffect(on(showing, (on) => {
    if (!phone()) return;
    if (on) return queueMicrotask(receipts.markRead);
    const t = setTimeout(() => {
      setLobby(false);
      setNotificationsOpen(false);
      closePanels();
    }, 400);
    onCleanup(() => clearTimeout(t));
  }, { defer: true }));

  // Settings: the panel slides over the chat side like a chat does, and
  // closing slides whatever was there (chat or welcome) back over it.
  function openSettings(cat: Category = "account") {
    if (settings() === cat) return;
    snapshot(mainEl);
    closePanels();
    setSettings(cat);
    setMenuShown(true);
  }
  function closeSettings() {
    if (!settings()) return;
    if (!current()) leaving = true;
    snapshot(mainEl);
    setSettings(null);
    sticky.reset();
    queueMicrotask(receipts.markRead);
  }

  // Esc: close settings, or slide the welcome screen back in over the chat.
  let leaving = false;
  onEscapeBack(() => {
    if (phone()) {
      if (showing()) goBack();
      else closeSettings();
      return true;
    }
    if (settings()) return closeSettings();
    // The Lobby goes to the welcome screen too, like a chat does (it slides off as one).
    if (lobby()) {
      if (!current()) closeLobby(); // the welcome screen is under it: it slides back in
      else {
        toWelcome(); // freezes the Lobby, slides the welcome screen in over it
        setLobby(false);
      }
      return true;
    }
    // Notifications too: back to the welcome screen
    if (notificationsOpen()) {
      if (!current()) closeNotifications();
      else {
        toWelcome();
        setNotificationsOpen(false);
      }
      return true;
    }
    toWelcome();
  });
  /** Slide the welcome screen back in over the open chat. */
  function toWelcome() {
    timeline.close();
    if (!current()) return;
    leaving = true;
    snapshot(mainEl);
    closePanels();
    setCurrent(null);
    actions.reset();
    timeline.clear();
    setTyping([]);
    setError(null);
  }

  async function open(room: Room) {
    if (current()?.id === room.id) {
      showFront();
      setRoomStore((r) => r.id === room.id && !!r.unread, "unread", 0);
    }
    if (lobby() && current()?.id === room.id && !settings()) return closeLobby(); // the chat under it
    if (notificationsOpen() && current()?.id === room.id && !settings()) return closeNotifications();
    unhideChat(room.id); // opened again (New chat, a call): back in the list
    landOn = null; // you picked a chat: the rail stops picking one for you
    const fromSettings = settings() !== null;
    if (fromSettings && current()?.id === room.id) return closeSettings();
    return timeline.load(room, () => {
      const reuseView = current() === room && !settings() && !lobby() && !notificationsOpen();
      if (!reuseView) snapshot(mainEl);
      setLobby(false);
      setNotificationsOpen(false);
      setSettings(null);
    }, () => {
      setCurrent(room);
      setRoomStore((r) => r.id === room.id && !!r.unread, "unread", 0); // read now; the server agrees shortly
      if (room.channel === "text" && server()) rememberChannel(server()!, room.id);
      else if (!room.channel) rememberDm(room.id);
      actions.reset();
      closePanels();
      setTyping([]);
      showFront();
    });
  }

  async function logout() {
    await api.logout().catch(() => {});
    forgetSyncTimes();
    props.onLogout();
  }

  return (
    <div class="chat" classList={{ front: phone() && showing() }}>
      <Backdrop />
      <ServerRail
        servers={servers}
        active={openServer() ? server() : null}
        dmUnread={rooms.reduce((n, r) => n + (r.unread ?? 0), invites().length)}
        unreadOf={(s) =>
          (s.channels ?? []).reduce((n, id) => n + alertCount({ id, unread: unreads()[id], mentions: mentions()[id] }), 0)
        }
        menu={(s) => [
          notifyMenuItem(s.id, setError),
          { label: "Leave server", icon: "logout", danger: true, confirm: "Click again to leave", run: () => void leaveServer(s) },
          ...unmuteMenuItems(s.id, s.name, setError),
        ]}
        dmMenu={() => [unhideMenuItem(rooms)]}
        onSelect={(id) => {
          closeSettings(); // the rail takes you out of settings, to where you clicked
          goTo(id);
          // Notifications open and nothing new opening (the server or DM you're
          // already in): slide back to what's under it.
          if (notificationsOpen() && !timeline.isOpening()) closeNotifications();
        }}
        onAddServer={() => setAddServer(true)}
      />
      <aside class="sidebar">
        <div class="sidebar-body">
          <Show
            when={openServer()}
            fallback={
              <DmSidebar
                rooms={visibleChats(rooms)}
                all={rooms}
                onNewChat={() => setNewChat(true)}
                invites={{
                  open: !phone() && notificationsOpen() && !settings(),
                  count: invites().length,
                  onToggle: () => (!phone() && notificationsOpen() && !settings() ? closeNotifications() : openNotifications()),
                  menu: () => devMenu(),
                }}
                currentId={phone() || settings() || notificationsOpen() ? undefined : current()?.id}
                onSelect={open}
                empty={
                  <Show when={roomsLoaded()} fallback={<p class="muted pad">Syncing your DMs…</p>}>
                    <EmptyChats hidden={hiddenCount(rooms)} onNewChat={() => setNewChat(true)} onUnhide={unhideAll} />
                  </Show>
                }
                menu={(room) => [
                  notifyMenuItem(room.id, setError),
                  { label: "Hide until new message", icon: "close", run: () => hideDm(room) },
                  ...devMenu(room),
                  ...unmuteMenuItems(room.id, room.name, setError),
                ]}
                listMenu={() => devMenu()}
              />
            }
          >
            {(s) => (
              <ChannelList
                server={s()}
                categories={categories()}
                error={channelError()}
                unreads={unreads()}
                mentions={mentions()}
                currentId={phone() || settings() ? undefined : current()?.id}
                me={meRoom()}
                people={api.roomPeople}
                onSelect={(ch) => void openChannel(ch)}
                lobbyOpen={!phone() && lobby() && !settings()}
                onLobby={() => (!phone() && lobby() && !settings() ? closeLobby() : openLobby())}
                settingsOpen={serverSetOpen()}
                onSettings={
                  canManage() && !phone() // its pane opens beside a channel
                    ? () => {
                        setServerSetOpen(!serverSetOpen());
                        if (serverSetOpen()) setServerSetShown(true);
                      }
                    : undefined
                }
              />
            )}
          </Show>
          <Show when={menuShown()}>
            <SettingsMenu
              open={settings() !== null}
              active={phone() ? null : settings()}
              onSelect={(cat) => {
                openSettings(cat);
                showFront();
              }}
              onGone={() => setMenuShown(false)}
            />
          </Show>
        </div>
      </aside>
      {/* a floating box under the rail and the sidebar: your call, the music, then you */}
      <div class="sidebar-card">
        <VoiceBar
          onOpen={(w) => {
            selectServer(w.server.id);
            void open({ id: w.channel.id, name: w.channel.name, avatar: w.server.avatar, channel: "voice" });
          }}
          chat={(id) => rooms.find((r) => r.id === id)}
          onOpenChat={(id) => {
            const dm = rooms.find((r) => r.id === id);
            if (!dm) return;
            selectServer(null);
            void open(dm);
          }}
        />
        <ListenBar />
        <MePanel
          profile={profile()}
          settingsOpen={settings() !== null}
          onSettings={() => (settings() ? closeSettings() : openSettings())}
          status={
            <Show when={syncState() !== "running" || reconnectingPreview()}>
              <span class="sync-status"><span class="sync-spinner" aria-hidden="true" />{syncState() === "offline" ? "Offline, waiting for the server…" : "Reconnecting…"}</span>
            </Show>
          }
        />
      </div>

      <main class="main" ref={mainEl}>
        <Show when={recovery() === "Incomplete" && deviceVerified() !== true && !verifyHidden()}>
          <RecoveryBanner onDone={refreshRecovery} onClose={() => setVerifyHidden(true)} />
        </Show>
        <Show when={verifyBannerPreview() && recovery() !== "Incomplete"}>
          <RecoveryBanner preview onDone={() => {}} onClose={() => setVerifyBannerPreview(false)} />
        </Show>
        <Show when={backupBannerPreview() && !(recovery() === "Disabled" && !backupHidden())}>
          <BackupBanner preview onDone={() => setBackupBannerPreview(false)} onClose={() => setBackupBannerPreview(false)} />
        </Show>
        <Show when={recovery() === "Disabled" && !backupHidden()}>
          <BackupBanner onDone={refreshRecovery} onClose={() => setBackupHidden(true)} />
        </Show>

        <Show when={notificationsOpen() && !settings()}>
          <div class="room-view notifications-view" ref={slideIn}>
            <Notifications invites={invites()} onAccept={acceptInvite} onDecline={declineInvite} />
          </div>
        </Show>
        <Show when={lobby() && !settings() ? openServer() : undefined} keyed>
          {(s) => (
            <div class="room-view lobby-view" ref={slideIn}>
              <Lobby
                server={s}
                categories={categories()}
                onOpen={(ch) => void openChannel(ch)}
                onJoin={async (ch) => {
                  await api.joinChannel(ch.id, ch.via);
                  await loadChannels(s.id);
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
                profile={profile()}
                homeserver={props.session.homeserver}
                recovery={recovery()}
                deviceVerified={deviceVerified()}
                onRecoveryChanged={refreshRecovery}
                emoji={emojiPacks}
                onEmojisChanged={() => api.listEmojis().then(setEmojis).catch(() => {})}
                onSignOut={logout}
                onVerify={api.verificationStart}
                devices={api}
                changeAvatar={async (image) => {
                  const avatar = await api.setAvatar(image);
                  setProfile((p) => ({ ...p, avatar }));
                }}
                changeName={async (name) => {
                  await api.setDisplayName(name);
                  setProfile((p) => ({ ...p, displayName: name || undefined }));
                }}
              />
            </div>
          )}
        </Show>
        <Show when={settings() ? null : current()} keyed fallback={
            // a .room-view, so the first chat slides in over it like over a chat
            <Show when={!settings()}>
            <div
              class="room-view welcome-view"
              ref={(el) => {
                if (leaving) {
                  leaving = false;
                  slideIn(el);
                }
              }}
            >
              <Welcome chats={rooms.length} unread={rooms.reduce((n, r) => n + (r.unread ?? 0), 0)} />
            </div>
            </Show>
          }>
          {(room) => (
            <div class="room-view" ref={slideIn}>
              <RoomHeader
                room={rooms.find((r) => r.id === room.id) ?? room /* renamed: shows at once */}
                typing={typing()}
                actions={<>
                  {/* DMs call; voice channels connect; text channels don't ring a whole server */}
                  <Show when={room.channel !== "text" && !phone()}>
                    <CallButton roomId={room.id} voice={room.channel === "voice"} />
                  </Show>
                  <button class="icon glass" title="Search messages" aria-label="Search messages"
                    data-search-toggle aria-pressed={search() === "open"} onClick={() => {
                      if (search() === "open") return closeSearch();
                      setSearch("open");
                    }}>
                    <Icon name="search" />
                  </button>
                  <Show when={!phone()}><ListenButton roomId={room.id} name={room.name} /></Show>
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
              <CallHost
                room={room}
                me={{ id: profile().userId, userId: profile().userId, name: profile().displayName ?? profile().userId, avatar: profile().avatar }}
              />
              <div class="room-body" classList={{
                "search-open": search() === "open",
                "pane-open": listenOpen() || mediaOpen() || chatSetOpen() || serverSetOpen(),
              }}>
              <Conversation
                search={search()}
                closeSearch={closeSearch}
                searchGone={() => setSearch(null)}
                room={room}
                userId={profile().userId}
                emojis={emojis()}
                timeline={timeline}
                receipts={receipts}
                drafts={drafts}
                actions={actions}
                error={error()}
                setError={setError}
              />
              <Show when={!lobby() && !notificationsOpen()}><ListenPaneHost /></Show>
              <Show when={mediaShown()}>
                <MediaPanel
                  open={mediaOpen()}
                  onGone={() => setMediaShown(false)}
                  items={items}
                  canLoadOlder={!atStart()}
                  onLoadOlder={async () => { await older(); }}
                  onOpenLink={(url) => openUrl(url)}
                  avatarOf={(u) => (u === current()?.userId ? current()?.avatar : undefined)}
                  onClose={() => setMediaOpen(false)}
                />
              </Show>
              <Show when={chatSetShown()}>
                <RoomSettings
                  room={rooms.find((r) => r.id === room.id) ?? room}
                  api={roomSettingsApi}
                  myServer={profile().userId.split(":").slice(1).join(":")}
                  suggest={visibleChats(rooms).filter((r) => r.userId && !r.group && !r.channel)}
                  me={profile().userId}
                  open={chatSetOpen()}
                  onClose={() => setChatSetOpen(false)}
                  onGone={() => setChatSetShown(false)}
                  onLeft={() => {
                    setRooms(rooms.filter((r) => r.id !== room.id));
                    toWelcome();
                  }}
                />
              </Show>
              <Show when={serverSetShown() && openServer()}>
                {(s) => (
                  <RoomSettings
                    server
                    room={{ id: s().id, name: s().name, avatar: s().avatar, group: true }}
                    api={roomSettingsApi}
                    myServer={profile().userId.split(":").slice(1).join(":")}
                    suggest={visibleChats(rooms).filter((r) => r.userId && !r.group && !r.channel)}
                    me={profile().userId}
                    open={serverSetOpen()}
                    onClose={() => setServerSetOpen(false)}
                    onGone={() => setServerSetShown(false)}
                    onLeft={() => {
                      // deleted: it's gone from the rail; back to your DMs
                      setServerSetOpen(false);
                      goTo(null);
                      void api.listSpaces().then(setServers).catch(() => {});
                    }}
                    onChanged={() => void api.listSpaces().then(setServers).catch(() => {})}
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

      <Verification />
      <Show when={callerRoom()}>
        {(r) => (
          <div class="call-toast" role="alertdialog" aria-label={`${r().name} is calling`}>
            <Face room={r()} />
            <span class="call-toast-text">{r().name} is calling…</span>
            <button class="call-toast-decline" onClick={decline}>Decline</button>
            <button
              class="call-toast-answer"
              onClick={() => {
                open(r());
                answer();
              }}
            >
              Answer
            </button>
          </div>
        )}
      </Show>
      <AddServer
        open={addServer()}
        onClose={() => setAddServer(false)}
        me={profile().userId.replace(/^@/, "").split(":")[0]}
        create={api.createSpace}
        join={api.joinSpace}
        onDone={(id) => {
          setAddServer(false);
          closeSettings();
          goTo(id); // shows as soon as the new server arrives from sync
        }}
      />
      <NewChat
        open={newChat()}
        onClose={() => setNewChat(false)}
        myServer={profile().userId.split(":").slice(1).join(":")}
        lookup={api.lookupUser}
        start={async (u) => {
          closeSettings();
          await startDm(u);
          setNewChat(false);
        }}
      />
      <LightboxHost />
      <LoginPreview />
      <ContextMenuHost />
    </div>
  );
}
