/* DFR Satellite service worker: keeps the app files on the phone so it opens with no signal.
 * Only the app's own files are cached. Case data lives in IndexedDB and is never sent anywhere.
 * Change VERSION (and APP_VERSION in app.js) whenever any file changes; the phone then fetches the new set. */
const VERSION = "1.0.2";
const CACHE = `dfr-satellite-${VERSION}`;
const FILES = ["./", "index.html", "app.js", "app.css", "dfritems.js", "manifest.webmanifest",
  "icon-180.png", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    Promise.all(FILES.map((file) => fetch(new Request(file, { cache: "reload" })).then((resp) => {
      if (!resp.ok) throw new Error(`${file}: ${resp.status}`);
      return cache.put(file, resp);
    })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("dfr-satellite-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") self.skipWaiting();
  if (event.data === "recache") {  // Settings > Clear Cache: download the app files again into a fresh cache
    const port = event.ports && event.ports[0];
    event.waitUntil(caches.open(CACHE).then((cache) =>
      Promise.all(FILES.map((file) => fetch(new Request(file, { cache: "reload" })).then((resp) => {
        if (!resp.ok) throw new Error(`${file}: ${resp.status}`);
        return cache.put(file, resp);
      })))).then(() => port && port.postMessage({ ok: true }), () => port && port.postMessage({ ok: false })));
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = req.mode === "navigate" ? await cache.match("./") || await cache.match("index.html")
      : await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    return fetch(req);
  })());
});
