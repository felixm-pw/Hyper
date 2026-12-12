import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { api, events } from "@/platform";
import type { Category as ChannelCategory, Server } from "@/types";
import { setServerChannels } from "@/features/notifications/notifyModes";
import { errorText } from "@/utils/errorText";

export function createSpaces(goToAccepted: () => void) {
  // The rail picks DMs (null) or a server; a server's channels replace the
  // contact list. Which one was open is remembered.
  const SERVER_KEY = "hyper.server";
  const [servers, setServerStore] = createStore<Server[]>([]);
  const setServers = (list: Server[]) => {
    setServerStore(reconcile(list, { key: "id" }));
    setServerChannels(list);
  };
  const [server, setServerId] = createSignal<string | null>(localStorage.getItem(SERVER_KEY));
  const selectServer = (id: string | null) => {
    if (id) localStorage.setItem(SERVER_KEY, id);
    else localStorage.removeItem(SERVER_KEY);
    setServerId(id);
  };
  const openServer = () => servers.find((s) => s.id === server());
  const [categories, setCategories] = createSignal<ChannelCategory[] | null>(null);
  const [channelError, setChannelError] = createSignal<string | null>(null);
  const loadedServers = new Set<string>();
  /** The open server's channels: from the server the first time, after that
   *  from what Rust remembers (joins and leaves show up there). */
  async function loadChannels(id: string, fresh = false) {
    const first = !loadedServers.has(id);
    if (first || fresh) setCategories(null);
    setChannelError(null);
    try {
      const list = await api.spaceChannels(id, first);
      loadedServers.add(id);
      if (server() === id) setCategories(list);
    } catch (e) {
      if (server() === id) setChannelError(`Couldn't load channels: ${errorText(e)}`);
    }
  }
  createEffect(on(server, (id) => id && void loadChannels(id, true)));
  const offSpaces = events.spaces((list) => {
    setServers(list);
    if (server() && !list.some((s) => s.id === server())) selectServer(null); // you left it
    else if (server()) void loadChannels(server()!); // joined/left a channel, renamed…
    goToAccepted();
  });
  api.listSpaces().then(setServers).catch(() => {});
  onCleanup(() => void offSpaces.then((off) => off()));
  return { server, servers, setServers, selectServer, openServer, categories, channelError, loadChannels,
    hasLoaded: (id: string) => loadedServers.has(id) };
}
