const assert = require("node:assert/strict");
const test = require("node:test");
const {
    formatDateForDisplay,
    getExpiryStatus
} = require("../public/product-status-utils");

test("formats product list dates as Indian day/month/year", () => {
    assert.equal(formatDateForDisplay("2026-03-07"), "07/03/2026");
    assert.equal(formatDateForDisplay("2024-02-29"), "29/02/2024");
});

test("preserves invalid or non-ISO product dates", () => {
    assert.equal(formatDateForDisplay("2026-02-29"), "2026-02-29");
    assert.equal(formatDateForDisplay("not-a-date"), "not-a-date");
});

test("classifies expired, within-one-calendar-month, and later expiry dates", () => {
    const now = new Date("2026-01-31T15:00:00.000Z");

    assert.deepEqual(getExpiryStatus("2026-01-30", now), {
        key: "expired",
        label: "Expired"
    });
    assert.deepEqual(getExpiryStatus("2026-01-31", now), {
        key: "soon",
        label: "About to expire"
    });
    assert.deepEqual(getExpiryStatus("2026-02-28", now), {
        key: "soon",
        label: "About to expire"
    });
    assert.deepEqual(getExpiryStatus("2026-03-01", now), {
        key: "safe",
        label: "Still has time"
    });
});

test("handles leap-year month boundaries and invalid dates", () => {
    assert.equal(
        getExpiryStatus("2024-02-29", new Date("2024-01-31T00:00:00.000Z")).key,
        "soon"
    );
    assert.equal(getExpiryStatus("2026-02-29").key, "unknown");
});
