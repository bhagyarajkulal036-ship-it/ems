const cron = require("node-cron");
const webpush = require("web-push");
const db = require("./db");

function getNotificationWindow(now = new Date()) {
    const utcStartDate = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 3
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
            body: `You have ${productCount} ${productLabel} expiring in 3-7 days. Open the dashboard to review.`,
            url: "/dashboard.html"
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

module.exports = {
    getNotificationWindow,
    getInventoryDeletionCutoff,
    sendExpiryNotifications,
    deleteExpiredInventory,
    runDailyMaintenance,
    startDailyMaintenanceSchedule
};
