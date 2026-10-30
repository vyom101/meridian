import nextEnv from "@next/env";
import { openDatabase } from "../src/db/connection";
import { assessGmailReadiness } from "../src/lib/gmail/readiness";
import { readDemoEvidence } from "../src/lib/demo/readiness";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  const databaseRequested = process.argv.includes("--database");
  console.log("Demo diagnostics: configuration and aggregate signals; genuine-use proof is not certified.");
  console.log(JSON.stringify({ gmailConfiguration: assessGmailReadiness(process.env), databaseConfigured: !!process.env.DATABASE_URL?.trim() }, null, 2));
  if (!databaseRequested) {
    console.log("No network requests made. Use --database to opt into aggregate-only database checks.");
    return;
  }
  if (!process.env.DATABASE_URL?.trim()) { console.error("Database check skipped: DATABASE_URL is missing."); process.exitCode = 1; return; }
  const { pool } = openDatabase(process.env.DATABASE_URL);
  try {
    const client = await pool.connect();
    try {
      const report = await readDemoEvidence(client);
      console.log(JSON.stringify(report, null, 2));
      console.log("Counts indicate stored evidence only. They do not establish genuine email delivery, application submission, hiring partnerships or student feedback. See docs/demo-readiness.md.");
      if (!report.schemaReady) process.exitCode = 1;
    } finally { client.release(); }
  } finally { await pool.end(); }
}

main().catch(() => { console.error("Demo evidence check failed. Verify the database connection, permissions and migrations; connection details are not printed."); process.exitCode = 1; });
