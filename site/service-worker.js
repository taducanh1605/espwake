const CACHE_NAME = "esp-wake-shell-v54-fdf842bafb3611df";
const APP_SHELL = [
    "./",
    "./index.html",
    "./css/styles.css?v=20261210-multi1",
    "./js/gsap.min.js?v=20261205-ui1",
    "./js/theme.js?v=20261127-dark1",
    "./js/encrypted-config.js?v=20261210-multi1",
    "./js/script.js?v=20261210-multi1",
    "./manifest.webmanifest?v=3",
    "./icons/esp-wake-192.png?v=3",
    "./icons/esp-wake-512.png?v=3",
    "./icons/power-button.png"
];

self.addEventListener("install", (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
    );
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys().then((keys) => Promise.all(
            keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        ))
    );
    self.clients.claim();
});

self.addEventListener("fetch", (event) => {
    if (event.request.method !== "GET") return;
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) return;
    const isDocument = event.request.mode === "navigate";

    event.respondWith(
        fetch(event.request)
            .then((response) => {
                if (response && response.ok) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
                }
                return response;
            })
            .catch(() => caches.match(event.request).then((cached) => cached || (isDocument ? caches.match("./index.html") : undefined)))
    );
});
