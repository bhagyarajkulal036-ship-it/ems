const enableNotificationsBtn = document.getElementById("enableNotificationsBtn");
const notificationToast = document.getElementById("notificationToast");
const notificationToastIcon = notificationToast
    ? notificationToast.querySelector(".notification-toast-icon")
    : null;
const notificationToastMessage = notificationToast
    ? notificationToast.querySelector(".notification-toast-message")
    : null;

// Replace this with your actual VAPID PUBLIC KEY
const VAPID_PUBLIC_KEY = "BEl_xDVfZ48yOjFBGNMGRT0rVkPh9vW8ZON93PbDo_Sb3Siiy-4wJImTm__bOTdLWPUJPqgu944kzQVeZ0rLrlg";
const menuBtn = document.getElementById("menuBtn");
const sidebar = document.getElementById("sidebar");

const dashboardBtn = document.getElementById("dashboardBtn");
const inventoryBtn = document.getElementById("inventoryBtn");
const settingsBtn = document.getElementById("settingsBtn");

const dashboardSection = document.getElementById("dashboardSection");
const inventorySection = document.getElementById("inventorySection");
const settingsPanel = document.getElementById("settingsPanel");

const productForm = document.getElementById("productForm");

const productName = document.getElementById("productName");
const quantity = document.getElementById("quantity");
const mfgDate = document.getElementById("mfgDate");
const expiryDate = document.getElementById("expiryDate");

const dashboardTable = document.getElementById("dashboardTable");
const inventoryTable = document.getElementById("inventoryTable");

const message = document.getElementById("message");
const logoutBtn = document.getElementById("logoutBtn");
const offlineUsernameStorageKey = "ems-offline-username";
let currentUsername = null;
let currentInventoryData = null;

document.addEventListener("copy", event => event.preventDefault());
document.addEventListener("cut", event => event.preventDefault());

document.querySelectorAll(".brand-logo, .welcome-logo").forEach(logo => {
    logo.addEventListener("contextmenu", event => event.preventDefault());
});

async function readApiJson(response, fallbackMessage) {
    const responseText = await response.text();
    try {
        return JSON.parse(responseText);
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }

        throw new Error(
            `${fallbackMessage} (HTTP ${response.status}; the API returned a non-JSON response)`
        );
    }
}

function getOfflineInventoryStorageKey(username) {
    return "ems-offline-inventory:" + encodeURIComponent(username);
}

function getOfflineReminderStorageKey(username) {
    return "ems-offline-reminder:" + encodeURIComponent(username);
}

function saveOfflineUsername(username) {
    try {
        window.localStorage.setItem(offlineUsernameStorageKey, username);
    } catch (error) {
        console.error("Could not save offline account information:", error);
    }
}

function readOfflineInventory(username) {
    try {
        const serializedInventory = window.localStorage.getItem(
            getOfflineInventoryStorageKey(username)
        );
        if (!serializedInventory) return null;

        const data = JSON.parse(serializedInventory);
        if (!data ||
            !Array.isArray(data.products) ||
            !Array.isArray(data.dashboardProducts)
        ) {
            throw new Error("Saved inventory has an invalid format.");
        }

        return data;
    } catch (error) {
        console.error("Could not read saved offline inventory:", error);
        return null;
    }
}

function saveOfflineInventory(data) {
    if (!currentUsername) return;

    try {
        window.localStorage.setItem(
            getOfflineInventoryStorageKey(currentUsername),
            JSON.stringify(data)
        );
    } catch (error) {
        console.error("Could not save offline inventory:", error);
    }
}

function markOfflineReminderPending() {
    if (!currentUsername) return;

    try {
        const key = getOfflineReminderStorageKey(currentUsername);
        if (!window.localStorage.getItem(key)) {
            window.localStorage.setItem(key, String(Date.now()));
        }
    } catch (error) {
        console.error("Could not record the offline reminder state:", error);
    }
}

function clearOfflineUserData(username) {
    try {
        window.localStorage.removeItem(getOfflineInventoryStorageKey(username));
        window.localStorage.removeItem(getOfflineReminderStorageKey(username));
        if (window.localStorage.getItem(offlineUsernameStorageKey) === username) {
            window.localStorage.removeItem(offlineUsernameStorageKey);
        }
    } catch (error) {
        console.error("Could not clear saved offline account data:", error);
    }
}


// Check whether user is logged in
async function checkLogin() {
    try {
        const response = await fetch("/api/me");

        if (!response.ok) {
            window.location.href = "/";
            return false;
        }

        const user = await response.json();
        if (!user || typeof user.username !== "string" || !user.username) {
            throw new Error("The signed-in account could not be identified.");
        }

        currentUsername = user.username;
        saveOfflineUsername(currentUsername);
        return true;

    } catch (error) {
        try {
            const cachedUsername = window.localStorage.getItem(offlineUsernameStorageKey);
            if (cachedUsername && readOfflineInventory(cachedUsername)) {
                currentUsername = cachedUsername;
                markOfflineReminderPending();
                return true;
            }
        } catch (storageError) {
            console.error("Could not restore the offline account:", storageError);
        }

        window.location.href = "/";
        return false;
    }
}


// Menu button
menuBtn.addEventListener("click", () => {
    sidebar.classList.toggle("show");
});


// Dashboard button
dashboardBtn.addEventListener("click", () => {

    dashboardSection.hidden = false;
    inventorySection.hidden = true;
    settingsPanel.hidden = true;

    dashboardBtn.classList.add("active");
    inventoryBtn.classList.remove("active");
    settingsBtn.classList.remove("active");
    settingsBtn.setAttribute("aria-expanded", "false");

    sidebar.classList.remove("show");

    loadProducts();
});


// Inventory button
inventoryBtn.addEventListener("click", () => {

    dashboardSection.hidden = true;
    inventorySection.hidden = false;
    settingsPanel.hidden = true;

    inventoryBtn.classList.add("active");
    dashboardBtn.classList.remove("active");
    settingsBtn.classList.remove("active");
    settingsBtn.setAttribute("aria-expanded", "false");

    sidebar.classList.remove("show");

    loadProducts();
});

// Settings button
settingsBtn.addEventListener("click", () => {
    const isExpanded = settingsBtn.getAttribute("aria-expanded") === "true";
    settingsPanel.hidden = isExpanded;
    settingsBtn.setAttribute("aria-expanded", String(!isExpanded));
    settingsBtn.classList.toggle("active", !isExpanded);
});


// Display products in a table
function displayProducts(products, table, includeStatus = false) {

    table.innerHTML = "";

    if (products.length === 0) {
        table.innerHTML = `
            <tr>
                <td colspan="6">No products added yet.</td>
            </tr>
        `;
        return;
    }

    products.forEach((product, index) => {

        const row = document.createElement("tr");

        const values = [
            index + 1,
            product.product_name,
            product.quantity,
            ProductStatusUtils.formatDateForDisplay(product.mfg_date),
            ProductStatusUtils.formatDateForDisplay(product.expiry_date)
        ];

        values.forEach(value => {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.appendChild(cell);
        });

        if (includeStatus) {
            const status = ProductStatusUtils.getExpiryStatus(product.expiry_date);
            const statusCell = document.createElement("td");
            const statusBadge = document.createElement("span");
            statusBadge.className = "product-status product-status--" + status.key;
            statusBadge.textContent = status.label;
            statusCell.appendChild(statusBadge);
            row.appendChild(statusCell);
        } else {
            const actionCell = document.createElement("td");
            const removeButton = document.createElement("button");
            removeButton.type = "button";
            removeButton.className = "remove-product-btn";
            removeButton.textContent = "×";
            removeButton.title = "Remove " + product.product_name + " from Product List";
            removeButton.setAttribute(
                "aria-label",
                "Remove " + product.product_name + " from Product List"
            );
            removeButton.addEventListener("click", () => removeDashboardProduct(product.id));
            actionCell.appendChild(removeButton);
            row.appendChild(actionCell);
        }

        table.appendChild(row);
    });
}


// Load products from database
async function loadProducts() {

    try {
        const response = await fetch("/api/inventory");

        if (response.status === 401) {
            window.location.href = "/";
            return null;
        }

        const data = await readApiJson(response, "Could not load inventory");

        if (!response.ok) {
            throw new Error(data.message || "Could not load inventory");
        }
        if (!Array.isArray(data.products) || !Array.isArray(data.dashboardProducts)) {
            throw new Error("The server returned invalid inventory data.");
        }

        currentInventoryData = data;
        saveOfflineInventory(data);
        displayProducts(data.dashboardProducts, dashboardTable);
        displayProducts(data.products, inventoryTable, true);
        message.textContent = "";
        return data;

    } catch (error) {
        if (currentUsername) {
            const cachedData = readOfflineInventory(currentUsername);
            if (cachedData) {
                if (navigator.onLine !== false) {
                    console.error("Could not load live inventory; showing saved data:", error);
                }
                currentInventoryData = cachedData;
                displayProducts(cachedData.dashboardProducts, dashboardTable);
                displayProducts(cachedData.products, inventoryTable, true);
                message.textContent = navigator.onLine === false
                    ? "Offline: showing saved inventory. Changes need an internet connection."
                    : "Could not sync inventory; showing saved data. Changes need an internet connection.";
                return cachedData;
            }
        }

        message.textContent = error.message;
        return null;
    }
}


// Add product
productForm.addEventListener("submit", async (event) => {

    event.preventDefault();

    const product = {
        productName: productName.value.trim(),
        quantity: Number(quantity.value),
        mfgDate: mfgDate.value,
        expiryDate: expiryDate.value
    };

    if (!product.productName || !Number.isInteger(product.quantity) ||
        product.quantity < 1 || !product.mfgDate || !product.expiryDate) {

        message.textContent = "Please enter valid product details.";
        return;
    }

    try {

        const response = await fetch("/api/inventory", {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify(product)
        });

        const data = await response.json();

        if (response.status === 401) {
            window.location.href = "/";
            return;
        }

        if (!response.ok) {
            throw new Error(data.message || "Unable to add product");
        }

        message.textContent = "Product added successfully!";
        message.style.color = "green";

        productForm.reset();

        await loadProducts();

    } catch (error) {

        message.textContent = error.message;
        message.style.color = "red";
    }
});


// Refresh button
productForm.addEventListener("reset", () => {

    message.textContent = "";

    setTimeout(() => {
        loadProducts();
    }, 0);
});


// Logout
logoutBtn.addEventListener("click", async () => {

    try {
        const response = await fetch("/api/logout", {
            method: "POST"
        });
        if (!response.ok) {
            throw new Error("The server could not end this session.");
        }

        if (currentUsername) {
            clearOfflineUserData(currentUsername);
        }
        window.location.href = "/";

    } catch (error) {
        message.textContent = "Logout failed: " + error.message;
    }
});
// Refresh button
document.getElementById("refreshBtn").addEventListener("click", async () => {

    // Clear input fields
    document.getElementById("productName").value = "";
    document.getElementById("quantity").value = "";
    document.getElementById("mfgDate").value = "";
    document.getElementById("expiryDate").value = "";

    // Clear message
    document.getElementById("message").textContent = "";

    // Refresh product lists
    await loadProducts();

});
async function removeDashboardProduct(productId) {
    try {
        const response = await fetch(
            "/api/dashboard-products/" + encodeURIComponent(productId),
            { method: "DELETE" }
        );

        if (response.status === 401) {
            window.location.href = "/";
            return;
        }

        if (!response.ok) {
            const data = await readApiJson(
                response,
                "Could not remove the product from the list"
            );
            throw new Error(data.message || "Could not remove the product from the list");
        }

        if (currentInventoryData) {
            const dashboardProducts = currentInventoryData.dashboardProducts.filter(
                product => String(product.id) !== String(productId)
            );
            currentInventoryData = {
                ...currentInventoryData,
                dashboardProducts
            };
            saveOfflineInventory(currentInventoryData);
            displayProducts(dashboardProducts, dashboardTable);
        }

        message.textContent = "";
    } catch (error) {
        message.textContent = error.message;
        message.style.color = "red";
    }
}

// Hide saved products from the dashboard list without removing them from inventory.
document.getElementById("clearBtn").addEventListener("click", async () => {
    try {
        const response = await fetch("/api/dashboard-products", {
            method: "DELETE"
        });

        if (response.status === 401) {
            window.location.href = "/";
            return;
        }

        if (!response.ok) {
            const data = await readApiJson(
                response,
                "Could not clear the dashboard product list"
            );
            throw new Error(data.message || "Could not clear the dashboard product list");
        }

        dashboardTable.innerHTML = "";
        if (currentInventoryData) {
            currentInventoryData = {
                ...currentInventoryData,
                dashboardProducts: []
            };
            saveOfflineInventory(currentInventoryData);
        }
        message.textContent = "";
    } catch (error) {
        message.textContent = error.message;
        message.style.color = "red";
    }
});
// Convert VAPID public key
function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - base64String.length % 4) % 4);

    const base64 = (base64String + padding)
        .replace(/-/g, "+")
        .replace(/_/g, "/");

    const rawData = window.atob(base64);

    return Uint8Array.from(
        [...rawData].map(char => char.charCodeAt(0))
    );
}


// Enable Notifications
const notificationPreferenceStorageKey = "ems-notifications-enabled";
let notificationToastTimeout;

function showNotificationToast(message, type) {
    if (!notificationToast || !notificationToastIcon || !notificationToastMessage) {
        console.error("Notification toast is unavailable.");
        return;
    }

    const icons = {
        success: "✓",
        warning: "!",
        error: "×"
    };

    notificationToast.className = `notification-toast notification-toast-${type}`;
    notificationToastIcon.textContent = icons[type];
    notificationToastMessage.textContent = message;
    notificationToast.setAttribute("aria-hidden", "false");
    notificationToast.classList.add("is-visible");

    window.clearTimeout(notificationToastTimeout);
    notificationToastTimeout = window.setTimeout(() => {
        notificationToast.classList.remove("is-visible");
        notificationToast.setAttribute("aria-hidden", "true");
    }, 3000);
}

function readWebsiteNotificationPreference() {
    try {
        const savedPreference = window.localStorage.getItem(notificationPreferenceStorageKey);

        if (savedPreference === "true") {
            return true;
        }
        if (savedPreference === "false") {
            return false;
        }
    } catch (error) {
        console.error("Could not read notification preference:", error);
        showNotificationToast("Could not read notification settings.", "error");
    }

    return "Notification" in window && Notification.permission === "granted";
}

function saveWebsiteNotificationPreference(enabled) {
    try {
        window.localStorage.setItem(
            notificationPreferenceStorageKey,
            enabled ? "true" : "false"
        );
        return true;
    } catch (error) {
        console.error("Could not save notification preference:", error);
        showNotificationToast("Could not save notification settings.", "error");
        return false;
    }
}

let websiteNotificationsEnabled = readWebsiteNotificationPreference();

function updateNotificationButtonState() {
    if (!enableNotificationsBtn) {
        return;
    }

    const permission = "Notification" in window ? Notification.permission : "unsupported";
    const isEnabled = permission === "granted" && websiteNotificationsEnabled;
    enableNotificationsBtn.setAttribute("aria-checked", isEnabled ? "true" : "false");

    if (isEnabled) {
        enableNotificationsBtn.title = "Notifications are enabled";
    } else if (permission === "denied") {
        enableNotificationsBtn.title = "Allow notifications in your browser settings";
    } else if (permission === "granted") {
        enableNotificationsBtn.title = "Notifications are turned off for this website";
    } else {
        enableNotificationsBtn.removeAttribute("title");
    }
}

function setWebsiteNotificationsEnabled(enabled) {
    const previousPreference = websiteNotificationsEnabled;
    websiteNotificationsEnabled = enabled;
    updateNotificationButtonState();

    if (!saveWebsiteNotificationPreference(enabled)) {
        websiteNotificationsEnabled = previousPreference;
        updateNotificationButtonState();
        return false;
    }

    return true;
}

async function postNotificationRequest(path, body, fallbackMessage) {
    const response = await fetch(path, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify(body)
    });
    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.message || fallbackMessage);
    }
}

function getNotificationErrorMessage(error) {
    if (
        error.name === "AbortError" &&
        /registration failed - permission denied/i.test(error.message)
    ) {
        return "Chrome Incognito blocks push notifications. Open Data EMS in a regular browser window.";
    }

    return "Notification error: " + error.message;
}

updateNotificationButtonState();
window.addEventListener("focus", updateNotificationButtonState);
window.addEventListener("storage", (event) => {
    if (event.key === notificationPreferenceStorageKey || event.key === null) {
        websiteNotificationsEnabled = readWebsiteNotificationPreference();
        updateNotificationButtonState();
    }
});

let offlineReminderBusy = false;

async function processOfflineReminder(refreshInventory) {
    if (!navigator.onLine || !currentUsername || offlineReminderBusy) return;

    const reminderKey = getOfflineReminderStorageKey(currentUsername);
    try {
        if (!window.localStorage.getItem(reminderKey)) return;
    } catch (error) {
        console.error("Could not read the pending offline reminder:", error);
        return;
    }

    offlineReminderBusy = true;
    try {
        const inventory = refreshInventory
            ? await loadProducts()
            : currentInventoryData || readOfflineInventory(currentUsername);
        if (!inventory) return;

        const expiringProducts = OfflineReminderUtils.getExpiryReminderProducts(
            inventory.products
        );
        if (
            expiringProducts.length > 0 &&
            websiteNotificationsEnabled &&
            "Notification" in window &&
            Notification.permission === "granted"
        ) {
            if (!("serviceWorker" in navigator)) {
                throw new Error("Service workers are unavailable in this browser.");
            }

            const registration = await navigator.serviceWorker.ready;
            const productLabel = expiringProducts.length === 1 ? "product" : "products";
            await registration.showNotification("Expiry reminder", {
                body: `You have ${expiringProducts.length} ${productLabel} expiring within the next 7 days. Open the dashboard to review.`,
                icon: "/icon-192.png",
                badge: "/icon-192.png",
                tag: "expiry-reminder",
                renotify: false,
                data: { url: "/dashboard.html" }
            });
        }

        window.localStorage.removeItem(reminderKey);
    } catch (error) {
        console.error("Could not deliver the missed expiry reminder:", error);
        showNotificationToast("Could not display the missed expiry reminder.", "error");
    } finally {
        offlineReminderBusy = false;
    }
}

window.addEventListener("offline", markOfflineReminderPending);
window.addEventListener("online", () => {
    processOfflineReminder(true).catch((error) => {
        console.error("Could not process the missed expiry reminder:", error);
    });
});
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
        updateNotificationButtonState();
        processOfflineReminder(true).catch((error) => {
            console.error("Could not process the missed expiry reminder:", error);
        });
    }
});

let notificationToggleBusy = false;

if (enableNotificationsBtn) {

    enableNotificationsBtn.addEventListener("click", async () => {
        if (notificationToggleBusy) {
            return;
        }

        notificationToggleBusy = true;

        try {
            if (!("serviceWorker" in navigator) ||
                !("PushManager" in window) ||
                !("Notification" in window)) {
                showNotificationToast("Your browser does not support notifications.", "error");
                return;
            }

            const permission = Notification.permission;
            const isEnabled = permission === "granted" && websiteNotificationsEnabled;

            if (isEnabled) {
                if (!setWebsiteNotificationsEnabled(false)) {
                    return;
                }

                const registration = await navigator.serviceWorker.ready;
                const subscription = await registration.pushManager.getSubscription();

                if (subscription) {
                    const endpoint = subscription.endpoint;
                    await subscription.unsubscribe();
                    await postNotificationRequest(
                        "/api/notifications/unsubscribe",
                        { endpoint },
                        "Could not disable notifications"
                    );
                }

                showNotificationToast("Notifications turned off.", "success");
                return;
            }

            const permissionResult = permission === "default"
                ? await Notification.requestPermission()
                : permission;

            if (permissionResult !== "granted") {
                updateNotificationButtonState();
                showNotificationToast(
                    permissionResult === "denied"
                        ? "Notification permission was denied. Please enable it in your browser settings."
                        : "Notification permission was not granted.",
                    "warning"
                );
                return;
            }

            if (!setWebsiteNotificationsEnabled(true)) {
                return;
            }

            const registration = await navigator.serviceWorker.ready;

            let subscription = await registration.pushManager.getSubscription();

            if (!subscription) {
                subscription = await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
                });
            }

            await postNotificationRequest(
                "/api/notifications/subscribe",
                { subscription },
                "Subscription failed"
            );
            showNotificationToast(
                permission === "granted"
                    ? "Notifications are already enabled!"
                    : "Notifications enabled successfully!",
                "success"
            );

        } catch (error) {
            console.error("Notification Error:", error);
            if (Notification.permission === "granted" && websiteNotificationsEnabled) {
                setWebsiteNotificationsEnabled(false);
            }
            showNotificationToast(getNotificationErrorMessage(error), "error");
        } finally {
            notificationToggleBusy = false;
        }
    });
}


// Start dashboard

// Start dashboard
(async function startDashboard() {

    const loggedIn = await checkLogin();

    if (loggedIn) {
        await loadProducts();
        await processOfflineReminder(false);
    }

})();
// =====================================
// CAMERA DATE SCANNER WITH OCR
// =====================================

const scanDateBtn = document.getElementById("scanDateBtn");
const dateImageInput = document.getElementById("dateImageInput");
const dateScannerDialog = document.getElementById("dateScannerDialog");
const cameraPreview = document.getElementById("cameraPreview");
const cameraStatus = document.getElementById("cameraStatus");
const captureDateBtn = document.getElementById("captureDateBtn");
const uploadDateImageBtn = document.getElementById("uploadDateImageBtn");
const closeDateScannerBtn = document.getElementById("closeDateScannerBtn");
const scanMessage = document.getElementById("scanMessage");
let scanMessageTimeout = null;
let cameraStream = null;
let tesseractLoadPromise = null;

const MONTH_PATTERN = "(?:JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:T(?:EMBER)?)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)";
const OCR_DATE_PATTERN = new RegExp(
    "\\b(?:\\d{4}\\s*[./-]\\s*\\d{1,2}(?:\\s*[./-]\\s*\\d{1,2})?|\\d{1,2}\\s*[./-]\\s*\\d{1,2}\\s*[./-]\\s*\\d{2,4}|\\d{1,2}\\s*[./-]\\s*\\d{2,4}|\\d{1,2}\\s+" +
    MONTH_PATTERN +
    "\\s+\\d{2,4}|" +
    MONTH_PATTERN +
    "\\s+\\d{1,2},?\\s+\\d{2,4}|" +
    MONTH_PATTERN +
    "\\s*[./-]?\\s*\\d{2,4})\\b",
    "gi"
);
const DATE_LABEL_PATTERN = /\b(?:MFGD?|MFD|MANUFACTUR(?:E|ED|ING)?|PKD|PACKED|PROD(?:UCTION)?|EXP(?:IRY|IRATION|IRES?)?|BEST\s*BEFORE|USE\s*BY|SELL\s*BY|BBE|VALID\s*(?:UNTIL|UPTO))\b/gi;
const EXPIRY_LABEL_PATTERN = /\b(?:EXP(?:IRY|IRATION|IRES?)?|BEST\s*BEFORE|USE\s*BY|SELL\s*BY|BBE|VALID\s*(?:UNTIL|UPTO))\b/i;
const MONTH_NUMBERS = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, september: 9, sept: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
};

function stopCameraStream() {
    captureDateBtn.disabled = true;

    if (cameraStream) {
        cameraStream.getTracks().forEach((track) => track.stop());
        cameraStream = null;
    }

    cameraPreview.srcObject = null;
}

function showScanMessage(text, type) {
    window.clearTimeout(scanMessageTimeout);
    scanMessage.textContent = text;
    scanMessage.className = "scan-message scan-message--" + type;
    scanMessage.setAttribute("aria-busy", String(type === "progress"));

    if (type !== "progress") {
        scanMessageTimeout = window.setTimeout(() => {
            scanMessage.textContent = "";
            scanMessage.className = "scan-message";
            scanMessage.removeAttribute("aria-busy");
        }, 30000);
    }
}

function cameraErrorMessage(error) {
    if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") {
        return "Camera permission was denied. Allow camera access or choose Upload Image.";
    }

    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
        return "No camera was found. You can choose Upload Image instead.";
    }

    if (error.name === "NotReadableError" || error.name === "TrackStartError") {
        return "The camera is being used by another app. Close it or choose Upload Image.";
    }

    return "Could not open the camera. Use localhost or HTTPS, or choose Upload Image.";
}

async function openDateScanner() {
    if (!dateScannerDialog.open) {
        dateScannerDialog.showModal();
    }

    cameraStatus.textContent = "Requesting camera access...";
    captureDateBtn.disabled = true;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        cameraStatus.textContent =
            "Camera access requires localhost or HTTPS. You can choose Upload Image instead.";
        return;
    }

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
            audio: false
        });

        if (!dateScannerDialog.open) {
            stream.getTracks().forEach((track) => track.stop());
            return;
        }

        cameraStream = stream;
        cameraPreview.srcObject = stream;
        await cameraPreview.play();
        captureDateBtn.disabled = false;
        cameraStatus.textContent = "Position the product dates in view, then capture.";
    } catch (error) {
        stopCameraStream();
        cameraStatus.textContent = cameraErrorMessage(error);
    }
}

function normalizeYear(value) {
    let year = Number(value);
    if (value.length === 2) {
        year += year < 50 ? 2000 : 1900;
    }
    return year;
}

function daysInMonth(year, month) {
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] || 0;
}

function formatDate(year, month, day) {
    if (!Number.isInteger(year) || year < 1900 || year > 9999 ||
        !Number.isInteger(month) || month < 1 || month > 12) {
        return null;
    }

    if (!Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)) {
        return null;
    }

    return [
        String(year).padStart(4, "0"),
        String(month).padStart(2, "0"),
        String(day).padStart(2, "0")
    ].join("-");
}

function monthNumber(value) {
    const name = value.toLowerCase();
    return MONTH_NUMBERS[name] || MONTH_NUMBERS[name.slice(0, 3)] || null;
}

function parseDateCandidate(value, dateType) {
    const numericParts = value.match(
        /^\s*(\d{1,4})\s*[./-]\s*(\d{1,4})(?:\s*[./-]\s*(\d{1,4}))?\s*$/
    );

    if (numericParts) {
        const first = numericParts[1];
        const second = numericParts[2];
        const third = numericParts[3];
        let year;
        let month;
        let day;

        if (!third) {
            if (first.length === 4) {
                year = normalizeYear(first);
                month = Number(second);
            } else {
                month = Number(first);
                year = normalizeYear(second);
            }
            day = dateType === "expiry"
                ? daysInMonth(year, month)
                : 1;
        } else if (first.length === 4) {
            year = normalizeYear(first);
            month = Number(second);
            day = Number(third);
        } else {
            year = normalizeYear(third);
            const firstNumber = Number(first);
            const secondNumber = Number(second);

            if (firstNumber > 12 && secondNumber <= 12) {
                day = firstNumber;
                month = secondNumber;
            } else if (secondNumber > 12 && firstNumber <= 12) {
                month = firstNumber;
                day = secondNumber;
            } else {
                day = firstNumber;
                month = secondNumber;
            }
        }

        return formatDate(year, month, day);
    }

    const words = value.toUpperCase().replace(/[,.-]/g, " ").trim().split(/\s+/);
    let yearToken;
    let month;
    let day = 1;

    if (words.length === 2) {
        const firstMonth = monthNumber(words[0]);
        const secondMonth = monthNumber(words[1]);

        if (firstMonth) {
            month = firstMonth;
            yearToken = words[1];
        } else if (secondMonth) {
            month = secondMonth;
            yearToken = words[0];
        }
    } else if (words.length === 3) {
        const firstMonth = monthNumber(words[0]);
        const secondMonth = monthNumber(words[1]);

        if (firstMonth) {
            month = firstMonth;
            day = Number(words[1]);
            yearToken = words[2];
        } else if (secondMonth) {
            day = Number(words[0]);
            month = secondMonth;
            yearToken = words[2];
        }
    }

    if (!month || !yearToken || !/^\d{2,4}$/.test(yearToken)) {
        return null;
    }

    const year = normalizeYear(yearToken);
    if (dateType === "expiry" && words.length === 2) {
        day = daysInMonth(year, month);
    }

    return formatDate(year, month, day);
}

function findDateInText(text, dateType) {
    const pattern = new RegExp(OCR_DATE_PATTERN.source, "gi");
    let match;

    while ((match = pattern.exec(text)) !== null) {
        const date = parseDateCandidate(match[0], dateType);
        if (date) return date;
    }

    return null;
}

function findLabelledDate(lines, dateType) {
    const labelsPattern = new RegExp(DATE_LABEL_PATTERN.source, "i");

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
        const labels = [];
        const pattern = new RegExp(DATE_LABEL_PATTERN.source, "gi");
        let label;

        while ((label = pattern.exec(lines[lineIndex])) !== null) {
            labels.push(label);
        }

        for (let labelIndex = 0; labelIndex < labels.length; labelIndex++) {
            const currentLabel = labels[labelIndex];
            const isExpiryLabel = EXPIRY_LABEL_PATTERN.test(currentLabel[0]);
            if ((dateType === "expiry") !== isExpiryLabel) continue;

            const nextLabel = labels[labelIndex + 1];
            const valueStart = currentLabel.index + currentLabel[0].length;
            const valueEnd = nextLabel ? nextLabel.index : lines[lineIndex].length;
            const sameLineDate = findDateInText(
                lines[lineIndex].slice(valueStart, valueEnd),
                dateType
            );
            if (sameLineDate) return sameLineDate;

            const nextLine = lines[lineIndex + 1];
            if (nextLine && !labelsPattern.test(nextLine)) {
                const nextLineDate = findDateInText(nextLine, dateType);
                if (nextLineDate) return nextLineDate;
            }
        }
    }

    return null;
}

async function prepareImageForOcr(image, crop) {
    if (typeof createImageBitmap !== "function") {
        return image;
    }

    const bitmap = await createImageBitmap(image);
    const sourceX = crop ? Math.round(bitmap.width * crop.left) : 0;
    const sourceY = crop ? Math.round(bitmap.height * crop.top) : 0;
    const sourceWidth = crop
        ? Math.round(bitmap.width * crop.width)
        : bitmap.width;
    const sourceHeight = crop
        ? Math.round(bitmap.height * crop.height)
        : bitmap.height;
    const largestDimension = Math.max(sourceWidth, sourceHeight);
    const scale = Math.min(3, 2200 / largestDimension);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));

    try {
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) {
            throw new Error("Could not prepare the image for date recognition.");
        }

        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(
            bitmap,
            sourceX,
            sourceY,
            sourceWidth,
            sourceHeight,
            0,
            0,
            canvas.width,
            canvas.height
        );

        const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
        const grayscale = new Uint8Array(canvas.width * canvas.height);
        const histogram = crop ? new Uint32Array(256) : null;
        for (let index = 0; index < imageData.data.length; index += 4) {
            const gray = Math.round(imageData.data[index] * 0.299 +
                imageData.data[index + 1] * 0.587 +
                imageData.data[index + 2] * 0.114);
            const pixelIndex = index / 4;
            grayscale[pixelIndex] = gray;
            if (histogram) histogram[gray]++;
        }

        let equalizedValues = null;
        if (histogram) {
            let highestValueCount = 0;
            for (let gray = histogram.length - 1; gray >= 0; gray--) {
                if (histogram[gray]) {
                    highestValueCount = histogram[gray];
                    break;
                }
            }
            const step = Math.floor((grayscale.length - highestValueCount) / 255);
            equalizedValues = new Uint8Array(256);
            if (step) {
                let cumulative = Math.floor(step / 2);
                for (let gray = 0; gray < equalizedValues.length; gray++) {
                    equalizedValues[gray] = Math.floor(cumulative / step);
                    cumulative += histogram[gray];
                }
            } else {
                for (let gray = 0; gray < equalizedValues.length; gray++) {
                    equalizedValues[gray] = gray;
                }
            }
        }

        for (let pixelIndex = 0; pixelIndex < grayscale.length; pixelIndex++) {
            const index = pixelIndex * 4;
            const gray = grayscale[pixelIndex];
            const value = equalizedValues
                ? equalizedValues[gray]
                : Math.max(0, Math.min(255, (gray - 128) * 1.5 + 128));
            imageData.data[index] = value;
            imageData.data[index + 1] = value;
            imageData.data[index + 2] = value;
        }
        context.putImageData(imageData, 0, 0);
    } finally {
        bitmap.close();
    }

    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (blob) {
                resolve(blob);
            } else {
                reject(new Error("Could not prepare the image for date recognition."));
            }
        }, "image/png");
    });
}

function loadTesseract() {
    if (window.Tesseract) {
        return Promise.resolve(window.Tesseract);
    }

    if (!tesseractLoadPromise) {
        tesseractLoadPromise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
            script.async = true;
            script.onload = () => {
                if (window.Tesseract) {
                    resolve(window.Tesseract);
                    return;
                }

                tesseractLoadPromise = null;
                script.remove();
                reject(new Error(
                    "The text recognition service did not load. Check your internet connection and try again."
                ));
            };
            script.onerror = () => {
                tesseractLoadPromise = null;
                script.remove();
                reject(new Error(
                    "The text recognition service did not load. Check your internet connection and try again."
                ));
            };
            document.head.appendChild(script);
        });
    }

    return tesseractLoadPromise;
}

async function scanProductDates(image) {
    showScanMessage("Reading product dates... Please wait.", "progress");

    try {
        const tesseract = await loadTesseract();

        const recognizeOptions = {
            logger: (progress) => {
                if (progress.status === "recognizing text" && progress.progress) {
                    showScanMessage(
                        "Reading product dates... " + Math.round(progress.progress * 100) + "%",
                        "progress"
                    );
                }
            }
        };
        const preparedImage = await prepareImageForOcr(image);
        const result = await tesseract.recognize(preparedImage, "eng", recognizeOptions);

        const lines = result.data.text.split(/\r?\n/);
        let manufacturingDateValue = findLabelledDate(lines, "manufacturing");
        let expiryDateValue = findLabelledDate(lines, "expiry");

        if (!manufacturingDateValue || !expiryDateValue) {
            const stampImage = await prepareImageForOcr(image, {
                left: 0.09,
                top: 0.61,
                width: 0.67,
                height: 0.35
            });
            const stampResult = await tesseract.recognize(stampImage, "eng", recognizeOptions);
            const stampLines = stampResult.data.text.split(/\r?\n/);
            manufacturingDateValue = manufacturingDateValue ||
                findLabelledDate(stampLines, "manufacturing");
            expiryDateValue = expiryDateValue || findLabelledDate(stampLines, "expiry");

            const candidates = DateScannerUtils.extractMonthYearCandidates(stampResult.data.text);
            if (candidates.length >= 2) {
                manufacturingDateValue = manufacturingDateValue || candidates[0].manufacturingDate;
                expiryDateValue = expiryDateValue || candidates[candidates.length - 1].expiryDate;
            }
        }

        if (manufacturingDateValue) {
            mfgDate.value = manufacturingDateValue;
        }

        if (expiryDateValue) {
            expiryDate.value = expiryDateValue;
        }

        if (manufacturingDateValue && expiryDateValue) {
            showScanMessage(
                "Detected manufacturing date " + manufacturingDateValue +
                " and expiry date " + expiryDateValue + ". Please verify them.",
                "success"
            );
        } else if (manufacturingDateValue || expiryDateValue) {
            const foundDate = manufacturingDateValue
                ? "Manufacturing date " + manufacturingDateValue
                : "Expiry date " + expiryDateValue;
            const missingDate = manufacturingDateValue ? "expiry" : "manufacturing";
            showScanMessage(
                "Detected " + foundDate + ". Could not find the " + missingDate +
                " date; please enter it manually.",
                "warning"
            );
        } else {
            showScanMessage(
                "Could not identify labeled manufacturing and expiry dates. Try a clearer image or enter them manually.",
                "error"
            );
        }
    } catch (error) {
        console.error("Camera OCR Error:", error);
        showScanMessage(error.message || "Unable to read the image. Please try again.", "error");
    }
}

scanDateBtn.addEventListener("click", openDateScanner);

closeDateScannerBtn.addEventListener("click", () => {
    dateScannerDialog.close();
});

dateScannerDialog.addEventListener("close", stopCameraStream);

uploadDateImageBtn.addEventListener("click", () => {
    dateImageInput.click();
});

dateImageInput.addEventListener("change", async () => {
    const image = dateImageInput.files && dateImageInput.files[0];
    dateImageInput.value = "";

    if (!image) return;

    if (dateScannerDialog.open) {
        dateScannerDialog.close();
    } else {
        stopCameraStream();
    }

    await scanProductDates(image);
});

captureDateBtn.addEventListener("click", async () => {
    if (!cameraPreview.videoWidth || !cameraPreview.videoHeight) {
        cameraStatus.textContent = "The camera is not ready yet. Please wait and try again.";
        return;
    }

    captureDateBtn.disabled = true;

    try {
        const canvas = document.createElement("canvas");
        canvas.width = cameraPreview.videoWidth;
        canvas.height = cameraPreview.videoHeight;
        const context = canvas.getContext("2d");

        if (!context) {
            throw new Error("Could not capture an image from the camera.");
        }

        context.drawImage(cameraPreview, 0, 0, canvas.width, canvas.height);
        const image = await new Promise((resolve) => {
            canvas.toBlob(resolve, "image/jpeg", 0.95);
        });

        if (!image) {
            throw new Error("Could not capture an image from the camera.");
        }

        dateScannerDialog.close();
        await scanProductDates(image);
    } catch (error) {
        cameraStatus.textContent = error.message || "Could not capture an image. Please try again.";
        captureDateBtn.disabled = false;
    }
});