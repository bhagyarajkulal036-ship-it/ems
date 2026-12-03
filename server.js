require("dotenv").config();
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const path = require("path");
const db = require("./db");
const webpush = require("web-push");

const app = express();
const PORT = 3000;
webpush.setVapidDetails(
    "mailto:expirymanagement@gmail.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
    session({
        secret: "my-multi-user-secret-change-this",
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            maxAge: 24 * 60 * 60 * 1000
        }
    })
);

// Serve frontend files
app.use(express.static(path.join(__dirname, "public")));

// Home page
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "login.html"));
});

// Registration
app.post("/register", async (req, res) => {
    try {
        const { username, password, confirmPassword } = req.body;

        if (!username || !password || !confirmPassword) {
            return res.status(400).json({
                message: "Please fill all fields"
            });
        }

        const cleanUsername = username.trim().toLowerCase();

        if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername)) {
            return res.status(400).json({
                message: "Username must be 3-20 characters and use only letters, numbers, and underscores"
            });
        }

        if (password.length < 8 || password.length > 72) {
            return res.status(400).json({
                message: "Password must be between 8 and 72 characters"
            });
        }

        if (password !== confirmPassword) {
            return res.status(400).json({
                message: "Passwords do not match"
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        db.prepare(`
            INSERT INTO users (username, password)
            VALUES (?, ?)
        `).run(cleanUsername, hashedPassword);

        res.status(201).json({
            message: "Registration successful! Please login."
        });

    } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            return res.status(409).json({
                message: "Username already exists"
            });
        }

        console.error(error);

        res.status(500).json({
            message: "Registration failed"
        });
    }
});

// Login
app.post("/login", async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({
                message: "Please enter username and password"
            });
        }

        const cleanUsername = username.trim().toLowerCase();

        const user = db.prepare(`
            SELECT * FROM users
            WHERE username = ?
        `).get(cleanUsername);

        if (!user) {
            return res.status(401).json({
                message: "Invalid username or password"
            });
        }

        const passwordMatch = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordMatch) {
            return res.status(401).json({
                message: "Invalid username or password"
            });
        }

        // Create a new session after successful login
        req.session.regenerate((err) => {
            if (err) {
                console.error(err);
                return res.status(500).json({
                    message: "Could not create login session"
                });
            }

            req.session.userId = user.id;
            req.session.username = user.username;

            req.session.save((saveError) => {
                if (saveError) {
                    console.error(saveError);
                    return res.status(500).json({
                        message: "Could not save login session"
                    });
                }

                res.json({
                    message: "Login successful!",
                    username: user.username,
                    redirect: "/dashboard.html"
                });
            });
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Login failed"
        });
    }
});

// Check whether user is logged in
function requireLogin(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({
            message: "Please login first"
        });
    }

    next();
}
// Save notification subscription
app.post("/api/notifications/subscribe", requireLogin, (req, res) => {
    try {
        const subscription = req.body.subscription;

        if (
            !subscription ||
            !subscription.endpoint ||
            !subscription.keys ||
            !subscription.keys.p256dh ||
            !subscription.keys.auth
        ) {
            return res.status(400).json({
                message: "Invalid notification subscription"
            });
        }

        db.prepare(`
            INSERT OR IGNORE INTO push_subscriptions
            (user_id, subscription)
            VALUES (?, ?)
        `).run(
            req.session.userId,
            JSON.stringify(subscription)
        );

        res.json({
            message: "Notifications enabled successfully"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Could not save notification subscription"
        });
    }
});

// Get logged-in user's details
app.get("/api/me", requireLogin, (req, res) => {
    res.json({
        username: req.session.username
    });
});

// Get products belonging to the logged-in user
app.get("/api/inventory", requireLogin, (req, res) => {
    try {
        const products = db.prepare(`
            SELECT id, product_name, quantity, mfg_date, expiry_date
            FROM inventory
            WHERE user_id = ?
            ORDER BY id DESC
        `).all(req.session.userId);
        const dashboardProducts = db.prepare(`
            SELECT id, product_name, quantity, mfg_date, expiry_date
            FROM inventory
            WHERE user_id = ? AND dashboard_visible = 1
            ORDER BY id DESC
        `).all(req.session.userId);

        res.json({ products, dashboardProducts });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Could not load inventory"
        });
    }
});

// Hide the logged-in user's products from the dashboard without deleting inventory
app.delete("/api/dashboard-products", requireLogin, (req, res) => {
    try {
        db.prepare(`
            UPDATE inventory
            SET dashboard_visible = 0
            WHERE user_id = ?
        `).run(req.session.userId);

        res.status(204).end();
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Could not clear the dashboard product list"
        });
    }
});

// Add a product to the logged-in user's inventory
app.post("/api/inventory", requireLogin, (req, res) => {
    try {
        const { productName, quantity, mfgDate, expiryDate } = req.body;

        if (
            typeof productName !== "string" ||
            !productName.trim() ||
            !Number.isSafeInteger(quantity) ||
            quantity < 1 ||
            typeof mfgDate !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(mfgDate) ||
            typeof expiryDate !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)
        ) {
            return res.status(400).json({
                message: "Please enter valid product details"
            });
        }

        db.prepare(`
            INSERT INTO inventory
            (user_id, product_name, quantity, mfg_date, expiry_date)
            VALUES (?, ?, ?, ?, ?)
        `).run(
            req.session.userId,
            productName.trim(),
            quantity,
            mfgDate,
            expiryDate
        );

        res.status(201).json({
            message: "Product added successfully"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Could not add product"
        });
    }
});

// Logout
app.post("/logout", (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error(err);

            return res.status(500).json({
                message: "Logout failed"
            });
        }

        res.clearCookie("connect.sid");

        res.json({
            message: "Logout successful"
        });
    });
});

// Start server
app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});