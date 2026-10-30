import { DashboardError } from "../dashboard/read-model";
import { configuredOrigin } from "../http/origin";

type AuthEnvironment = Record<string, string | undefined>;
export type AuthConfig = { appUrl: string; clientId: string; clientSecret: string; sessionSecret: string };

export function authConfiguration(env: AuthEnvironment = process.env): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!configuredOrigin(env.APP_URL)) missing.push("APP_URL");
  if (!env.GOOGLE_CLIENT_ID?.trim()) missing.push("GOOGLE_CLIENT_ID");
  if (!env.GOOGLE_CLIENT_SECRET?.trim()) missing.push("GOOGLE_CLIENT_SECRET");
  if (!env.DASHBOARD_SESSION_SECRET || Buffer.byteLength(env.DASHBOARD_SESSION_SECRET, "utf8") < 32) missing.push("DASHBOARD_SESSION_SECRET");
  if (!env.DATABASE_URL?.trim()) missing.push("DATABASE_URL");
  return { ready: missing.length === 0, missing };
}

export function readAuthConfig(env: AuthEnvironment = process.env): AuthConfig {
  if (!authConfiguration(env).ready) throw new DashboardError("AUTH_CONFIGURATION", "Google sign-in is not configured. Ask the administrator to complete account setup.", 503);
  return { appUrl: configuredOrigin(env.APP_URL)!, clientId: env.GOOGLE_CLIENT_ID!.trim(), clientSecret: env.GOOGLE_CLIENT_SECRET!, sessionSecret: env.DASHBOARD_SESSION_SECRET! };
}

/** Never derive an authentication origin from Host or forwarded headers. */
export function assertSameOrigin(request: Request, config = readAuthConfig()): void {
  if (request.headers.get("origin") !== config.appUrl) throw new DashboardError("AUTH_ORIGIN", "This action must be submitted from this application.", 403);
}
