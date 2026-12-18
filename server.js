require("dotenv").config();
const express = require("express");
const session = require("express-session");
const PgSessionStore = require("connect-pg-simple")(session);
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const db = require("./db");
const {
    startDailyMaintenanceSchedule,
    startScheduledPushNotificationSchedule
} = require("./notifications");
const webpush = require("web-push");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production" ||
    Boolean(process.env.VERCEL || process.env.RAILWAY_ENVIRONMENT_NAME);
const sessionSecret = process.env.SESSION_SECRET ||
    (isProduction ? null : crypto.randomBytes(48).toString("base64"));

if (!sessionSecret) {
    throw new Error("SESSION_SECRET must be configured for production.");
}

if (isProduction) {
    app.set("trust proxy", 1);
}

if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    throw new Error("VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be configured.");
}

webpush.setVapidDetails(
    "mailto:expirymanagement@gmail.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/health", async (req, res) => {
    try {
        await db.query("SELECT 1");
        res.json({ status: "ok" });
    } catch (error) {
        console.error("Health check failed:", error.message);
        res.status(503).json({ status: "unavailable" });
    }
});

app.use(
    session({
        store: new PgSessionStore({
            pool: db,
            tableName: "user_sessions"
        }),
        secret: sessionSecret,
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            maxAge: 24 * 60 * 60 * 1000,
            sameSite: "lax",
            secure: isProduction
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
app.post("/api/register", async (req, res) => {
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

        await db.query(`
            INSERT INTO users (username, password)
            VALUES ($1, $2)
        `, [cleanUsername, hashedPassword]);

        res.status(201).json({
            message: "Registration successful! Please login."
        });

    } catch (error) {
        if (error.code === "23505") {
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
app.post("/api/login", async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({
                message: "Please enter username and password"
            });
        }

        const cleanUsername = username.trim().toLowerCase();

        const result = await db.query(`
            SELECT * FROM users
            WHERE username = $1
        `, [cleanUsername]);
        const user = result.rows[0];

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
app.post("/api/notifications/subscribe", requireLogin, async (req, res) => {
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

        await db.query(`
            INSERT INTO push_subscriptions
            (user_id, subscription)
            VALUES ($1, $2)
            ON CONFLICT (user_id, subscription) DO NOTHING
        `, [req.session.userId, JSON.stringify(subscription)]);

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

app.post("/api/notifications/unsubscribe", requireLogin, async (req, res) => {
    try {
        const endpoint = req.body.endpoint;

        if (typeof endpoint !== "string" || !endpoint) {
            return res.status(400).json({
                message: "Invalid notification endpoint"
            });
        }

        await db.query(`
            DELETE FROM push_subscriptions
            WHERE user_id = $1 AND subscription::jsonb ->> 'endpoint' = $2
        `, [req.session.userId, endpoint]);

        res.json({
            message: "Notifications disabled successfully"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Could not remove notification subscription"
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
app.get("/api/inventory", requireLogin, async (req, res) => {
    try {
        const [productsResult, dashboardProductsResult] = await Promise.all([
            db.query(`
            SELECT id, product_name, quantity, mfg_date, expiry_date
                FROM inventory
                WHERE user_id = $1
                ORDER BY id DESC
            `, [req.session.userId]),
            db.query(`
            SELECT id, product_name, quantity, mfg_date, expiry_date
                FROM inventory
                WHERE user_id = $1 AND dashboard_visible = 1
                ORDER BY id DESC
            `, [req.session.userId])
        ]);

        res.json({
            products: productsResult.rows,
            dashboardProducts: dashboardProductsResult.rows
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Could not load inventory"
        });
    }
});

// Hide the logged-in user's products from the dashboard without deleting inventory
app.delete("/api/dashboard-products", requireLogin, async (req, res) => {
    try {
        await db.query(`
            UPDATE inventory
            SET dashboard_visible = 0
            WHERE user_id = $1
        `, [req.session.userId]);

        res.status(204).end();
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Could not clear the dashboard product list"
        });
    }
});

app.delete("/api/dashboard-products/:id", requireLogin, async (req, res) => {
    try {
        const productId = req.params.id;
        if (!/^[1-9]\d{0,18}$/.test(productId) ||
            (productId.length === 19 && BigInt(productId) > 9223372036854775807n)) {
            return res.status(400).json({
                message: "Invalid product ID"
            });
        }

        const result = await db.query(`
            UPDATE inventory
            SET dashboard_visible = 0
            WHERE user_id = $1 AND id = $2 AND dashboard_visible = 1
        `, [req.session.userId, productId]);

        if (result.rowCount === 0) {
            return res.status(404).json({
                message: "Product not found in the dashboard list"
            });
        }

        res.status(204).end();
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Could not remove the product from the dashboard list"
        });
    }
});

// Add a product to the logged-in user's inventory
app.post("/api/inventory", requireLogin, async (req, res) => {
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

        await db.query(`
            INSERT INTO inventory
            (user_id, product_name, quantity, mfg_date, expiry_date)
            VALUES ($1, $2, $3, $4, $5)
        `, [
            req.session.userId,
            productName.trim(),
            quantity,
            mfgDate,
            expiryDate
        ]);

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
app.post("/api/logout", (req, res) => {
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

app.use("/api", (req, res) => {
    res.status(404).json({
        message: "API endpoint not found"
    });
});

if (require.main === module) {
    const schemaPath = path.join(__dirname, "migrations", "001_postgresql_schema.sql");
    const schema = fs.readFileSync(schemaPath, "utf8");

    db.query(schema)
        .then(() => {
            app.listen(PORT, () => {
                startDailyMaintenanceSchedule();
                startScheduledPushNotificationSchedule();
                console.log(`Server running on port ${PORT}`);
            });
        })
        .catch((error) => {
            console.error("Could not initialize PostgreSQL schema:", error.message);
            process.exitCode = 1;
        });
}

module.exports = app;