// Sources yield files for local review. No Matrix credentials or pack keys
// are passed to HTTP providers, and no preview is an upload.
export type Candidate = { name: string; load: () => Promise<Blob> };
export type Collection = { title: string; signalId?: string; items: Candidate[] };
export const MAX_FILES = 200;
export const MAX_BYTES = 48 * 1024 * 1024;
export const MAX_IMAGE = 4 * 1024 * 1024;
const raster = /\.(?:png|apng|webp|gif|jpe?g)$/i;

export async function fetchBytes(url: string, signal: AbortSignal, limit = MAX_IMAGE) {
  const request = () => fetch(url, {
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  });
  let response = await request();
  // A whole collection can briefly hit a busy CDN edge. Retry one time,
  // preserving cancellation and leaving permanent failures alone.
  if ([502, 503, 504].includes(response.status)) {
    await response.body?.cancel();
    await new Promise(resolve => setTimeout(resolve, 750 + Math.random() * 500));
    signal.throwIfAborted();
    response = await request();
  }
  if (!response.ok || !response.body) throw Error(`Could not fetch stickers (HTTP ${response.status}).`);
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw Error("Sticker download exceeds the size limit.");
    }
    chunks.push(value);
  }
  return new Blob(chunks).arrayBuffer();
}

async function unzip(file: File, signal: AbortSignal, maxFiles: number, maxBytes: number) {
  if (file.size > MAX_BYTES) throw Error("Choose a ZIP smaller than 48 MB.");
  const buffer = await file.arrayBuffer();
  signal.throwIfAborted();
  const worker = new Worker(new URL("./archive.worker.ts", import.meta.url), { type: "module" });
  let abort: () => void = () => {};
  try {
    return await new Promise<File[]>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort);
      worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data);
      worker.onerror = () => reject(Error("Failed to read ZIP. Try adding the images directly."));
      worker.postMessage({ buffer, maxFiles, maxBytes, maxImage: MAX_IMAGE, raster }, [buffer]);
    });
  } finally {
    signal.removeEventListener("abort", abort);
    worker.terminate();
  }
}

export async function localFiles(files: File[], signal: AbortSignal): Promise<Collection> {
  const items: Candidate[] = [];
  let total = 0;
  for (const file of files) {
    signal.throwIfAborted();
    const images = /\.zip$/i.test(file.name)
      ? await unzip(file, signal, MAX_FILES - items.length, MAX_BYTES - total)
      : [file];
    for (const image of images) {
      if (!raster.test(image.name) && !image.type.startsWith("image/")) continue;
      total += image.size;
      if (total > MAX_BYTES || items.length >= MAX_FILES || image.size > MAX_IMAGE) {
        throw Error("Choose up to 200 images, 4 MB each and 48 MB in total.");
      }
      items.push({ name: image.name, load: async () => image });
    }
  }
  return { title: files.length === 1 ? files[0].name : "Local files", items };
}

// Public community packs only. Build both URLs ourselves and never follow
// arbitrary download_url fields from repository metadata.
export async function githubFolder(link: string, signal: AbortSignal): Promise<Collection> {
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/tree\/([\w.-]+)\/(.+?)\/?$/i.exec(link);
  if (!match) throw Error("Paste a GitHub folder link containing /tree/branch/folder.");
  const [, owner, repo, branch, path] = match;
  const directory = path.split("/").map(decodeURIComponent);
  const encode = (value: string) => {
    if (!value || value === "." || value === ".." || /[\\/]/.test(value)) throw Error("Invalid folder path.");
    return encodeURIComponent(value);
  };
  const root = [owner, repo].map(encode).join("/");
  const folder = directory.map(encode).join("/");
  const api = `https://api.github.com/repos/${root}/contents/${folder}?ref=${encode(branch)}`;
  const entries = JSON.parse(new TextDecoder().decode(await fetchBytes(api, signal)));
  if (!Array.isArray(entries)) throw Error("Choose a public folder of sticker images.");
  const items: Candidate[] = [];
  for (const entry of entries) {
    if (entry.type !== "file" || !raster.test(entry.name) || entry.size > MAX_IMAGE) continue;
    const url = `https://raw.githubusercontent.com/${root}/${branch}/${folder}/${encode(entry.name)}`;
    items.push({ name: entry.name, load: async () => new Blob([await fetchBytes(url, signal)]) });
  }
  return { title: repo, items };
}
