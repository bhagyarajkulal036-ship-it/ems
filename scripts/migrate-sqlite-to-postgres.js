require("dotenv").config();

const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { Pool } = require("pg");

const projectRoot = path.resolve(__dirname, "..");
const sqlitePath = path.join(projectRoot, "users.db");
const schemaPath = path.join(projectRoot, "migrations", "001_postgresql_schema.sql");
const dryRun = process.argv.includes("--dry-run");
const tableNames = ["users", "inventory", "push_subscriptions"];

const sourceQueries = {
    users: `
        SELECT id, username, password, created_at
        FROM users
        ORDER BY id
    `,
    inventory: `
        SELECT id, user_id, product_name, quantity, expiry_date,
               created_at, mfg_date, dashboard_visible
        FROM inventory
        ORDER BY id
    `,
    push_subscriptions: `
        SELECT id, user_id, subscription, created_at
        FROM push_subscriptions
        ORDER BY id
    `
};

async function migrate() {
    if (!fs.existsSync(sqlitePath)) {
        throw new Error("The SQLite source database users.db was not found.");
    }

    const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });
    let pool;
    let client;

    try {
        const foreignKeyIssues = sqlite.pragma("foreign_key_check");
        if (foreignKeyIssues.length > 0) {
            throw new Error("The SQLite database has broken foreign-key relationships; migration stopped.");
        }

        const sourceCounts = {};
        for (const tableName of tableNames) {
            sourceCounts[tableName] = sqlite
                .prepare(`SELECT COUNT(*) AS count FROM ${tableName}`)
                .get().count;
        }

        if (dryRun) {
            console.log("SQLite read-only dry run passed.");
            console.log(JSON.stringify({ sourceCounts, foreignKeyIssues: 0 }, null, 2));
            return;
        }

        if (!process.env.DATABASE_URL) {
            throw new Error("DATABASE_URL must be set before migrating data to PostgreSQL.");
        }

        pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            max: 1,
            connectionTimeoutMillis: 10000
        });
        client = await pool.connect();
        await client.query("BEGIN");

        const schema = fs.readFileSync(schemaPath, "utf8");
        await client.query(schema);

        const targetCounts = {};
        for (const tableName of tableNames) {
            const result = await client.query(`SELECT COUNT(*)::bigint AS count FROM ${tableName}`);
            targetCounts[tableName] = Number(result.rows[0].count);
        }

        if (Object.values(targetCounts).some((count) => count > 0)) {
            throw new Error(
                "The PostgreSQL target already contains user, inventory, or subscription rows; " +
                "migration stopped to avoid overwriting data."
            );
        }

        for (const row of sqlite.prepare(sourceQueries.users).iterate()) {
            await client.query(
                `INSERT INTO users (id, username, password, created_at)
                 VALUES ($1, $2, $3, $4)`,
                [row.id, row.username, row.password, row.created_at]
            );
        }

        for (const row of sqlite.prepare(sourceQueries.inventory).iterate()) {
            await client.query(
                `INSERT INTO inventory
                    (id, user_id, product_name, quantity, expiry_date, created_at, mfg_date, dashboard_visible)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [
                    row.id,
                    row.user_id,
                    row.product_name,
                    row.quantity,
                    row.expiry_date,
                    row.created_at,
                    row.mfg_date,
                    row.dashboard_visible
                ]
            );
        }

        for (const row of sqlite.prepare(sourceQueries.push_subscriptions).iterate()) {
            await client.query(
                `INSERT INTO push_subscriptions (id, user_id, subscription, created_at)
                 VALUES ($1, $2, $3, $4)`,
                [row.id, row.user_id, row.subscription, row.created_at]
            );
        }

        for (const tableName of tableNames) {
            await client.query(
                `SELECT setval(
                    pg_get_serial_sequence('${tableName}', 'id'),
                    COALESCE(MAX(id), 1),
                    COUNT(*) > 0
                )
                FROM ${tableName}`
            );
        }

        const migratedCounts = {};
        for (const tableName of tableNames) {
            const result = await client.query(`SELECT COUNT(*)::bigint AS count FROM ${tableName}`);
            migratedCounts[tableName] = Number(result.rows[0].count);
        }

        for (const tableName of tableNames) {
            if (migratedCounts[tableName] !== sourceCounts[tableName]) {
                throw new Error(`Record-count verification failed for ${tableName}.`);
            }
        }

        await client.query("COMMIT");
        console.log("SQLite data migration committed and record counts verified.");
        console.log(JSON.stringify({ migratedCounts }, null, 2));
    } catch (error) {
        if (client) {
            try {
                await client.query("ROLLBACK");
            } catch (rollbackError) {
                console.error("PostgreSQL rollback failed:", rollbackError.message);
            }
        }
        throw error;
    } finally {
        if (client) client.release();
        if (pool) await pool.end();
        sqlite.close();
    }
}

migrate().catch((error) => {
    console.error("SQLite-to-PostgreSQL migration failed:", error.message);
    process.exitCode = 1;
});
