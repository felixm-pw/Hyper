// The build supplies files and version. No runtime caching of Matrix or callback URLs.
const prefix = "hyper-shell-";
const nameForBuild = prefix + version;
const assets = new Set(files);
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(nameForBuild).then((cache) => cache.addAll(files)));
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
  event.respondWith(
    caches
      .open(nameForBuild)
      .then(async (cache) => (await cache.match(request, { ignoreVary: true })) ?? fetch(request)),
  );
});
