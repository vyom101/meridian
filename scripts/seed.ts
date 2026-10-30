import nextEnv from "@next/env";
import { openDatabase } from "../src/db/connection";
import { seedDatabase } from "../src/db/seed";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  const { db, pool } = openDatabase(process.env.DATABASE_URL ?? "");
  try {
    const summary = await seedDatabase(db);
    console.log("Fictional demo seed ready (existing records preserved):", summary);
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error("Seed failed; its transaction was rolled back. Set DATABASE_URL in .env.local and run npm run db:migrate first. Connection details are omitted to protect credentials.");
  process.exitCode = 1;
});
