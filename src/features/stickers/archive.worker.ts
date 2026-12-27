import { unzipSync } from "fflate";

// Decode away from the UI thread. Check advertised sizes before inflation
// and return only image blobs, never filesystem paths.
self.onmessage = ({ data }) => {
  const { buffer, maxFiles, maxBytes, maxImage, raster } = data;
  try {
    let count = 0, images = 0, size = 0;
    const files = unzipSync(new Uint8Array(buffer), {
      filter(entry) {
        if (++count > 2000) throw Error("Too many entries in this ZIP.");
        if (!raster.test(entry.name) || /(^|\/)(__MACOSX|\.)/.test(entry.name)) return false;
        const bytes = entry.compression === 0 ? entry.size : entry.originalSize;
        size += bytes;
        if (++images > maxFiles || size > maxBytes || bytes > maxImage) {
          throw Error("Choose up to 200 images, 4 MB each and 48 MB in total.");
        }
        return true;
      },
    });
    self.postMessage(Object.entries(files).map(([path, bytes]) =>
      new File([bytes.slice()], path.split("/").pop()!)));
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Invalid ZIP file." });
  }
};
