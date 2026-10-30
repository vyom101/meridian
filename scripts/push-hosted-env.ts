import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, dirname, resolve } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";
import { configuredOrigin } from "../src/lib/http/origin";

function cliEntry() {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    const path = resolve(directory, "../vercel/package.json");
    if (!existsSync(path)) continue;
    const pkg = JSON.parse(readFileSync(path, "utf8"));
    if (pkg.name === "vercel" && pkg.version === "65.0.0" && pkg.bin?.vercel) return resolve(dirname(path), pkg.bin.vercel);
  }
  throw new Error("Run this helper through the pinned Vercel CLI package.");
}
function main() {
  const id = z.string().regex(/^prj_[A-Za-z0-9]+$/).parse(process.argv[2]);
  const team = z.string().regex(/^team_[A-Za-z0-9]+$/).parse(process.argv[3]);
  const linked = JSON.parse(readFileSync(".vercel/project.json", "utf8"));
  if (linked.projectId !== id || linked.orgId !== team) throw new Error("The linked project does not match the intended deployment.");
  const settings = parseEnv(readFileSync(".env.hosted.local", "utf8"));
  if (!configuredOrigin(settings.APP_URL)?.startsWith("https:")) throw new Error("Set the exact hosted HTTPS origin before uploading settings.");
  const cli = cliEntry();
  const allowed = ["APP_URL", "DATABASE_URL", "DASHBOARD_SESSION_SECRET", "DASHBOARD_DEMO_ENABLED", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GMAIL_TOKEN_ENCRYPTION_KEY", "CRON_SECRET", "AI_PROVIDER", "GROQ_API_KEY", "GROQ_MODEL", "GROQ_CV_MODEL", "GROQ_SCOUT_MODEL", "GROQ_TRACKER_MODEL", "GROQ_DASHBOARD_MODEL", "GROQ_IMPORT_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_CV_MODEL", "OPENAI_SCOUT_MODEL", "OPENAI_TRACKER_MODEL", "OPENAI_DASHBOARD_MODEL", "OPENAI_COORDINATOR_MODEL", "JOOBLE_API_KEY", "JOOBLE_API_COUNTRY", "SERPAPI_API_KEY", "SCOUT_SEARCH_PROVIDER", "SERPER_API_KEY", "FIRECRAWL_API_KEY", "GITHUB_TOKEN", "JOB_FEEDS_JSON"];
  allowed.push("AI_CV_PROVIDER", "AI_SCOUT_PROVIDER", "AI_DASHBOARD_PROVIDER", "AI_TRACKER_PROVIDER", "AI_IMPORT_PROVIDER", "DEEPSEEK_API_KEY", "DEEPSEEK_MODEL", "DEEPSEEK_CV_MODEL", "DEEPSEEK_SCOUT_MODEL", "DEEPSEEK_DASHBOARD_MODEL");
  const selected = process.argv.slice(4);
  if (selected.some((name) => !allowed.includes(name))) throw new Error("Only documented runtime settings can be uploaded.");
  for (const name of allowed.filter((key) => !!settings[key] && (!selected.length || selected.includes(key)))) {
    const secret = !["APP_URL", "DASHBOARD_DEMO_ENABLED", "AI_PROVIDER", "JOOBLE_API_COUNTRY", "SCOUT_SEARCH_PROVIDER"].includes(name) && !/^AI_\w+_PROVIDER$|^DEEPSEEK_(?:\w+_)?MODEL$/.test(name);
    const child = spawnSync(process.execPath, [cli, "env", "add", name, "--environment", "production", "--force", secret ? "--sensitive" : "--no-sensitive", "--yes", "--non-interactive", "--scope", team, "--project", id], { input: settings[name], encoding: "utf8", timeout: 120_000, windowsHide: true });
    // CLI output can contain provider diagnostics. Never echo it or secret input.
    if (child.status !== 0) throw new Error(`Could not upload ${name}. Check Vercel authorization and the linked project, then retry.`);
    console.log(`Configured production setting: ${name}`);
  }
}
try { main(); } catch (error) { console.error(error instanceof Error ? error.message : "Hosted settings could not be uploaded."); process.exitCode = 1; }
