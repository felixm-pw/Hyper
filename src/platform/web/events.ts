import type { ClientEvents } from "../contracts";
const bus = new EventTarget();
function subscription<K extends keyof ClientEvents>(name: K) {
  return async (fn: Parameters<ClientEvents[K]>[0]) => {
    const listener = (e: Event) => Reflect.apply(fn, null, (e as CustomEvent).detail);
    bus.addEventListener(name, listener);
    return () => bus.removeEventListener(name, listener);
  };
}
export function emit<K extends keyof ClientEvents>(
  name: K,
  ...detail: Parameters<Parameters<ClientEvents[K]>[0]>
) {
  bus.dispatchEvent(new CustomEvent(name, { detail }));
}
export const events: ClientEvents = {
  invites: subscription("invites"),
  notifyModes: subscription("notifyModes"),
  settingsSync: subscription("settingsSync"),
  rooms: subscription("rooms"),
  sessionExpired: subscription("sessionExpired"),
  verification: subscription("verification"),
  recoveryState: subscription("recoveryState"),
  typing: subscription("typing"),
  syncState: subscription("syncState"),
  callEnded: subscription("callEnded"),
  callMembers: subscription("callMembers"),
  callKey: subscription("callKey"),
  listen: subscription("listen"),
  spaces: subscription("spaces"),
  unreads: subscription("unreads"),
  mentions: subscription("mentions"),
};
