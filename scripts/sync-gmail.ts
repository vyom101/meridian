import nextEnv from "@next/env";
import { configuredOrigin } from "../src/lib/http/origin";

nextEnv.loadEnvConfig(process.cwd());
const origin = configuredOrigin(process.env.APP_URL);
const secret = process.env.CRON_SECRET;
async function check() {
  if (!origin || !secret || Buffer.byteLength(secret) < 32) throw new Error("Configure APP_URL and a private CRON_SECRET before starting the Gmail worker.");
  const response = await fetch(`${origin}/api/cron/gmail`, { headers: { authorization: `Bearer ${secret}` }, redirect: "error", signal: AbortSignal.timeout(310_000) });
  if (!response.ok) throw new Error("The Gmail scheduler could not finish. Check the app's server configuration and retry.");
  const result = await response.json() as { attempted: number; checked: number; pending: number; failed: number };
  console.log(`Gmail checks: ${result.checked} complete, ${result.pending} pending, ${result.failed} failed.`);
}
async function main() {
  do {
    try { await check(); }
    catch (error) { console.error(error instanceof Error ? error.message : "Gmail checks unavailable."); if (!process.argv.includes("--watch")) process.exitCode = 1; }
    if (!process.argv.includes("--watch")) break;
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  } while (true);
}
void main();
