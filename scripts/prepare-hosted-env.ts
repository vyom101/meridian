import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { z } from "zod";
import { configuredOrigin } from "../src/lib/http/origin";

// Provider credentials arrive on stdin; neither the command nor stdout contains
// them. This file is ignored by Git and excluded from deployment source upload.
async function main() {
  let input = "";
  for await (const chunk of process.stdin) { input += chunk.toString(); if (input.length > 32_000) throw new Error("Invalid hosted configuration input."); }
  const configuration = z.strictObject({ DATABASE_URL: z.string().min(1).max(8000), MIGRATION_DATABASE_URL: z.string().min(1).max(8000), APP_URL: z.string().optional() }).parse(JSON.parse(input));
  for (const name of ["DATABASE_URL", "MIGRATION_DATABASE_URL"] as const) {
    const url = new URL(configuration[name]);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname.endsWith(".neon.tech")) throw new Error("Hosted URLs must reference the selected Neon project.");
  }
  if (configuration.APP_URL && !configuredOrigin(configuration.APP_URL)?.startsWith("https:")) throw new Error("Use the exact HTTPS deployment origin.");
  const local = parseEnv(readFileSync(".env.local", "utf8"));
  const path = ".env.hosted.local";
  const hosted = existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
  const allowed = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "AI_PROVIDER", "GROQ_API_KEY", "GROQ_MODEL", "GROQ_CV_MODEL", "GROQ_SCOUT_MODEL", "GROQ_TRACKER_MODEL", "GROQ_DASHBOARD_MODEL", "GROQ_IMPORT_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_CV_MODEL", "OPENAI_SCOUT_MODEL", "OPENAI_TRACKER_MODEL", "OPENAI_DASHBOARD_MODEL", "OPENAI_COORDINATOR_MODEL", "JOOBLE_API_KEY", "JOOBLE_API_COUNTRY", "SERPAPI_API_KEY", "SCOUT_SEARCH_PROVIDER", "SERPER_API_KEY", "FIRECRAWL_API_KEY", "GITHUB_TOKEN", "JOB_FEEDS_JSON"];
  allowed.push("AI_CV_PROVIDER", "AI_SCOUT_PROVIDER", "AI_DASHBOARD_PROVIDER", "AI_TRACKER_PROVIDER", "AI_IMPORT_PROVIDER", "DEEPSEEK_API_KEY", "DEEPSEEK_MODEL", "DEEPSEEK_CV_MODEL", "DEEPSEEK_SCOUT_MODEL", "DEEPSEEK_DASHBOARD_MODEL");
  for (const name of allowed) if (local[name] && !hosted[name]) hosted[name] = local[name];
  for (const name of ["DASHBOARD_SESSION_SECRET", "CRON_SECRET"]) hosted[name] ||= randomBytes(32).toString("base64url");
  hosted.GMAIL_TOKEN_ENCRYPTION_KEY ||= randomBytes(32).toString("base64");
  Object.assign(hosted, configuration, { DASHBOARD_DEMO_ENABLED: "false" });
  writeFileSync(path, "# Server-only hosted demo settings. Never commit or upload this file.\n" + Object.entries(hosted).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join("\n") + "\n", { mode: 0o600 });
  console.log("Hosted server settings prepared. Secret values are omitted.");
}
main().catch(() => { console.error("Hosted configuration could not be prepared. Secret values are omitted."); process.exitCode = 1; });
