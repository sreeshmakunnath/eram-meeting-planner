// Service worker: always goes to the network (data must be live); shows a simple page when offline.
const OFFLINE = "/offline.html";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open("offline-v2").then((c) => c.add(OFFLINE)));
  self.skipWaiting();
});

// Drop older offline pages (e.g. offline-v1 with the old app name)
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== "offline-v2").map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
