require("dotenv").config();

const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const cron = require("node-cron");
const webpush = require("web-push");
const db = require("../db");
const {
    getNotificationWindow,
    getInventoryDeletionCutoff,
    sendExpiryNotifications,
    deleteExpiredInventory,
    startDailyMaintenanceSchedule
} = require("../notifications");

test("notification window is 3-7 UTC days ahead, including month boundaries", () => {
    assert.deepEqual(
        getNotificationWindow(new Date("2026-12-29T23:59:00.000Z")),
        { startDate: "2027-01-01", endDate: "2027-01-05" }
    );
});

test("inventory deletion cutoff is exactly seven UTC days in the past", () => {
    assert.equal(
        getInventoryDeletionCutoff(new Date("2026-12-04T08:30:00.000Z")),
        "2026-11-27"
    );
});

test("expiry notifications send an aggregate push per matching subscription", async (t) => {
    const originalQuery = db.query;
    const originalSendNotification = webpush.sendNotification;
    const queries = [];
    const sent = [];

    t.after(() => {
        db.query = originalQuery;
        webpush.sendNotification = originalSendNotification;
    });

    db.query = async (sql, values) => {
        queries.push({ sql, values });
        return {
            rows: [
                {
                    subscription_id: "1",
                    subscription: JSON.stringify({ endpoint: "https://push.example/one" }),
                    product_count: 2
                },
                {
                    subscription_id: "2",
                    subscription: JSON.stringify({ endpoint: "https://push.example/two" }),
                    product_count: 1
                }
            ]
        };
    };
    webpush.sendNotification = async (subscription, payload, options) => {
        sent.push({ subscription, payload: JSON.parse(payload), options });
    };

    const result = await sendExpiryNotifications(new Date("2026-12-04T08:30:00.000Z"));

    assert.deepEqual(result, { sent: 2, failed: 0, removed: 0 });
    assert.deepEqual(queries[0].values, ["2026-12-07", "2026-12-11"]);
    assert.match(queries[0].sql, /inventory\.expiry_date BETWEEN \$1 AND \$2/);
    assert.equal(sent[0].payload.title, "Expiry reminder");
    assert.match(sent[0].payload.body, /2 products/);
    assert.match(sent[0].payload.body, /3-7 days/);
    assert.equal(sent[0].payload.url, "/dashboard.html");
    assert.equal(sent[0].options.TTL, 86400);
    assert.match(sent[1].payload.body, /1 product /);
});

test("expired push endpoints are removed after the push service rejects them", async (t) => {
    const originalQuery = db.query;
    const originalSendNotification = webpush.sendNotification;
    const executedQueries = [];

    t.after(() => {
        db.query = originalQuery;
        webpush.sendNotification = originalSendNotification;
    });

    db.query = async (sql, values) => {
        executedQueries.push({ sql, values });
        if (sql.includes("DELETE FROM push_subscriptions")) {
            return { rowCount: 1, rows: [] };
        }
        return {
            rows: [{
                subscription_id: "42",
                subscription: JSON.stringify({ endpoint: "https://push.example/gone" }),
                product_count: 1
            }]
        };
    };
    webpush.sendNotification = async () => {
        const error = new Error("gone");
        error.statusCode = 410;
        throw error;
    };

    const result = await sendExpiryNotifications(new Date("2026-12-04T08:30:00.000Z"));

    assert.deepEqual(result, { sent: 0, failed: 1, removed: 1 });
    assert.equal(executedQueries.length, 2);
    assert.deepEqual(executedQueries[1].values, ["42"]);
});

test("inventory cleanup deletes items on or after seven full days past expiry", async (t) => {
    const originalQuery = db.query;
    let executed;

    t.after(() => {
        db.query = originalQuery;
    });

    db.query = async (sql, values) => {
        executed = { sql, values };
        return { rowCount: 3, rows: [] };
    };

    const deletedCount = await deleteExpiredInventory(new Date("2026-12-04T08:30:00.000Z"));

    assert.equal(deletedCount, 3);
    assert.match(executed.sql, /DELETE FROM inventory WHERE expiry_date <= \$1/);
    assert.deepEqual(executed.values, ["2026-11-27"]);
});

test("daily maintenance is scheduled at 09:00 UTC without overlapping", (t) => {
    const originalSchedule = cron.schedule;
    let scheduled;
    t.after(() => {
        cron.schedule = originalSchedule;
    });

    cron.schedule = (expression, callback, options) => {
        scheduled = { expression, callback, options };
        return scheduled;
    };

    startDailyMaintenanceSchedule();

    assert.equal(scheduled.expression, "0 9 * * *");
    assert.equal(scheduled.options.timezone, "UTC");
    assert.equal(scheduled.options.noOverlap, true);
});

test("service worker displays push payloads and opens the dashboard on click", async () => {
    const source = fs.readFileSync(
        path.join(__dirname, "..", "public", "service-worker.js"),
        "utf8"
    );
    const listeners = new Map();
    const notifications = [];
    const openedUrls = [];
    const self = {
        location: { origin: "https://ems.example" },
        registration: {
            showNotification: async (title, options) => {
                notifications.push({ title, options });
            }
        },
        clients: {
            matchAll: async () => [],
            openWindow: async (url) => {
                openedUrls.push(url);
            }
        },
        addEventListener: (type, listener) => listeners.set(type, listener)
    };

    vm.runInNewContext(source, {
        self,
        caches: {},
        URL,
        fetch: async () => ({})
    });

    let pushTask;
    listeners.get("push")({
        data: { json: () => ({ title: "Expiry reminder", body: "1 product due", url: "/dashboard.html" }) },
        waitUntil: (promise) => { pushTask = promise; }
    });
    await pushTask;

    assert.equal(notifications[0].title, "Expiry reminder");
    assert.equal(notifications[0].options.body, "1 product due");

    let clickTask;
    const notification = {
        data: { url: "/dashboard.html" },
        close: () => {}
    };
    listeners.get("notificationclick")({
        notification,
        waitUntil: (promise) => { clickTask = promise; }
    });
    await clickTask;

    assert.deepEqual(openedUrls, ["https://ems.example/dashboard.html"]);
});
