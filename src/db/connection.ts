import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export function openDatabase(connectionString: string) {
  if (!connectionString.trim()) {
    throw new Error("DATABASE_URL is missing. Copy .env.example to .env.local and set your PostgreSQL connection URL.");
  }
  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
  });
  return { db: drizzle(pool, { schema }), pool };
}

export type DatabaseConnection = ReturnType<typeof openDatabase>;
