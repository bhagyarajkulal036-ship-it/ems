(function (global) {
    function formatUtcDate(date) {
        return date.toISOString().slice(0, 10);
    }

    function getExpiryReminderProducts(products, now = new Date()) {
        if (!Array.isArray(products)) {
            throw new TypeError("Inventory products must be an array.");
        }

        const startDate = new Date(Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate() + 1
        ));
        const endDate = new Date(Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate() + 7
        ));
        const start = formatUtcDate(startDate);
        const end = formatUtcDate(endDate);

        return products.filter((product) => {
            if (!product || typeof product.expiry_date !== "string") return false;
            const expiryDate = product.expiry_date.slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return false;

            const parsedDate = new Date(`${expiryDate}T00:00:00.000Z`);
            if (Number.isNaN(parsedDate.getTime()) || formatUtcDate(parsedDate) !== expiryDate) {
                return false;
            }

            return expiryDate >= start && expiryDate <= end;
        });
    }

    const api = { getExpiryReminderProducts };

    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    } else {
        global.OfflineReminderUtils = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
