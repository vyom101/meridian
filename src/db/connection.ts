import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * pg currently treats sslmode=prefer|require|verify-ca as verify-full and warns on
 * every cold start that this will weaken in pg v9. Pin today's (strict) behaviour
 * explicitly so the warning stops and a future upgrade cannot silently relax it.
 */
export function pinStrictSslMode(connectionString: string) {
  try {
    const url = new URL(connectionString);
    const mode = url.searchParams.get("sslmode");
    if (mode && ["prefer", "require", "verify-ca"].includes(mode) && !url.searchParams.has("uselibpqcompat")) url.searchParams.set("sslmode", "verify-full");
    return url.toString();
  } catch { return connectionString; }
}

export function openDatabase(connectionString: string) {
  if (!connectionString.trim()) {
    throw new Error("DATABASE_URL is missing. Copy .env.example to .env.local and set your PostgreSQL connection URL.");
  }
  const pool = new Pool({
    connectionString: pinStrictSslMode(connectionString),
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
  });
  return { db: drizzle(pool, { schema }), pool };
}

export type DatabaseConnection = ReturnType<typeof openDatabase>;
