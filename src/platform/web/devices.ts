// Encrypted messages straight to people's devices.
import { UserId, type OlmMachine } from "@matrix-org/matrix-sdk-crypto-wasm";
import type { MatrixClient } from "matrix-js-sdk";

export type Device = { userId: string; deviceId: string };

/**
 * Know these people's devices. In an encrypted chat the SDK already does; for
 * others it only looks them up in passing, and then won't encrypt to them.
 * Its public API has no way to ask, hence the reach inside (these are the
 * steps its own shareRoomHistoryWithUser takes).
 */
export async function track(c: MatrixClient, users: string[]) {
  const { olmMachine, outgoingRequestProcessor } = c.getCrypto() as unknown as {
    olmMachine: OlmMachine;
    outgoingRequestProcessor: { makeOutgoingRequest(request: unknown): Promise<void> };
  };
  const known = new Set([...(await olmMachine.trackedUsers())].map(String));
  const fresh = users.filter((u) => !known.has(u));
  if (!fresh.length) return;
  await outgoingRequestProcessor.makeOutgoingRequest(olmMachine.queryKeysForUsers(fresh.map((u) => new UserId(u))));
  await olmMachine.updateTrackedUsers(fresh.map((u) => new UserId(u))); // and hear about new devices
}

/** Send to each of these devices. Returns the ones that can't be reached. */
export async function sendToDevices(c: MatrixClient, type: string, devices: Device[], payload: Record<string, unknown>): Promise<Device[]> {
  const crypto = c.getCrypto()!;
  // One at a time: given several, the SDK gives up on all of them if one can't
  // be reached, like an old login that has run out of keys. Those are skipped.
  const sealed = await Promise.allSettled(devices.map((d) => crypto.encryptToDeviceMessages(type, [d], payload)));
  const done = sealed.flatMap((s) => (s.status === "fulfilled" && s.value.batch.length ? [s.value] : []));
  if (done.length) await c.queueToDevice({ eventType: done[0].eventType, batch: done.flatMap((d) => d.batch) });
  return devices.filter((_, i) => {
    const s = sealed[i];
    return s.status === "rejected" || !s.value.batch.length;
  });
}
