const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { getExpiryReminderProducts } = require("../public/offline-reminder-utils");

const dashboardSource = fs.readFileSync(
    path.join(__dirname, "..", "public", "dashboard.js"),
    "utf8"
);
const notificationSectionStart = dashboardSource.indexOf("// Enable Notifications");
const notificationSectionEnd = dashboardSource.indexOf("// Start dashboard", notificationSectionStart);
const notificationSection = dashboardSource.slice(notificationSectionStart, notificationSectionEnd);

function createHarness(permissionState, options = {}) {
    const storage = options.storage || new Map();
    const attributes = new Map([["aria-checked", "false"]]);
    const button = {
        title: "",
        setAttribute: (name, value) => attributes.set(name, value),
        getAttribute: (name) => attributes.get(name),
        addEventListener: (type, listener) => {
            if (type === "click") {
                button.onClick = listener;
            }
        },
        removeAttribute: (name) => {
            if (name === "title") {
                button.title = "";
            }
        }
    };
    const toastClasses = new Set();
    const toastAttributes = new Map([["aria-hidden", "true"]]);
    const toastIcon = { textContent: "" };
    const toastMessage = { textContent: "" };
    const toast = {
        className: "notification-toast",
        classList: {
            add: (name) => toastClasses.add(name),
            remove: (name) => toastClasses.delete(name)
        },
        setAttribute: (name, value) => toastAttributes.set(name, value),
        querySelector: (selector) => selector === ".notification-toast-icon"
            ? toastIcon
            : toastMessage
    };
    const alerts = [];
    const timers = [];
    const requests = [];
    const displayedNotifications = [];
    const windowListeners = new Map();
    let activeSubscription = null;
    const inventory = options.inventory || { products: [], dashboardProducts: [] };
    const notification = {
        get permission() {
            return permissionState.permission;
        },
        requestPermission: async () => {
            permissionState.requestCount += 1;
            permissionState.permission = permissionState.grantedPermission;
            return permissionState.permission;
        }
    };

    function createSubscription() {
        return {
            endpoint: "https://push.example/subscription",
            unsubscribe: async () => {
                permissionState.unsubscribeCount = (permissionState.unsubscribeCount || 0) + 1;
                activeSubscription = null;
                return true;
            }
        };
    }

    if (
        permissionState.permission === "granted" &&
        storage.get("ems-notifications-enabled") !== "false"
    ) {
        activeSubscription = createSubscription();
    }

    const registration = {
        pushManager: {
            getSubscription: async () => activeSubscription,
            subscribe: async () => {
                permissionState.subscribeCount = (permissionState.subscribeCount || 0) + 1;
                if (options.subscribeError) {
                    throw options.subscribeError;
                }
                activeSubscription = createSubscription();
                return activeSubscription;
            }
        },
        showNotification: async (title, notificationOptions) => {
            displayedNotifications.push({ title, options: notificationOptions });
        }
    };
    const context = {
        enableNotificationsBtn: button,
        notificationToast: toast,
        notificationToastIcon: toastIcon,
        notificationToastMessage: toastMessage,
        Notification: notification,
        window: {
            Notification: options.supported === false ? undefined : notification,
            PushManager: options.supported === false ? undefined : {},
            localStorage: {
                getItem: (key) => storage.has(key) ? storage.get(key) : null,
                setItem: (key, value) => storage.set(key, value),
                removeItem: (key) => storage.delete(key)
            },
            clearTimeout: () => {},
            setTimeout: (callback, delay) => {
                timers.push({ callback, delay });
                return timers.length;
            },
            addEventListener: (type, listener) => windowListeners.set(type, listener)
        },
        document: {
            visibilityState: "visible",
            addEventListener: () => {}
        },
        markOfflineReminderPending: () => {},
        navigator: options.supported === false
            ? {}
            : {
                onLine: options.online !== false,
                serviceWorker: { ready: Promise.resolve(registration) }
            },
        currentUsername: options.username || null,
        currentInventoryData: inventory,
        getOfflineReminderStorageKey: (username) => `ems-offline-reminder:${username}`,
        readOfflineInventory: () => inventory,
        loadProducts: async () => inventory,
        OfflineReminderUtils: { getExpiryReminderProducts },
        VAPID_PUBLIC_KEY: "test-public-key",
        urlBase64ToUint8Array: () => new Uint8Array(),
        fetch: async (url, requestOptions) => {
            requests.push({ url, requestOptions });
            return {
                ok: options.responseOk !== false,
                json: async () => options.responseOk === false
                    ? { message: "Subscription failed" }
                    : {}
            };
        },
        alert: (message) => alerts.push(message),
        console: { log: () => {}, error: () => {} }
    };

    vm.runInNewContext(notificationSection, context);

    return {
        button,
        toast,
        toastIcon,
        toastMessage,
        toastClasses,
        toastAttributes,
        alerts,
        timers,
        requests,
        storage,
        displayedNotifications,
        navigator: context.navigator,
        processOfflineReminder: context.processOfflineReminder
    };
}

test("first enable requests permission, persists preference, and restores ON after reload", async () => {
    const permissionState = {
        permission: "default",
        grantedPermission: "granted",
        requestCount: 0
    };
    const firstVisit = createHarness(permissionState);

    assert.equal(firstVisit.button.getAttribute("aria-checked"), "false");
    await firstVisit.button.onClick();

    assert.equal(firstVisit.button.getAttribute("aria-checked"), "true");
    assert.equal(permissionState.requestCount, 1);
    assert.equal(firstVisit.storage.get("ems-notifications-enabled"), "true");
    assert.equal(firstVisit.toastMessage.textContent, "Notifications enabled successfully!");
    assert.equal(firstVisit.requests[0].url, "/api/notifications/subscribe");
    assert.equal(firstVisit.toastIcon.textContent, "✓");
    assert.equal(firstVisit.timers[0].delay, 3000);
    firstVisit.timers[0].callback();
    assert.equal(firstVisit.toastClasses.has("is-visible"), false);
    assert.equal(firstVisit.toastAttributes.get("aria-hidden"), "true");
    assert.deepEqual(firstVisit.alerts, []);

    const revisit = createHarness(permissionState, { storage: firstVisit.storage });

    assert.equal(revisit.button.getAttribute("aria-checked"), "true");
    assert.equal(permissionState.requestCount, 1);
});

test("clicking an enabled switch turns off the website preference and removes its subscription", async () => {
    const permissionState = {
        permission: "granted",
        grantedPermission: "granted",
        requestCount: 0
    };
    const visit = createHarness(permissionState);

    assert.equal(visit.button.getAttribute("aria-checked"), "true");
    await visit.button.onClick();

    assert.equal(visit.button.getAttribute("aria-checked"), "false");
    assert.equal(visit.storage.get("ems-notifications-enabled"), "false");
    assert.equal(permissionState.requestCount, 0);
    assert.equal(permissionState.unsubscribeCount, 1);
    assert.equal(visit.requests[0].url, "/api/notifications/unsubscribe");
    assert.equal(visit.toastMessage.textContent, "Notifications turned off.");
});

test("a saved OFF preference can be turned ON without requesting granted permission again", async () => {
    const permissionState = {
        permission: "granted",
        grantedPermission: "granted",
        requestCount: 0
    };
    const storage = new Map([["ems-notifications-enabled", "false"]]);
    const visit = createHarness(permissionState, { storage });

    assert.equal(visit.button.getAttribute("aria-checked"), "false");
    await visit.button.onClick();

    assert.equal(visit.button.getAttribute("aria-checked"), "true");
    assert.equal(storage.get("ems-notifications-enabled"), "true");
    assert.equal(permissionState.requestCount, 0);
    assert.equal(visit.toastMessage.textContent, "Notifications are already enabled!");
});

test("denied permission is not requested again and shows the browser-settings warning", async () => {
    const permissionState = {
        permission: "denied",
        grantedPermission: "granted",
        requestCount: 0
    };
    const visit = createHarness(permissionState);

    await visit.button.onClick();

    assert.equal(visit.button.getAttribute("aria-checked"), "false");
    assert.equal(permissionState.requestCount, 0);
    assert.equal(visit.toastMessage.textContent, "Notification permission was denied. Please enable it in your browser settings.");
    assert.equal(visit.toastIcon.textContent, "!");
    assert.deepEqual(visit.alerts, []);
});

test("unsupported browsers receive an in-app error without an alert", async () => {
    const visit = createHarness(
        { permission: "default", grantedPermission: "granted", requestCount: 0 },
        { supported: false }
    );

    await visit.button.onClick();

    assert.equal(visit.toastMessage.textContent, "Your browser does not support notifications.");
    assert.equal(visit.toastIcon.textContent, "×");
    assert.deepEqual(visit.alerts, []);
});

test("subscription failures restore the OFF preference and show an error toast", async () => {
    const permissionState = {
        permission: "default",
        grantedPermission: "granted",
        requestCount: 0
    };
    const visit = createHarness(permissionState, { responseOk: false });

    await visit.button.onClick();

    assert.equal(visit.button.getAttribute("aria-checked"), "false");
    assert.equal(visit.storage.get("ems-notifications-enabled"), "false");
    assert.match(visit.toastMessage.textContent, /Notification error: Subscription failed/);
    assert.equal(visit.toastIcon.textContent, "×");
    assert.deepEqual(visit.alerts, []);
});

test("Chrome Incognito push registration failures explain the browser limitation", async () => {
    const permissionState = {
        permission: "granted",
        grantedPermission: "granted",
        requestCount: 0
    };
    const subscribeError = new Error("Registration failed - permission denied");
    subscribeError.name = "AbortError";
    const visit = createHarness(permissionState, {
        storage: new Map([["ems-notifications-enabled", "false"]]),
        subscribeError
    });

    await visit.button.onClick();

    assert.equal(permissionState.requestCount, 0);
    assert.equal(visit.button.getAttribute("aria-checked"), "false");
    assert.equal(visit.toastMessage.textContent, "Chrome Incognito blocks push notifications. Open Data EMS in a regular browser window.");
});

test("offline reminders stay pending and are shown once after reconnection", async () => {
    const permissionState = {
        permission: "granted",
        grantedPermission: "granted",
        requestCount: 0
    };
    const now = new Date();
    const tomorrow = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1
    )).toISOString().slice(0, 10);
    const storage = new Map([
        ["ems-notifications-enabled", "true"],
        ["ems-offline-reminder:alice", "pending"]
    ]);
    const visit = createHarness(permissionState, {
        storage,
        username: "alice",
        online: false,
        inventory: {
            products: [{ product_name: "Rice", expiry_date: tomorrow }],
            dashboardProducts: []
        }
    });

    await visit.processOfflineReminder(true);
    assert.equal(visit.displayedNotifications.length, 0);
    assert.equal(storage.has("ems-offline-reminder:alice"), true);

    visit.navigator.onLine = true;
    await visit.processOfflineReminder(true);

    assert.equal(visit.displayedNotifications.length, 1);
    assert.equal(visit.displayedNotifications[0].title, "Expiry reminder");
    assert.match(visit.displayedNotifications[0].options.body, /1 product expiring/);
    assert.equal(visit.displayedNotifications[0].options.tag, "expiry-reminder");
    assert.equal(storage.has("ems-offline-reminder:alice"), false);

    await visit.processOfflineReminder(true);
    assert.equal(visit.displayedNotifications.length, 1);
});

test("reconnection clears a reminder without notifying when no products are due soon", async () => {
    const visit = createHarness(
        { permission: "granted", grantedPermission: "granted", requestCount: 0 },
        {
            storage: new Map([
                ["ems-notifications-enabled", "true"],
                ["ems-offline-reminder:alice", "pending"]
            ]),
            username: "alice",
            inventory: { products: [], dashboardProducts: [] }
        }
    );

    await visit.processOfflineReminder(true);

    assert.equal(visit.displayedNotifications.length, 0);
    assert.equal(visit.storage.has("ems-offline-reminder:alice"), false);
});
