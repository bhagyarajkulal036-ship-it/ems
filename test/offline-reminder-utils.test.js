const assert = require("node:assert/strict");
const test = require("node:test");
const { getExpiryReminderProducts } = require("../public/offline-reminder-utils");

test("offline reminders match the server's UTC tomorrow-through-seven-day window", () => {
    const products = [
        { id: 1, expiry_date: "2026-12-10" },
        { id: 2, expiry_date: "2026-12-11" },
        { id: 3, expiry_date: "2026-12-12" },
        { id: 4, expiry_date: "2026-12-17" },
        { id: 5, expiry_date: "2026-12-18" },
        { id: 6, expiry_date: "invalid" }
    ];

    assert.deepEqual(
        getExpiryReminderProducts(products, new Date("2026-12-10T23:59:59Z")),
        [products[1], products[2], products[3]]
    );
});

test("rejects malformed inventory input", () => {
    assert.throws(() => getExpiryReminderProducts(null), /must be an array/);
});
