// The build supplies files and version. No runtime caching of Matrix or callback URLs.
const prefix = "hyper-shell-";
const nameForBuild = prefix + version;
const assets = new Set(files);
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(nameForBuild).then((cache) => cache.addAll(files.map(path => new Request(path, { cache: "no-cache" })))));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith(prefix) && name !== nameForBuild)
            .map((name) => caches.delete(name)),
        ),
      ),
  );
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== location.origin ||
    !assets.has(url.pathname) ||
    url.search ||
    request.headers.has("authorization") ||
    request.headers.has("range")
  )
    return;
  event.respondWith(serveShell(request));
});

async function serveShell(request) {
  // An open tab can keep an old worker active across reloads. Revalidate the
  // entry document online and keep the installed shell intact for offline use.
  if (request.mode === "navigate" && new URL(request.url).pathname === "/") {
    try {
      const response = await fetch(request, { cache: "no-cache", signal: AbortSignal.timeout(8000) });
      if (response.status < 500) return response;
      return (await cached(request)) ?? response;
    } catch (error) {
      const fallback = await cached(request);
      if (fallback) return fallback;
      throw error;
    }
  }
  return (await cached(request)) ?? fetch(request);
}

async function cached(request) {
  return caches.match(request, { cacheName: nameForBuild, ignoreVary: true }).catch(() => undefined);
}
