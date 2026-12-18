(function (global) {
    function formatDateForDisplay(value) {
        if (typeof value !== "string") {
            return value;
        }

        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        if (!match) {
            return value;
        }

        const [, yearText, monthText, dayText] = match;
        const year = Number(yearText);
        const month = Number(monthText);
        const day = Number(dayText);
        const parsedDate = new Date(Date.UTC(year, month - 1, day));
        if (
            year < 1 ||
            parsedDate.getUTCFullYear() !== year ||
            parsedDate.getUTCMonth() !== month - 1 ||
            parsedDate.getUTCDate() !== day
        ) {
            return value;
        }

        return `${dayText}/${monthText}/${yearText}`;
    }

    function getExpiryStatus(expiryDate, now = new Date()) {
        if (typeof expiryDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
            return { key: "unknown", label: "Unknown" };
        }

        const [year, month, day] = expiryDate.split("-").map(Number);
        const expiryTimestamp = Date.UTC(year, month - 1, day);
        const parsedExpiry = new Date(expiryTimestamp);
        if (
            year < 1900 ||
            parsedExpiry.getUTCFullYear() !== year ||
            parsedExpiry.getUTCMonth() !== month - 1 ||
            parsedExpiry.getUTCDate() !== day
        ) {
            return { key: "unknown", label: "Unknown" };
        }

        const todayTimestamp = Date.UTC(
            now.getFullYear(),
            now.getMonth(),
            now.getDate()
        );
        if (expiryTimestamp < todayTimestamp) {
            return { key: "expired", label: "Expired" };
        }

        const nextMonthIndex = now.getMonth() + 1;
        const cutoffYear = now.getFullYear() + Math.floor(nextMonthIndex / 12);
        const cutoffMonth = nextMonthIndex % 12;
        const cutoffDay = Math.min(
            now.getDate(),
            new Date(Date.UTC(cutoffYear, cutoffMonth + 1, 0)).getUTCDate()
        );
        const oneMonthTimestamp = Date.UTC(cutoffYear, cutoffMonth, cutoffDay);

        return expiryTimestamp <= oneMonthTimestamp
            ? { key: "soon", label: "About to expire" }
            : { key: "safe", label: "Still has time" };
    }

    const api = { formatDateForDisplay, getExpiryStatus };

    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    } else {
        global.ProductStatusUtils = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
