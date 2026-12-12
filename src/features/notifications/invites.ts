import { createSignal, onCleanup } from "solid-js";
import { api, events } from "@/platform";
import type { Invite } from "@/types";
import { playMessageSound } from "@/features/calls/audio";
import { isFakeInvite } from "@/dev/fixtures/fakeInvites";

export function createInvites(onAccepted: (invite: Invite) => void) {
  // Invites to chats and servers, in the pane the rail's bell opens.
  const [invites, setInvites] = createSignal<Invite[]>([]);
  let invitesSeen = false;
  const gotInvites = (list: Invite[]) => {
    // a new one: the message sound (not for the ones there at start)
    if (invitesSeen && list.some((i) => !invites().some((x) => x.roomId === i.roomId))) playMessageSound();
    invitesSeen = true;
    setInvites(list);
  };
  void api.listInvites().then((list) => !invitesSeen && gotInvites(list)).catch(() => {});
  const offInvites = events.invites(gotInvites);
  onCleanup(() => void offInvites.then((off) => off()));
  async function acceptInvite(inv: Invite) {
    if (isFakeInvite(inv)) {
      // dev tool: nothing to join, it just goes
      await new Promise((r) => setTimeout(r, 400));
      return void setInvites((all) => all.filter((i) => i.roomId !== inv.roomId));
    }
    await api.acceptInvite(inv.roomId);
    setInvites((all) => all.filter((i) => i.roomId !== inv.roomId));
    onAccepted(inv);
  }
  async function declineInvite(inv: Invite) {
    if (!isFakeInvite(inv)) await api.declineInvite(inv.roomId);
    setInvites((all) => all.filter((i) => i.roomId !== inv.roomId));
  }
  return { invites, setInvites, acceptInvite, declineInvite };
}
