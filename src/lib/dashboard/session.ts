import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { DashboardError } from "./read-model";

export const DASHBOARD_SESSION_COOKIE = "placement_session";
/** Stay signed in for 30 days, on the web and in the Android app. Signing out still ends every session at once (sessionVersion). */
export const DASHBOARD_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export type DashboardSession = { userId: string; companyId?: string; sessionVersion?: number };
const identitySchema = z.strictObject({ userId: z.uuid(), companyId: z.uuid().optional(), sessionVersion: z.number().int().positive().optional() });
const issuer = "placement";
const audience = "placement-dashboard";

function signingKey(secret: string | undefined) {
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) throw new DashboardError("SESSION_CONFIGURATION", "Dashboard sign-in is not configured. Ask the administrator to configure a secure session secret.", 503);
  return new TextEncoder().encode(secret);
}

/** Only trusted authentication callbacks may call this after identity and company membership verification. */
export async function signDashboardSession(identity: DashboardSession, secret = process.env.DASHBOARD_SESSION_SECRET): Promise<string> {
  const parsed = identitySchema.parse(identity);
  const key = signingKey(secret);
  return new SignJWT({ ...(parsed.companyId ? { companyId: parsed.companyId } : {}), ...(parsed.sessionVersion === undefined ? {} : { sessionVersion: parsed.sessionVersion }) }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setSubject(parsed.userId).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime("30d").sign(key);
}

/** Only absence allows preview; malformed, expired, or unverifiable cookies fail closed. */
export async function verifyDashboardSession(token: string | undefined, secret = process.env.DASHBOARD_SESSION_SECRET): Promise<DashboardSession | null> {
  if (token === undefined) return null;
  const key = signingKey(secret);
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"], issuer, audience, requiredClaims: ["sub", "iat", "exp"], maxTokenAge: "30d" });
    return identitySchema.parse({ userId: payload.sub, ...(payload.companyId === undefined ? {} : { companyId: payload.companyId }), ...(payload.sessionVersion === undefined ? {} : { sessionVersion: payload.sessionVersion }) });
  } catch { throw new DashboardError("SESSION_INVALID", "Your dashboard session is invalid or expired. Sign in again to continue.", 401); }
}
