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
    getScheduledPushRunKey,
    sendExpiryNotifications,
    runScheduledPushNotifications,
    processPendingScheduledPushes,
    deleteExpiredInventory,
    startDailyMaintenanceSchedule,
    startScheduledPushNotificationSchedule
} = require("../notifications");

test("notification window covers the next 1-7 UTC days, including month boundaries", () => {
    assert.deepEqual(
        getNotificationWindow(new Date("2026-12-29T23:59:00.000Z")),
        { startDate: "2026-12-30", endDate: "2027-01-05" }
    );
});

test("inventory deletion cutoff is exactly seven UTC days in the past", () => {
    assert.equal(
        getInventoryDeletionCutoff(new Date("2026-12-04T08:30:00.000Z")),
        "2026-11-27"
    );
});

test("scheduled push run keys use the Asia/Kolkata calendar date", () => {
    const now = new Date("2026-12-06T03:30:00.000Z");

    assert.equal(getScheduledPushRunKey("09:00", now), "2026-12-06T09:00");
    assert.equal(getScheduledPushRunKey("12:00", now), "2026-12-06T12:00");
    assert.equal(getScheduledPushRunKey("16:00", now), "2026-12-06T16:00");
    assert.throws(() => getScheduledPushRunKey("10:00", now), /Unsupported scheduled/);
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
    assert.deepEqual(queries[0].values, ["2026-12-05", "2026-12-11"]);
    assert.match(queries[0].sql, /inventory\.expiry_date BETWEEN \$1 AND \$2/);
    assert.equal(sent[0].payload.title, "Expiry reminder");
    assert.match(sent[0].payload.body, /2 products/);
    assert.match(sent[0].payload.body, /within the next 7 days/);
    assert.equal(sent[0].payload.url, "/dashboard.html");
    assert.equal(sent[0].payload.tag, "expiry-reminder");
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

test("scheduled reminders run at 09:00, 12:00, and 16:00 Asia/Kolkata", (t) => {
    const originalSchedule = cron.schedule;
    const scheduled = [];
    t.after(() => {
        cron.schedule = originalSchedule;
    });

    cron.schedule = (expression, callback, options) => {
        scheduled.push({ expression, callback, options });
        return scheduled[scheduled.length - 1];
    };

    startScheduledPushNotificationSchedule();

    assert.deepEqual(
        scheduled.slice(0, 3).map((job) => job.expression),
        ["0 9 * * *", "0 12 * * *", "0 16 * * *"]
    );
    assert.equal(scheduled[3].expression, "*/5 * * * *");
    assert.ok(scheduled.every((job) => job.options.timezone === "Asia/Kolkata"));
    assert.ok(scheduled.every((job) => job.options.noOverlap === true));
});

test("scheduled push reruns do not resend a completed slot delivery", async (t) => {
    const originalQuery = db.query;
    const originalSendNotification = webpush.sendNotification;
    const originalLog = console.log;
    const runKeys = new Set();
    const sent = [];
    let scheduledRunKey;
    let deliverySent = false;
    let deliveryClaimed = false;

    t.after(() => {
        db.query = originalQuery;
        webpush.sendNotification = originalSendNotification;
        console.log = originalLog;
    });

    db.query = async (sql, values) => {
        if (sql.includes("INSERT INTO scheduled_push_deliveries")) {
            scheduledRunKey = values[0];
            runKeys.add(scheduledRunKey);
            return { rows: [], rowCount: 1 };
        }
        if (sql.includes("DELETE FROM scheduled_push_deliveries")) {
            return { rows: [], rowCount: 0 };
        }
        if (sql.includes("UPDATE scheduled_push_deliveries") && sql.includes("status = 'failed'")) {
            return { rows: [], rowCount: 0 };
        }
        if (sql.includes("WITH candidates AS")) {
            if (deliverySent || deliveryClaimed) {
                return { rows: [] };
            }
            deliveryClaimed = true;
            return {
                rows: [{
                    delivery_id: "77",
                    run_key: scheduledRunKey,
                    subscription_id: "12",
                    attempt_count: 1,
                    subscription: JSON.stringify({
                        endpoint: "https://push.example/device",
                        keys: { p256dh: "key", auth: "auth" }
                    })
                }]
            };
        }
        if (sql.includes("SET status = 'sent'")) {
            deliverySent = true;
            return { rows: [], rowCount: 1 };
        }
        throw new Error(`Unexpected scheduled notification query: ${sql}`);
    };
    webpush.sendNotification = async (subscription, payload, options) => {
        sent.push({ subscription, payload: JSON.parse(payload), options });
    };
    console.log = () => {};

    const runDate = new Date("2026-12-06T03:30:00.000Z");
    const firstRun = await runScheduledPushNotifications("09:00", runDate);
    deliveryClaimed = false;
    const secondRun = await runScheduledPushNotifications("09:00", runDate);

    assert.deepEqual([...runKeys], ["2026-12-06T09:00"]);
    assert.equal(firstRun.sent, 1);
    assert.equal(secondRun.sent, 0);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].payload.title, "Data EMS");
    assert.equal(
        sent[0].payload.body,
        "You have a new reminder from Data EMS. Open the website to check your updates."
    );
    assert.equal(sent[0].payload.icon, "/icon-192.png");
    assert.equal(sent[0].payload.url, "/dashboard.html");
    assert.equal(sent[0].payload.tag, "data-ems-2026-12-06T09:00");
    assert.equal(sent[0].options.TTL, 86400);
});

test("transient scheduled push failures are persisted for retry", async (t) => {
    const originalQuery = db.query;
    const originalSendNotification = webpush.sendNotification;
    const originalError = console.error;
    const queries = [];
    let claimed = false;

    t.after(() => {
        db.query = originalQuery;
        webpush.sendNotification = originalSendNotification;
        console.error = originalError;
    });

    db.query = async (sql, values) => {
        queries.push({ sql, values });
        if (sql.includes("WITH candidates AS")) {
            if (claimed) {
                return { rows: [] };
            }
            claimed = true;
            return {
                rows: [{
                    delivery_id: "88",
                    run_key: "2026-12-06T09:00",
                    subscription_id: "13",
                    attempt_count: 1,
                    subscription: JSON.stringify({ endpoint: "https://push.example/retry" })
                }]
            };
        }
        return { rows: [], rowCount: 1 };
    };
    webpush.sendNotification = async () => {
        const error = new Error("temporarily unavailable");
        error.statusCode = 503;
        throw error;
    };
    console.error = () => {};

    const result = await processPendingScheduledPushes();

    assert.deepEqual(result, { sent: 0, failed: 0, removed: 0, retried: 1 });
    const retryUpdate = queries.find(({ sql }) => sql.includes("SET status = 'pending'"));
    assert.ok(retryUpdate);
    assert.deepEqual(retryUpdate.values, ["88", 60, "temporarily unavailable"]);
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
        data: {
            json: () => ({
                title: "Data EMS",
                body: "You have a new reminder from Data EMS.",
                icon: "/icon-192.png",
                tag: "data-ems-2026-12-06T09:00",
                url: "/dashboard.html"
            })
        },
        waitUntil: (promise) => { pushTask = promise; }
    });
    await pushTask;

    assert.equal(notifications[0].title, "Data EMS");
    assert.equal(notifications[0].options.body, "You have a new reminder from Data EMS.");
    assert.equal(notifications[0].options.icon, "/icon-192.png");
    assert.equal(notifications[0].options.badge, "./icon-192.png");
    assert.equal(notifications[0].options.tag, "data-ems-2026-12-06T09:00");
    assert.equal(notifications[0].options.renotify, false);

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
