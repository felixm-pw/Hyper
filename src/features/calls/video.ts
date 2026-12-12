// Cameras in calls: your webcam, and everyone else's as call.ts receives them.
//
// Everything is a MediaStream keyed by user ID, so the call stage doesn't care
// where a picture comes from: LiveKit, your own camera, or (fake calls, the
// playground) a test pattern drawn on a canvas.
//
// Quality: 1280×720 at 30 fps, sent as three sizes at once (simulcast:
// 1280×720, 640×360, 320×180) so each viewer's tile gets the size it needs.

import { createSignal } from "solid-js";
import { accentFromId } from "@/styles/accent";

// ----------------------------------------------------------- which camera

const CAMERA_DEVICE = "hyper.video.cameraDevice";
const [cameraDevice, setCameraDevicePref] = createSignal(localStorage.getItem(CAMERA_DEVICE) ?? "");
/** The chosen camera's device ID ("" = the system default). Per computer, not synced. */
export { cameraDevice };
export function setCameraDevice(id: string) {
  localStorage.setItem(CAMERA_DEVICE, id);
  setCameraDevicePref(id);
}

/** Cameras to pick from. Names show only once camera access was granted. */
export async function listCameras(): Promise<{ id: string; label: string }[]> {
  const devices = (await navigator.mediaDevices?.enumerateDevices()) ?? [];
  return devices
    .filter((d) => d.kind === "videoinput" && d.deviceId)
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

export const CAMERA = { width: 1920, height: 1080, frameRate: 30 } as const;

/** Open the chosen camera (falling back to the default if it's gone). */
export async function openCamera(): Promise<MediaStream> {
  const want = (deviceId?: string): MediaStreamConstraints => ({
    audio: false,
    video: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      width: { ideal: CAMERA.width },
      height: { ideal: CAMERA.height },
      frameRate: { ideal: CAMERA.frameRate },
    },
  });
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("No camera access here");
  try {
    return await navigator.mediaDevices.getUserMedia(want(cameraDevice() || undefined));
  } catch (e) {
    if (!cameraDevice()) throw e;
    return navigator.mediaDevices.getUserMedia(want());
  }
}

export function stopStream(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach((t) => t.stop());
  fakeStops.get(stream!)?.();
}

// ------------------------------------------------------------ who has video

const [feeds, setFeeds] = createSignal<Record<string, MediaStream>>({});
/** Everyone else's camera in your call, by user ID. */
export const videoFeeds = feeds;
/** `userId`'s camera in your call, if it's on. */
export const videoOf = (userId: string | undefined) => (userId ? feeds()[userId] : undefined);
export function setFeed(userId: string, stream: MediaStream | null) {
  setFeeds((all) => {
    const next = { ...all };
    if (stream) next[userId] = stream;
    else delete next[userId];
    return next;
  });
}
export function clearFeeds() {
  setFeeds({});
  setScreens({});
}

const [screens, setScreens] = createSignal<Record<string, MediaStream>>({});
/** Everyone else's shared screen in your call, by user ID. */
export const screenFeeds = screens;
/** `userId` is sharing their screen in your call. */
export const screenOf = (userId: string | undefined) => (userId ? screens()[userId] : undefined);
export function setScreen(userId: string, stream: MediaStream | null) {
  setScreens((all) => {
    const next = { ...all };
    if (stream) next[userId] = stream;
    else delete next[userId];
    return next;
  });
}

// ------------------------------------------------------- fake (test) cameras

const fakeStops = new Map<MediaStream, () => void>();
/** A test pattern, not a real camera (so it isn't mirrored: its writing would read backwards). */
export const isTestCamera = (stream: MediaStream) => fakeStops.has(stream);

/**
 * A pretend camera: a canvas in `userId`'s colour with their initial, a soft
 * moving light and a running clock, so you can see it's live (and smooth).
 */
export function fakeCamera(userId: string, name: string, label = name): MediaStream {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const g = canvas.getContext("2d")!;
  const color = accentFromId(userId);
  const initial = (Array.from(name.replace(/^@/, ""))[0] ?? "?").toUpperCase();
  const t0 = performance.now();
  const draw = () => {
    const t = (performance.now() - t0) / 1000;
    g.fillStyle = "#14121c";
    g.fillRect(0, 0, 640, 360);
    // a light drifting about
    const x = 320 + Math.cos(t * 0.7) * 180;
    const y = 180 + Math.sin(t * 0.9) * 90;
    const light = g.createRadialGradient(x, y, 10, x, y, 360);
    light.addColorStop(0, color);
    light.addColorStop(1, "rgba(20, 18, 28, 0)");
    g.globalAlpha = 0.85;
    g.fillStyle = light;
    g.fillRect(0, 0, 640, 360);
    g.globalAlpha = 1;
    // them: a head that bobs as if talking
    const bob = Math.sin(t * 3) * 4;
    g.fillStyle = "rgba(255, 255, 255, 0.92)";
    g.beginPath();
    g.arc(320, 160 + bob, 62, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = color;
    g.font = "700 64px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(initial, 320, 164 + bob);
    // label and clock
    g.fillStyle = "rgba(255, 255, 255, 0.85)";
    g.font = "600 20px system-ui, sans-serif";
    g.fillText(label, 320, 268);
    g.font = "500 15px ui-monospace, monospace";
    g.fillStyle = "rgba(255, 255, 255, 0.55)";
    g.fillText(`TEST CAMERA · ${t.toFixed(1)}s`, 320, 300);
  };
  draw();
  // setInterval, not requestAnimationFrame: keeps drawing when the window is in the background
  const timer = window.setInterval(draw, 1000 / 30);
  const stream = canvas.captureStream(30);
  fakeStops.set(stream, () => {
    clearInterval(timer);
    fakeStops.delete(stream);
  });
  return stream;
}

/**
 * A pretend shared screen: a desktop with a code window, a chart that moves
 * and a cursor drifting about, plus a frame counter (to see the frame rate).
 */
export function fakeScreen(userId: string, label: string, fps = 30): MediaStream {
  const W = 1280;
  const H = 720;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d")!;
  const color = accentFromId(userId);
  const t0 = performance.now();
  let frames = 0;
  const lines = [
    "export function share(screen: Screen) {",
    "  const stream = capture(screen, { fps: 60 });",
    "  for (const viewer of call.viewers) {",
    "    viewer.watch(stream); // end-to-end encrypted",
    "  }",
    "  return stream;",
    "}",
  ];
  const draw = () => {
    frames++;
    const t = (performance.now() - t0) / 1000;
    // wallpaper
    const wall = g.createLinearGradient(0, 0, W, H);
    wall.addColorStop(0, "#1b1730");
    wall.addColorStop(1, color);
    g.fillStyle = wall;
    g.fillRect(0, 0, W, H);
    // taskbar
    g.fillStyle = "rgba(10, 10, 16, 0.8)";
    g.fillRect(0, H - 44, W, 44);
    // editor window
    g.fillStyle = "#16151d";
    g.fillRect(80, 70, 640, 420);
    g.fillStyle = "#24222e";
    g.fillRect(80, 70, 640, 34);
    for (const [i, c] of ["#ff5f57", "#febc2e", "#28c840"].entries()) {
      g.fillStyle = c;
      g.beginPath();
      g.arc(102 + i * 22, 87, 7, 0, Math.PI * 2);
      g.fill();
    }
    g.font = "18px ui-monospace, monospace";
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    lines.forEach((l, i) => {
      g.fillStyle = i === Math.floor(t * 1.5) % lines.length ? "#fff" : "rgba(220, 220, 235, 0.7)";
      g.fillText(l, 104, 140 + i * 30);
    });
    // chart window, its bars moving
    g.fillStyle = "#f4f3f8";
    g.fillRect(760, 150, 440, 300);
    for (let i = 0; i < 8; i++) {
      const h = 60 + (Math.sin(t * 2 + i) + 1) * 90;
      g.fillStyle = color;
      g.fillRect(790 + i * 50, 420 - h, 34, h);
    }
    // the cursor
    const cx = W / 2 + Math.cos(t * 0.8) * 420;
    const cy = H / 2 + Math.sin(t * 1.3) * 220;
    g.fillStyle = "#fff";
    g.strokeStyle = "#000";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx, cy + 26);
    g.lineTo(cx + 7, cy + 19);
    g.lineTo(cx + 18, cy + 19);
    g.closePath();
    g.fill();
    g.stroke();
    // label and frame counter
    g.font = "600 20px system-ui, sans-serif";
    g.fillStyle = "#fff";
    g.fillText(label, 24, H - 15);
    g.font = "500 16px ui-monospace, monospace";
    g.textAlign = "right";
    g.fillText(`TEST SCREEN · ${fps} fps · frame ${frames}`, W - 24, H - 16);
  };
  draw();
  const timer = window.setInterval(draw, 1000 / fps);
  const stream = canvas.captureStream(fps);
  fakeStops.set(stream, () => {
    clearInterval(timer);
    fakeStops.delete(stream);
  });
  return stream;
}
