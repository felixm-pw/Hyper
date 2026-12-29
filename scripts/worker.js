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

// ------------------------------------------------------------ notifications
// From relay/push.js: just which chat. Its name comes from what Hyper last
// saved here (src/platform/web/push.ts). Phones expect every push to show
// something, so one always does.
self.addEventListener("push", (event) => {
  event.waitUntil(notify(event.data));
});
async function notify(data) {
  let room = "";
  try {
    room = String(data.json().room ?? "");
  } catch {}
  const name = room && (await chatName(room).catch(() => ""));
  const looking = (await self.clients.matchAll({ type: "window" })).some((c) => c.visibilityState === "visible");
  const tag = room || "hyper";
  await self.registration.showNotification(name || "Hyper", {
    body: "New message",
    icon: "/icon.png",
    tag, // one per chat, not a pile
    renotify: !looking,
    silent: looking,
    data: { room },
  });
  // Hyper is on screen and shows it itself.
  if (looking) for (const n of await self.registration.getNotifications({ tag })) n.close();
}

function chatName(room) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("hyper-web"); // idb-keyval's, see session.ts
    open.onupgradeneeded = () => open.result.createObjectStore("data");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const read = open.result.transaction("data").objectStore("data").get("pushNames");
      read.onsuccess = () => resolve(read.result?.[room] ?? "");
      read.onerror = () => reject(read.error);
      read.transaction.oncomplete = () => open.result.close();
    };
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openChat(event.notification.data?.room));
});
async function openChat(room) {
  const [page] = await self.clients.matchAll({ type: "window" });
  if (!page) return self.clients.openWindow("/" + (room ? "#room=" + encodeURIComponent(room) : ""));
  if (room) page.postMessage({ openRoom: room });
  await page.focus();
}
