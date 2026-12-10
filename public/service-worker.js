const CACHE_NAME = "ems-v6";

const FILES = [
    "./login.html",
    "./login.js",
    "./dashboard.html",
    "./dashboard.js",
    "./date-scanner-utils.js",
    "./offline-reminder-utils.js",
    "./product-status-utils.js",
    "./style.css",
    "./dashboard.css",
    "./icon-192.png"
];

self.addEventListener("install", event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => {
            return cache.addAll(FILES);
        })
    );
});

self.addEventListener("activate", event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys.filter(key => key !== CACHE_NAME)
                    .map(key => caches.delete(key))
            )
        )
    );
});

self.addEventListener("push", event => {
    let payload = {};

    if (event.data) {
        try {
            payload = event.data.json();
        } catch (error) {
            payload = { body: event.data.text() };
        }
    }

    if (!payload || typeof payload !== "object") {
        payload = {};
    }

    event.waitUntil(
        self.registration.showNotification(payload.title || "Data EMS", {
            body: payload.body || "You have products to review.",
            icon: payload.icon || "./icon-192.png",
            badge: payload.badge || "./icon-192.png",
            tag: payload.tag || "",
            renotify: false,
            data: { url: payload.url || "/dashboard.html" }
        })
    );
});

self.addEventListener("notificationclick", event => {
    event.notification.close();
    const targetUrl = new URL(
        event.notification.data.url || "/dashboard.html",
        self.location.origin
    ).href;

    event.waitUntil(
        self.clients.matchAll({ type: "window", includeUncontrolled: true })
            .then((windowClients) => {
                const existingClient = windowClients.find((client) => client.url === targetUrl);
                return existingClient
                    ? existingClient.focus()
                    : self.clients.openWindow(targetUrl);
            })
    );
});

self.addEventListener("fetch", event => {
    if (event.request.method !== "GET") return;

    const url = new URL(event.request.url);

    if (url.origin !== self.location.origin) return;

    event.respondWith(
        fetch(event.request).catch(() =>
            caches.match(event.request)
        )
    );
});