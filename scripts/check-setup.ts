import nextEnv from "@next/env";
import { authConfiguration } from "../src/lib/auth/config";
import { openDatabase } from "../src/db/connection";
import { readAgentModelConfig } from "../src/lib/ai/runtime";
import { joobleMarkets, readJoobleCountry } from "../src/lib/jobs/config";
import { readScoutSearchConfig } from "../src/lib/agents/scout/search";
import { assessGmailReadiness } from "../src/lib/gmail/readiness";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  const configuration = authConfiguration();
  console.log(configuration.ready ? "Required account settings: configured." : "Required account settings missing or invalid: " + configuration.missing.join(", "));
  console.log("Job discovery: " + (process.env.JOOBLE_API_KEY ? `Jooble ${joobleMarkets[readJoobleCountry()].location} key configured; live access requires a successful search` : process.env.SERPAPI_API_KEY ? "SerpApi configured" : "public employer feeds; aggregator keys not configured"));
  for (const purpose of ["cv", "scout", "dashboard", "tracker", "import"] as const) {
    const agent = readAgentModelConfig(purpose);
    console.log(`Agent AI (${purpose}): ${agent.provider}, ${agent.model}; ` + (agent.apiKey ? "configured" : `${agent.keyName} not configured`));
  }
  const scout = readScoutSearchConfig();
  console.log(`Public company/contact discovery: ${scout.provider}; ` + (scout.apiKey ? "key configured; live access requires a successful search" : `${scout.keyName} not configured`));
  const gmail = assessGmailReadiness(process.env);
  console.log("Gmail polling configuration: " + (gmail.polling.configured ? "configured; consent and a live check are still required" : `missing/invalid: ${[...gmail.polling.missing, ...gmail.polling.invalid].join(", ")}`));
  console.log("Gmail push configuration: " + (gmail.push.configured ? "configured; delivery has not been verified by this check" : gmail.push.requested ? `incomplete; missing/invalid: ${[...gmail.push.missing, ...gmail.push.invalid].join(", ")}` : "not configured; dashboard polling remains available when connected"));
  console.log("Gmail scheduler: " + (gmail.scheduler.credentialConfigured ? "credential configured; a recurring schedule is not verified" : "credential missing or too short; no recurring schedule is verified"));
  console.log("Fictional preview: " + (process.env.NODE_ENV !== "production" && process.env.DASHBOARD_DEMO_ENABLED === "true" ? "explicitly enabled for development" : "disabled"));
  if (!configuration.ready) process.exitCode = 1;
  if (!process.argv.includes("--database")) return;
  if (!process.env.DATABASE_URL) { console.log("Database check skipped: DATABASE_URL is missing."); process.exitCode = 1; return; }
  const { pool } = openDatabase(process.env.DATABASE_URL);
  try {
    const result = await pool.query<Record<string, string | null>>("SELECT to_regclass('public.users')::text AS accounts, to_regclass('app_runtime.account_access')::text AS access, to_regclass('app_runtime.job_sources')::text AS sources, to_regclass('app_runtime.application_workspaces')::text AS workspaces, to_regclass('app_runtime.application_stage_events')::text AS history, to_regclass('app_runtime.application_resume_versions')::text AS versions, to_regclass('agent_runtime.gmail_mailboxes')::text AS gmail, to_regclass('agent_runtime.gmail_connection_guards')::text AS gmail_consent, to_regclass('app_runtime.browser_capture_devices')::text AS browsers, to_regclass('app_runtime.browser_capture_events')::text AS captures, to_regclass('app_runtime.campus_drives')::text AS campus, to_regclass('app_runtime.scout_evidence')::text AS evidence");
    const ready = result.rows[0] && Object.values(result.rows[0]).every(Boolean);
    console.log(ready ? "Database connection and account, workspace, Gmail, capture, campus and evidence migrations: verified." : "Database connected, but migrations are missing. Run npm run db:migrate.");
    if (!ready) process.exitCode = 1;
  } catch { console.log("Database check failed. Verify the connection URL, database availability and TLS settings. Connection details are not printed."); process.exitCode = 1; }
  finally { await pool.end(); }
}

main().catch(() => { console.error("Setup check failed. Review server settings; secret values are not printed."); process.exitCode = 1; });
