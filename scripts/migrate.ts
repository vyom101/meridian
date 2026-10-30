import nextEnv from "@next/env";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { openDatabase } from "../src/db/connection";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  const { db, pool } = openDatabase(process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL || "");
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
    console.log("Database migrations applied.");
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error("Migration failed. Check DATABASE_URL (or MIGRATION_DATABASE_URL), connectivity, and permission to create the vector extension. Connection details are omitted to protect credentials.");
  process.exitCode = 1;
});
