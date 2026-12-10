const assert = require("node:assert/strict");
const test = require("node:test");
const { extractMonthYearCandidates } = require("../public/date-scanner-utils");

test("extracts paired month/year dates despite common OCR character errors", () => {
    const dates = extractMonthYearCandidates(
        "MfgDate: BI09CH\nNS paR/2026\nUse By: HAR/20Z7"
    );

    assert.deepEqual(dates, [
        { manufacturingDate: "2026-03-01", expiryDate: "2026-03-31" },
        { manufacturingDate: "2027-03-01", expiryDate: "2027-03-31" }
    ]);
});

test("extracts dates from the enhanced crop text seen on the provided photo", () => {
    const dates = extractMonthYearCandidates("MAR/2026\nHAR/2027");

    assert.deepEqual(dates, [
        { manufacturingDate: "2026-03-01", expiryDate: "2026-03-31" },
        { manufacturingDate: "2027-03-01", expiryDate: "2027-03-31" }
    ]);
});

test("does not interpret unrelated words or invalid years as dates", () => {
    assert.deepEqual(
        extractMonthYearCandidates("BATCH/2026\nXYZ/20Z7\nMAR/1899"),
        []
    );
});

test("does not count a repeated OCR reading as a second date", () => {
    assert.deepEqual(
        extractMonthYearCandidates("MAR/2026\nMAR/2026"),
        [{ manufacturingDate: "2026-03-01", expiryDate: "2026-03-31" }]
    );
});
