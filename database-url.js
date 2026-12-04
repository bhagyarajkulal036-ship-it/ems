function getDatabaseUrl() {
    const connectionString = process.env.DATABASE_URL;
    

    if (!connectionString) {
        throw new Error("DATABASE_URL must be set before connecting to PostgreSQL.");
    }

    let url;
    try {
        url = new URL(connectionString);
    } catch (_) {
        throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL.");
    }

    if (!["postgres:", "postgresql:"].includes(url.protocol)) {
        throw new Error("DATABASE_URL must use the PostgreSQL protocol.");
    }

    const sslMode = url.searchParams.get("sslmode");
    if (["prefer", "require", "verify-ca"].includes(sslMode)) {
        url.searchParams.set("sslmode", "verify-full");
    }

    return url.toString();
}

module.exports = getDatabaseUrl;
