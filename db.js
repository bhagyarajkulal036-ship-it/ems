const Database = require("better-sqlite3");
const path = require("path");

const dbPath = process.env.VERCEL
    ? path.join("/tmp", "users.db")
    : path.join(__dirname, "users.db");

const db = new Database(dbPath);
;

db.prepare(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
`).run();
db.prepare(`
    CREATE TABLE IF NOT EXISTS inventory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        product_name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        expiry_date TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )
`).run();

const inventoryColumns = db.prepare("PRAGMA table_info(inventory)").all();
if (!inventoryColumns.some(column => column.name === "mfg_date")) {
    db.prepare(`
        ALTER TABLE inventory
        ADD COLUMN mfg_date TEXT NOT NULL DEFAULT ''
    `).run();
}
if (!inventoryColumns.some(column => column.name === "dashboard_visible")) {
    db.prepare(`
        ALTER TABLE inventory
        ADD COLUMN dashboard_visible INTEGER NOT NULL DEFAULT 1
    `).run();
}
// Create push subscriptions table
db.prepare(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        subscription TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id),
        UNIQUE(user_id, subscription)
    )
`).run();

console.log("SQLite database connected successfully!");

module.exports = db;
