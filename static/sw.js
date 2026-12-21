/* Token Monitor service worker: caches the app shell so the UI opens instantly
   and still loads when the local server is briefly restarting. API calls are
   never cached: telemetry must always be live. */
const VERSION = "tm-v1.2.0";
const SHELL = [
  "/",
  "/index.html",
  "/css/app.css",
  "/js/core.js",
  "/js/i18n.js",
  "/js/charts.js",
  "/js/views.js",
  "/js/views2.js",
  "/js/layout.js",
  "/js/app.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // always live

  // Network first for the shell (so updates arrive), fall back to the cache.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && !url.pathname.startsWith("/api/")) {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("/index.html")))
  );
});
