const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const dashboardSource = fs.readFileSync(
    path.join(__dirname, "..", "public", "dashboard.js"),
    "utf8"
);
const notificationSectionStart = dashboardSource.indexOf("// Enable Notifications");
const notificationSectionEnd = dashboardSource.indexOf("// Start dashboard", notificationSectionStart);
const notificationSection = dashboardSource.slice(notificationSectionStart, notificationSectionEnd);

function createHarness(permissionState, options = {}) {
    const attributes = new Map([["aria-checked", "false"]]);
    const button = {
        title: "",
        attributes,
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
    const toast = {
        className: "notification-toast",
        classList: {
            add: (name) => toastClasses.add(name),
            remove: (name) => toastClasses.delete(name),
            contains: (name) => toastClasses.has(name)
        },
        setAttribute: (name, value) => toastAttributes.set(name, value),
        getAttribute: (name) => toastAttributes.get(name),
        querySelector: (selector) => selector === ".notification-toast-icon"
            ? toastIcon
            : toastMessage
    };
    const toastIcon = { textContent: "" };
    const toastMessage = { textContent: "" };
    const alerts = [];
    const timers = [];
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
    const registration = {
        pushManager: {
            getSubscription: async () => ({ endpoint: "https://push.example/subscription" })
        }
    };
    const context = {
        enableNotificationsBtn: button,
        notificationToast: toast,
        notificationToastIcon: toastIcon,
        notificationToastMessage: toastMessage,
        Notification: notification,
        window: {
            Notification: notification,
            PushManager: {},
            clearTimeout: () => {},
            setTimeout: (callback, delay) => {
                timers.push({ callback, delay });
                return timers.length;
            }
        },
        navigator: { serviceWorker: { ready: Promise.resolve(registration) } },
        urlBase64ToUint8Array: () => new Uint8Array(),
        fetch: async () => ({
            ok: options.responseOk !== false,
            json: async () => options.responseOk === false
                ? { message: "Subscription failed" }
                : {}
        }),
        alert: (message) => alerts.push(message),
        console: { log: () => {}, error: () => {} }
    };

    vm.runInNewContext(notificationSection, context);

    return { button, toast, toastIcon, toastMessage, toastClasses, toastAttributes, alerts, timers };
}

test("notification switch reflects granted permission after reload without another prompt", async () => {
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
    assert.equal(firstVisit.toastMessage.textContent, "Notifications enabled successfully!");
    assert.equal(firstVisit.toastIcon.textContent, "✓");
    assert.equal(firstVisit.toast.className, "notification-toast notification-toast-success");
    assert.equal(firstVisit.toastAttributes.get("aria-hidden"), "false");
    assert.equal(firstVisit.timers[0].delay, 3000);
    firstVisit.timers[0].callback();
    assert.equal(firstVisit.toastClasses.has("is-visible"), false);
    assert.equal(firstVisit.toastAttributes.get("aria-hidden"), "true");
    assert.deepEqual(firstVisit.alerts, []);

    const revisit = createHarness(permissionState);

    assert.equal(revisit.button.getAttribute("aria-checked"), "true");
    assert.equal(permissionState.requestCount, 1);
});

test("denied notification permission is shown without prompting again", async () => {
    const permissionState = {
        permission: "denied",
        grantedPermission: "granted",
        requestCount: 0
    };
    const visit = createHarness(permissionState);

    assert.equal(visit.button.getAttribute("aria-checked"), "false");
    await visit.button.onClick();

    assert.equal(visit.button.getAttribute("aria-checked"), "false");
    assert.equal(permissionState.requestCount, 0);
    assert.equal(visit.toastMessage.textContent, "Notification permission denied");
    assert.equal(visit.toastIcon.textContent, "!");
    assert.equal(visit.toast.className, "notification-toast notification-toast-warning");
    assert.deepEqual(visit.alerts, []);
});

test("a denied permission response leaves the switch off and reports the result", async () => {
    const permissionState = {
        permission: "default",
        grantedPermission: "denied",
        requestCount: 0
    };
    const visit = createHarness(permissionState);

    await visit.button.onClick();

    assert.equal(visit.button.getAttribute("aria-checked"), "false");
    assert.equal(permissionState.requestCount, 1);
    assert.equal(visit.toastMessage.textContent, "Notification permission denied");
    assert.equal(visit.toastIcon.textContent, "!");
    assert.deepEqual(visit.alerts, []);
});

test("subscription failures show an error toast without turning off granted permission", async () => {
    const permissionState = {
        permission: "granted",
        grantedPermission: "granted",
        requestCount: 0
    };
    const visit = createHarness(permissionState, { responseOk: false });

    await visit.button.onClick();

    assert.equal(visit.button.getAttribute("aria-checked"), "true");
    assert.equal(permissionState.requestCount, 0);
    assert.match(visit.toastMessage.textContent, /Notification error: Subscription failed/);
    assert.equal(visit.toastIcon.textContent, "×");
    assert.equal(visit.toast.className, "notification-toast notification-toast-error");
    assert.deepEqual(visit.alerts, []);
});
