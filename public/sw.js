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

// Push notifications: every in-app notification also arrives here when the person turned push on for this device.
self.addEventListener("push", (e) => {
  let msg = {};
  try {
    msg = e.data ? e.data.json() : {};
  } catch {
    msg = { title: e.data ? e.data.text() : "" };
  }
  const shown = self.registration.showNotification(msg.title || "ERAM Business Plus", {
    body: msg.body || "",
    icon: "/eram-workforce-app-icon-512.png",
    badge: "/eram-workforce-icon-512.png",
    tag: msg.tag || undefined,
    renotify: !!msg.tag,
    data: { href: typeof msg.href === "string" && msg.href.startsWith("/") ? msg.href : "/notifications" },
  });
  // The number on the Home Screen icon, where the phone supports it.
  const badge =
    typeof msg.unread === "number" && self.navigator.setAppBadge
      ? (msg.unread > 0 ? self.navigator.setAppBadge(msg.unread) : self.navigator.clearAppBadge()).catch(() => {})
      : Promise.resolve();
  e.waitUntil(Promise.all([shown, badge]));
});

// Tapping a notification opens its page: in an app window that's already open, or a new one.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.href) || "/notifications", self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      const win = list.find((c) => new URL(c.url).origin === self.location.origin);
      if (win) {
        await win.focus();
        return win.navigate ? win.navigate(url).catch(() => self.clients.openWindow(url)) : self.clients.openWindow(url);
      }
      return self.clients.openWindow(url);
    }),
  );
});
