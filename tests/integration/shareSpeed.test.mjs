// A shared screen's starting speed and size limit go on every H.264 variant in the answer, and nothing else.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const js = ts.transpileModule(readFileSync("src/features/calls/shareSpeed.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
}).outputText;
const { forScreen } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

const answer = [
  "m=audio 9 UDP/TLS/RTP/SAVPF 111", "a=rtpmap:111 opus/48000/2", "a=fmtp:111 useinbandfec=1",
  "m=video 9 UDP/TLS/RTP/SAVPF 108 109 116", "a=rtpmap:108 H264/90000", "a=fmtp:108 profile-level-id=42e01f",
  "a=rtpmap:109 rtx/90000", "a=fmtp:109 apt=108", "a=rtpmap:116 H264/90000", "a=fmtp:116 profile-level-id=4d001f", "",
].join("\r\n");

test("speed and size go on H.264 only, once", () => {
  const out = forScreen(answer, 3000);
  assert.match(out, /a=fmtp:108 profile-level-id=42e033;x-google-start-bitrate=3000\r\n/);
  assert.match(out, /a=fmtp:116 profile-level-id=4d0033;x-google-start-bitrate=3000\r\n/);
  assert.match(out, /a=fmtp:111 useinbandfec=1\r\n/);
  assert.match(out, /a=fmtp:109 apt=108\r\n/);
  assert.equal(forScreen(out, 3000), out);
});
