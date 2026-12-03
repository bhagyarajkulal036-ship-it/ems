const enableNotificationsBtn = document.getElementById("enableNotificationsBtn");

// Replace this with your actual VAPID PUBLIC KEY
const VAPID_PUBLIC_KEY = "BEl_xDVfZ48yOjFBGNMGRT0rVkPh9vW8ZON93PbDo_Sb3Siiy-4wJImTm__bOTdLWPUJPqgu944kzQVeZ0rLrlg";
const menuBtn = document.getElementById("menuBtn");
const sidebar = document.getElementById("sidebar");

const dashboardBtn = document.getElementById("dashboardBtn");
const inventoryBtn = document.getElementById("inventoryBtn");
const settingsBtn = document.getElementById("settingsBtn");

const dashboardSection = document.getElementById("dashboardSection");
const inventorySection = document.getElementById("inventorySection");
const settingsSection = document.getElementById("settingsSection");

const productForm = document.getElementById("productForm");

const productName = document.getElementById("productName");
const quantity = document.getElementById("quantity");
const mfgDate = document.getElementById("mfgDate");
const expiryDate = document.getElementById("expiryDate");

const dashboardTable = document.getElementById("dashboardTable");
const inventoryTable = document.getElementById("inventoryTable");

const message = document.getElementById("message");
const logoutBtn = document.getElementById("logoutBtn");


// Check whether user is logged in
async function checkLogin() {
    try {
        const response = await fetch("/api/me");

        if (!response.ok) {
            window.location.href = "/";
            return false;
        }

        return true;

    } catch (error) {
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
    settingsSection.hidden = true;

    dashboardBtn.classList.add("active");
    inventoryBtn.classList.remove("active");
    settingsBtn.classList.remove("active");

    sidebar.classList.remove("show");

    loadProducts();
});


// Inventory button
inventoryBtn.addEventListener("click", () => {

    dashboardSection.hidden = true;
    inventorySection.hidden = false;
    settingsSection.hidden = true;

    inventoryBtn.classList.add("active");
    dashboardBtn.classList.remove("active");
    settingsBtn.classList.remove("active");

    sidebar.classList.remove("show");

    loadProducts();
});

// Settings button
settingsBtn.addEventListener("click", () => {

    dashboardSection.hidden = true;
    inventorySection.hidden = true;
    settingsSection.hidden = false;

    settingsBtn.classList.add("active");
    dashboardBtn.classList.remove("active");
    inventoryBtn.classList.remove("active");

    sidebar.classList.remove("show");
});


// Display products in a table
function displayProducts(products, table) {

    table.innerHTML = "";

    if (products.length === 0) {
        table.innerHTML = `
            <tr>
                <td colspan="5">No products added yet.</td>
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
            product.mfg_date,
            product.expiry_date
        ];

        values.forEach(value => {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.appendChild(cell);
        });

        table.appendChild(row);
    });
}


// Load products from database
async function loadProducts() {

    try {
        const response = await fetch("/api/inventory");

        if (response.status === 401) {
            window.location.href = "/";
            return;
        }

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || "Could not load inventory");
        }

        displayProducts(data.dashboardProducts, dashboardTable);
        displayProducts(data.products, inventoryTable);

    } catch (error) {
        message.textContent = error.message;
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
        await fetch("/logout", {
            method: "POST"
        });

        window.location.href = "/";

    } catch (error) {
        message.textContent = "Logout failed. Please try again.";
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
            const data = await response.json();
            throw new Error(data.message || "Could not clear the dashboard product list");
        }

        dashboardTable.innerHTML = "";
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
if (enableNotificationsBtn) {

    enableNotificationsBtn.addEventListener("click", async () => {
    console.log("Enable Notifications button clicked");

        try {
            if (!("serviceWorker" in navigator) ||
                !("PushManager" in window)) {
                alert("Notifications are not supported in this browser.");
                return;
            }

            const permission = await Notification.requestPermission();

            if (permission !== "granted") {
                alert("Please allow notifications.");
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

            const response = await fetch("/api/notifications/subscribe", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ subscription })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.message || "Subscription failed");
            }

            alert("Notifications enabled successfully!");

            enableNotificationsBtn.innerHTML = "✓ Notifications Enabled";

        } catch (error) {
            console.error("Notification Error:", error);
            alert("Notification error: " + error.message);
        }
    });
}


// Start dashboard

// Start dashboard
(async function startDashboard() {

    const loggedIn = await checkLogin();

    if (loggedIn) {
        loadProducts();
    }

})();