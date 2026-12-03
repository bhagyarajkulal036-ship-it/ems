const { Pool } = require("pg");
const getDatabaseUrl = require("./database-url");

const pool = new Pool({
    connectionString: getDatabaseUrl(),
    max: process.env.VERCEL ? 1 : 10,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000
});

pool.on("error", (error) => {
    console.error("Unexpected PostgreSQL pool error:", error.message);
});

module.exports = pool;
