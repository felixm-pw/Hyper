import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const dir = "dist-web/";
// 404.html is only for Pages: without it, a missing asset gets the home page.
const assets = (await readdir(dir + "assets")).filter((file) => file !== "404.html").sort().map((file) => "/assets/" + encodeURIComponent(file));
await copyFile("app-icon.png", dir + "icon.png");
const files = ["/", "/manifest.webmanifest", "/icon.png", ...assets];
const code = await readFile("scripts/worker.js", "utf8");
const version = createHash("sha256")
  .update(code)
  .update(JSON.stringify(files))
  .update(await readFile(dir + "index.html"))
  .update(await readFile(dir + "_headers"))
  .update(await readFile(dir + "manifest.webmanifest"))
  .update(await readFile(dir + "icon.png"))
  .digest("hex")
  .slice(0, 16);
await writeFile(
  dir + "sw.js",
  "const files=" + JSON.stringify(files) + ", version=" + JSON.stringify(version) + ";\n" + code,
);
