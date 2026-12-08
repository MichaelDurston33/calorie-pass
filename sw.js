// The service worker: the small script a phone keeps running in the background
// so Calorie Pass notifications can arrive when the app isn't open (see
// notifications.js and supabase/functions/notify).
//
// It only shows notifications. It deliberately has no "fetch" handler, so it
// never caches the site and a hard refresh always gets the latest version.

self.addEventListener("install", () => self.skipWaiting()); // a new version takes over straight away
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// A notification arrived: { title, body, url }.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {}
  event.waitUntil(
    self.registration.showNotification(data.title || "Calorie Pass", {
      body: data.body || "",
      icon: "static/icon-192.png",
      badge: "static/favicon-32.png",
      data: { url: data.url || "./" },
    })
  );
});

// Tapping it opens Calorie Pass, or brings it to the front if it's open.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => {
      const app = open.find((c) => "focus" in c);
      return app ? app.focus() : self.clients.openWindow(event.notification.data?.url || "./");
    })
  );
});
