import type { DevicesApi } from "@/platform/contracts";
import type { SignedInDevice } from "@/types";

const hour = 3_600_000;
let devices: SignedInDevice[] = [
  { id: "QWJDKEOXMZ", name: "Element on iPhone", lastSeen: Date.now() - 3 * hour, ip: "203.0.113.24", current: false, verified: true },
  { id: "HYPERDEVICE", name: "Hyper (Windows)", lastSeen: Date.now(), ip: "198.51.100.7", current: true, verified: true },
  { id: "PLMNBVCXZA", name: null, lastSeen: Date.now() - 400 * hour, ip: null, current: false, verified: false },
  { id: "TRWEQASDFG", name: "Hyper Web", lastSeen: Date.now() - 50 * hour, ip: "2001:db8:85a3::8a2e:370:7334", current: false, verified: true },
];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks for a password (anything but "wrong" works). With ?approve in the
 *  address it needs the account page instead: the device is gone at the next
 *  look at the list. */
const approve = new URLSearchParams(location.search).has("approve");
let approving: string | undefined;

export const fakeDevices: DevicesApi = {
  async listDevices() {
    await wait(600);
    devices = devices.filter((d) => d.id !== approving);
    return devices.map((d) => ({ ...d }));
  },
  async renameDevice(id, name) {
    await wait(400);
    devices = devices.map((d) => (d.id === id ? { ...d, name } : d));
  },
  async deleteDevice(id, password) {
    await wait(500);
    if (approve) {
      approving = id;
      throw Error(`APPROVE https://example.org/account?action=org.matrix.device_delete&device_id=${id}`);
    }
    if (!password) throw Error("PASSWORD");
    if (password === "wrong") throw Error("That password didn't work");
    devices = devices.filter((d) => d.id !== id);
  },
};
