// Gets a shared screen up to speed at once, and at its full size, by adjusting
// the call server's answer before the browser reads it.
//
// Speed (Chromium): browsers learn how fast a connection is from what is sent over it, and a
// voice call sends next to nothing. A screen shared mid-call then started at
// about 300 kbps, whatever the connection could do, and crept up from there.
// Chromium takes a starting speed from the other side's answer. LiveKit puts
// one in our own offer, but only on the first H.264 variant, and the server
// answers with another, so it was never used. This writes it into the answer.
//
// Size (Firefox): the server answers with H.264 level 3.1, which Firefox takes
// as a limit of exactly 1280x720. The server only passes video on, so this
// raises it to 5.1 (4K at 30 fps); viewers decode what they get either way.

let startKbps = 0;

/** The answer with a starting speed and room for a full-size screen on every H.264 variant in it. */
export function forScreen(sdp: string, kbps: number): string {
  const variants = new Set([...sdp.matchAll(/^a=rtpmap:(\d+) H264\/90000/gim)].map((m) => m[1]));
  return sdp.replace(/^a=fmtp:(\d+) [^\r\n]*/gm, (line, variant: string) =>
    variants.has(variant) && !line.includes("x-google-start-bitrate")
      ? `${line.replace(/(profile-level-id=[0-9a-f]{4})([0-9a-f]{2})/i, (all, profile: string, level: string) =>
          parseInt(level, 16) < 0x33 ? `${profile}33` : all,
        )};x-google-start-bitrate=${kbps}`
      : line,
  );
}

let hooked = false;
function hook() {
  if (hooked || typeof RTCPeerConnection === "undefined") return;
  hooked = true;
  const original = RTCPeerConnection.prototype.setRemoteDescription;
  RTCPeerConnection.prototype.setRemoteDescription = function (this: RTCPeerConnection, ...args: unknown[]) {
    const desc = args[0] as RTCSessionDescriptionInit | undefined;
    if (startKbps && desc?.type === "answer" && desc.sdp) {
      args[0] = { type: "answer", sdp: forScreen(desc.sdp, startKbps) };
    }
    return (original as (...a: unknown[]) => Promise<void>).apply(this, args);
  } as typeof original;
}

/** Call before publishing a screen of up to `bitrate` (bits a second), and with 0 when it ends. */
export function startFast(bitrate: number) {
  hook();
  // a sensible start, not the limit: a slow connection has to cope with it for a moment
  startKbps = bitrate ? Math.min(3000, Math.round((bitrate * 0.8) / 1000)) : 0;
}
