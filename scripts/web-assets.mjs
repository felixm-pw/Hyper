import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const dir = "dist-web/";
// 404.html is only for Pages: without it, a missing asset gets the home page.
// Strong noise suppression (23 MB) is only fetched by those who use it: not kept for offline.
const skip = /^(404\.html|df_bg-.*|DeepFilterNet3_onnx.*|deepfilternet-worklet-processor-.*)$/;
const assets = (await readdir(dir + "assets")).filter((file) => !skip.test(file)).sort().map((file) => "/assets/" + encodeURIComponent(file));
// Both drawn from app-icon.svg. Phones round the corners themselves, so theirs is square.
await copyFile("app-icon.png", dir + "icon.png");
await copyFile("app-icon-square.png", dir + "icon-square.png");
const files = ["/", "/manifest.webmanifest", "/icon.png", "/icon-square.png", ...assets];
const code = await readFile("scripts/worker.js", "utf8");
const version = createHash("sha256")
  .update(code)
  .update(JSON.stringify(files))
  .update(await readFile(dir + "index.html"))
  .update(await readFile(dir + "_headers"))
  .update(await readFile(dir + "manifest.webmanifest"))
  .update(await readFile(dir + "icon.png"))
  .update(await readFile(dir + "icon-square.png"))
  .digest("hex")
  .slice(0, 16);
await writeFile(
  dir + "sw.js",
  "const files=" + JSON.stringify(files) + ", version=" + JSON.stringify(version) + ";\n" + code,
);
