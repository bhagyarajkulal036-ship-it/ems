const cron = require("node-cron");
const webpush = require("web-push");
const db = require("./db");

const SCHEDULED_PUSH_TIMEZONE = "Asia/Kolkata";
const SCHEDULED_PUSH_SLOTS = [
    { time: "09:00", hour: 9, label: "Morning Notification" },
    { time: "12:00", hour: 12, label: "Afternoon Notification" },
    { time: "16:00", hour: 16, label: "Evening Notification" }
];
const MAX_SCHEDULED_PUSH_ATTEMPTS = 5;
const SCHEDULED_PUSH_BATCH_SIZE = 100;

function getNotificationWindow(now = new Date()) {
    const utcStartDate = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1
    ));
    const utcEndDate = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 7
    ));

    return {
        startDate: utcStartDate.toISOString().slice(0, 10),
        endDate: utcEndDate.toISOString().slice(0, 10)
    };
}

function getInventoryDeletionCutoff(now = new Date()) {
    const utcDate = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - 7
    ));

    return utcDate.toISOString().slice(0, 10);
}

async function removeSubscription(subscriptionId) {
    await db.query(
        "DELETE FROM push_subscriptions WHERE id = $1",
        [subscriptionId]
    );
}

async function sendExpiryNotifications(now = new Date()) {
    const { startDate, endDate } = getNotificationWindow(now);
    const result = await db.query(`
        SELECT push_subscriptions.id AS subscription_id,
               push_subscriptions.subscription,
               COUNT(inventory.id)::int AS product_count
        FROM push_subscriptions
        JOIN inventory ON inventory.user_id = push_subscriptions.user_id
        WHERE inventory.expiry_date BETWEEN $1 AND $2
        GROUP BY push_subscriptions.id, push_subscriptions.subscription
        ORDER BY push_subscriptions.id
    `, [startDate, endDate]);

    const deliveryResults = {
        sent: 0,
        failed: 0,
        removed: 0
    };

    for (const row of result.rows) {
        let subscription;
        try {
            subscription = JSON.parse(row.subscription);
        } catch (error) {
            deliveryResults.failed++;
            console.error(
                `Stored push subscription ${row.subscription_id} is invalid; removing it.`
            );
            try {
                await removeSubscription(row.subscription_id);
                deliveryResults.removed++;
            } catch (removeError) {
                console.error(
                    `Could not remove invalid push subscription ${row.subscription_id}:`,
                    removeError.message
                );
            }
            continue;
        }

        const productCount = Number(row.product_count);
        const productLabel = productCount === 1 ? "product" : "products";
        const payload = JSON.stringify({
            title: "Expiry reminder",
            body: `You have ${productCount} ${productLabel} expiring within the next 7 days. Open the dashboard to review.`,
            url: "/dashboard.html",
            tag: "expiry-reminder"
        });

        try {
            await webpush.sendNotification(subscription, payload, { TTL: 86400 });
            deliveryResults.sent++;
        } catch (error) {
            deliveryResults.failed++;
            if (error.statusCode === 404 || error.statusCode === 410) {
                try {
                    await removeSubscription(row.subscription_id);
                    deliveryResults.removed++;
                } catch (removeError) {
                    console.error(
                        `Could not remove expired push subscription ${row.subscription_id}:`,
                        removeError.message
                    );
                }
            } else {
                console.error(
                    `Expiry push delivery failed for subscription ${row.subscription_id} ` +
                    `(status ${error.statusCode || "unknown"}).`
                );
            }
        }
    }

    return deliveryResults;
}

function getScheduledPushRunKey(time, now = new Date()) {
    if (!SCHEDULED_PUSH_SLOTS.some((slot) => slot.time === time)) {
        throw new Error(`Unsupported scheduled notification time: ${time}`);
    }

    const dateParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: SCHEDULED_PUSH_TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(now);
    const localDate = Object.fromEntries(
        dateParts
            .filter((part) => part.type !== "literal")
            .map((part) => [part.type, part.value])
    );

    return `${localDate.year}-${localDate.month}-${localDate.day}T${time}`;
}

async function enqueueScheduledPushes(runKey) {
    await db.query(`
        INSERT INTO scheduled_push_deliveries (run_key, subscription_id)
        SELECT $1, id
        FROM push_subscriptions
        ON CONFLICT (run_key, subscription_id) DO NOTHING
    `, [runKey]);

    await db.query(`
        DELETE FROM scheduled_push_deliveries
        WHERE created_at < NOW() - INTERVAL '30 days'
          AND status IN ('sent', 'failed')
    `);
}

async function claimPendingScheduledPushes() {
    await db.query(`
        UPDATE scheduled_push_deliveries
        SET status = 'failed',
            lease_until = NULL,
            last_error = COALESCE(last_error, 'Delivery lease expired after the final attempt')
        WHERE status = 'sending'
          AND lease_until <= NOW()
          AND attempt_count >= $1
    `, [MAX_SCHEDULED_PUSH_ATTEMPTS]);

    return db.query(`
        WITH candidates AS (
            SELECT id
            FROM scheduled_push_deliveries
            WHERE (
                status = 'pending'
                AND next_attempt_at <= NOW()
                AND attempt_count < $1
            ) OR (
                status = 'sending'
                AND lease_until <= NOW()
                AND attempt_count < $1
            )
            ORDER BY next_attempt_at, id
            LIMIT $2
            FOR UPDATE SKIP LOCKED
        ),
        claimed AS (
            UPDATE scheduled_push_deliveries AS deliveries
            SET status = 'sending',
                attempt_count = deliveries.attempt_count + 1,
                lease_until = NOW() + INTERVAL '5 minutes'
            FROM candidates
            WHERE deliveries.id = candidates.id
            RETURNING deliveries.id, deliveries.run_key,
                      deliveries.subscription_id, deliveries.attempt_count
        )
        SELECT claimed.id AS delivery_id,
               claimed.run_key,
               claimed.subscription_id,
               claimed.attempt_count,
               subscriptions.subscription
        FROM claimed
        JOIN push_subscriptions AS subscriptions
          ON subscriptions.id = claimed.subscription_id
    `, [MAX_SCHEDULED_PUSH_ATTEMPTS, SCHEDULED_PUSH_BATCH_SIZE]);
}

async function recordScheduledPushFailure(delivery, error) {
    const statusCode = Number(error.statusCode);

    if (statusCode === 404 || statusCode === 410) {
        await removeSubscription(delivery.subscription_id);
        return "removed";
    }

    const retryable = !statusCode ||
        statusCode === 408 ||
        statusCode === 429 ||
        statusCode >= 500;
    const canRetry = retryable &&
        delivery.attempt_count < MAX_SCHEDULED_PUSH_ATTEMPTS;

    if (canRetry) {
        const delaySeconds = Math.min(
            60 * (2 ** (delivery.attempt_count - 1)),
            15 * 60
        );
        await db.query(`
            UPDATE scheduled_push_deliveries
            SET status = 'pending',
                next_attempt_at = NOW() + ($2 * INTERVAL '1 second'),
                lease_until = NULL,
                last_error = $3
            WHERE id = $1
        `, [delivery.delivery_id, delaySeconds, error.message]);
        return "retried";
    }

    await db.query(`
        UPDATE scheduled_push_deliveries
        SET status = 'failed',
            lease_until = NULL,
            last_error = $2
        WHERE id = $1
    `, [delivery.delivery_id, error.message]);
    return "failed";
}

async function processPendingScheduledPushes() {
    const totals = { sent: 0, failed: 0, removed: 0, retried: 0 };

    while (true) {
        const result = await claimPendingScheduledPushes();

        if (result.rows.length === 0) {
            return totals;
        }

        for (const delivery of result.rows) {
            let subscription;
            try {
                subscription = JSON.parse(delivery.subscription);
            } catch (error) {
                console.error(
                    `Scheduled push subscription ${delivery.subscription_id} is invalid; removing it.`
                );
                await removeSubscription(delivery.subscription_id);
                totals.removed++;
                continue;
            }

            const payload = JSON.stringify({
                title: "Data EMS",
                body: "You have a new reminder from Data EMS. Open the website to check your updates.",
                icon: "/icon-192.png",
                badge: "/icon-192.png",
                url: "/dashboard.html",
                tag: `data-ems-${delivery.run_key}`
            });

            try {
                await webpush.sendNotification(subscription, payload, { TTL: 86400 });
                await db.query(`
                    UPDATE scheduled_push_deliveries
                    SET status = 'sent',
                        sent_at = NOW(),
                        lease_until = NULL,
                        last_error = NULL
                    WHERE id = $1
                `, [delivery.delivery_id]);
                totals.sent++;
            } catch (error) {
                console.error(
                    `Scheduled push delivery ${delivery.delivery_id} failed ` +
                    `(attempt ${delivery.attempt_count}/${MAX_SCHEDULED_PUSH_ATTEMPTS}, ` +
                    `status ${error.statusCode || "unknown"}): ${error.message}`
                );
                totals[await recordScheduledPushFailure(delivery, error)]++;
            }
        }
    }
}

async function runScheduledPushNotifications(time, now = new Date()) {
    const slot = SCHEDULED_PUSH_SLOTS.find((scheduledSlot) => scheduledSlot.time === time);
    if (!slot) {
        throw new Error(`Unsupported scheduled notification time: ${time}`);
    }

    const runKey = getScheduledPushRunKey(slot.time, now);
    await enqueueScheduledPushes(runKey);
    const result = await processPendingScheduledPushes();

    console.log(
        `${slot.label} (${SCHEDULED_PUSH_TIMEZONE}) ${runKey}: ` +
        `sent=${result.sent}, retried=${result.retried}, ` +
        `failed=${result.failed}, removed=${result.removed}`
    );

    return { runKey, ...result };
}

async function deleteExpiredInventory(now = new Date()) {
    const cutoff = getInventoryDeletionCutoff(now);
    const result = await db.query(
        "DELETE FROM inventory WHERE expiry_date <= $1",
        [cutoff]
    );

    return result.rowCount;
}

async function runDailyMaintenance(now = new Date()) {
    const [notificationResult, cleanupResult] = await Promise.allSettled([
        sendExpiryNotifications(now),
        deleteExpiredInventory(now)
    ]);

    if (notificationResult.status === "rejected") {
        console.error("Expiry notification job failed:", notificationResult.reason.message);
    }

    if (cleanupResult.status === "rejected") {
        console.error("Expired inventory cleanup failed:", cleanupResult.reason.message);
    } else if (cleanupResult.value > 0) {
        console.log(`Removed ${cleanupResult.value} inventory item(s) expired for at least 7 days.`);
    }
}

function startDailyMaintenanceSchedule() {
    return cron.schedule(
        "0 9 * * *",
        () => {
            runDailyMaintenance().catch((error) => {
                console.error("Daily inventory maintenance failed:", error.message);
            });
        },
        { timezone: "UTC", noOverlap: true }
    );
}

function startScheduledPushNotificationSchedule() {
    console.log(
        `Scheduled Data EMS pushes at ${SCHEDULED_PUSH_SLOTS.map((slot) => slot.time).join(", ")} ` +
        `(${SCHEDULED_PUSH_TIMEZONE}); retries run every 5 minutes.`
    );

    const jobs = SCHEDULED_PUSH_SLOTS.map((slot) => cron.schedule(
        `0 ${slot.hour} * * *`,
        () => {
            runScheduledPushNotifications(slot.time).catch((error) => {
                console.error(`${slot.label} scheduler failed:`, error.message);
            });
        },
        { timezone: SCHEDULED_PUSH_TIMEZONE, noOverlap: true }
    ));

    jobs.push(cron.schedule(
        "*/5 * * * *",
        () => {
            processPendingScheduledPushes().catch((error) => {
                console.error("Scheduled push retry worker failed:", error.message);
            });
        },
        { timezone: SCHEDULED_PUSH_TIMEZONE, noOverlap: true }
    ));

    return jobs;
}

module.exports = {
    getNotificationWindow,
    getInventoryDeletionCutoff,
    getScheduledPushRunKey,
    sendExpiryNotifications,
    runScheduledPushNotifications,
    processPendingScheduledPushes,
    deleteExpiredInventory,
    runDailyMaintenance,
    startDailyMaintenanceSchedule,
    startScheduledPushNotificationSchedule
};
