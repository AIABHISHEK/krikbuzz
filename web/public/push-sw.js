// Wicket alerts. The app's service worker loads this file (importScripts in vite.config.ts).
// The server sends { title, body, url, tag }; see server/src/push/alerts.ts.

/** A match page of this app ("/match/<id>"), or "/" for anything else (other sites included). */
function appPath(value) {
  if (typeof value !== "string") return "/";
  const url = new URL(value, self.location.origin);
  return url.origin === self.location.origin && url.pathname.startsWith("/match/") ? url.pathname : "/";
}

self.addEventListener("push", (event) => {
  let alert = null;
  try {
    alert = event.data ? event.data.json() : null;
  } catch {
    alert = null;
  }
  const valid = alert && typeof alert.title === "string" && typeof alert.body === "string";
  // A push must always show a notification, so a message we cannot read gets a plain one.
  const title = valid ? alert.title : "Krikbuzz Live";
  const url = valid && appPath(alert.url) !== "/" ? appPath(alert.url) : "/";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: valid ? alert.body : "A wicket fell in a match you follow.",
      // One notification per match: a newer wicket replaces an unread one, and still alerts.
      tag: valid && typeof alert.tag === "string" ? alert.tag : "wicket",
      renotify: true,
      icon: "/pwa-192x192.png",
      badge: "/pwa-64x64.png",
      data: { url },
    }),
  );
});

// Tapping the notification focuses the match if it is open, otherwise opens it.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(appPath(event.notification.data && event.notification.data.url), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url === url);
      return open ? open.focus() : self.clients.openWindow(url);
    }),
  );
});
