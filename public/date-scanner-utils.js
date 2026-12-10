(function (global) {
    const MONTHS = [
        ["JAN", "JANUARY"],
        ["FEB", "FEBRUARY"],
        ["MAR", "MARCH"],
        ["APR", "APRIL"],
        ["MAY"],
        ["JUN", "JUNE"],
        ["JUL", "JULY"],
        ["AUG", "AUGUST"],
        ["SEP", "SEPT", "SEPTEMBER"],
        ["OCT", "OCTOBER"],
        ["NOV", "NOVEMBER"],
        ["DEC", "DECEMBER"]
    ];

    function editDistance(left, right) {
        const row = Array.from({ length: right.length + 1 }, (_, index) => index);

        for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
            let diagonal = row[0];
            row[0] = leftIndex;

            for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
                const above = row[rightIndex];
                row[rightIndex] = Math.min(
                    row[rightIndex] + 1,
                    row[rightIndex - 1] + 1,
                    diagonal + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1)
                );
                diagonal = above;
            }
        }

        return row[right.length];
    }

    function findMonth(token) {
        let closestMonth = null;
        let closestDistance = 2;

        MONTHS.forEach((names, index) => {
            names.forEach((name) => {
                const distance = editDistance(token, name);
                if (distance < closestDistance) {
                    closestMonth = index + 1;
                    closestDistance = distance;
                }
            });
        });

        return closestMonth;
    }

    function normalizeYear(token) {
        const digits = token
            .toUpperCase()
            .replace(/[OQD]/g, "0")
            .replace(/[IL|]/g, "1")
            .replace(/Z/g, "2")
            .replace(/S/g, "5")
            .replace(/B/g, "8");

        if (!/^(?:\d{2}|\d{4})$/.test(digits)) return null;

        const year = Number(digits);
        const normalizedYear = digits.length === 2
            ? year + (year < 50 ? 2000 : 1900)
            : year;

        return normalizedYear >= 1900 && normalizedYear <= 9999
            ? normalizedYear
            : null;
    }

    function daysInMonth(year, month) {
        return new Date(Date.UTC(year, month, 0)).getUTCDate();
    }

    function formatDate(year, month, day) {
        return [
            String(year).padStart(4, "0"),
            String(month).padStart(2, "0"),
            String(day).padStart(2, "0")
        ].join("-");
    }

    function extractMonthYearCandidates(text) {
        const candidates = [];
        const pattern = /\b([A-Z]{3,9})\s*[./-]\s*([A-Z0-9]{2,4})\b/gi;
        let match;

        while ((match = pattern.exec(text)) !== null) {
            const month = findMonth(match[1].toUpperCase());
            const year = normalizeYear(match[2]);
            if (!month || !year) continue;

            const candidate = {
                manufacturingDate: formatDate(year, month, 1),
                expiryDate: formatDate(year, month, daysInMonth(year, month))
            };
            if (!candidates.some(({ manufacturingDate }) =>
                manufacturingDate === candidate.manufacturingDate
            )) {
                candidates.push(candidate);
            }
        }

        return candidates;
    }

    const api = { extractMonthYearCandidates };

    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    } else {
        global.DateScannerUtils = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
