import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import type { AuthConfig } from "../auth/config";
import { TrackerError } from "../agents/tracker/errors";
import { boundedJson } from "./http";

export const GMAIL_ATTEMPT_COOKIE = "placement_gmail_attempt";
export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const stateSchema = z.string().regex(/^gmail\.[A-Za-z0-9_-]{43}$/);
const attemptSchema = z.strictObject({ state: stateSchema, nonce: token, verifier: token, studentId: z.uuid(), sessionHash: token, connectionVersion: z.number().int().positive() });
const secret = (config: AuthConfig) => new TextEncoder().encode(config.sessionSecret);
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const equal = (left: string, right: string) => left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const random = () => randomBytes(32).toString("base64url");

export async function beginGmailConsent(config: AuthConfig, value: { studentId: string; sessionToken: string; email: string; connectionVersion: number }) {
  if (!value.sessionToken) throw new TrackerError("GMAIL_OAUTH_STATE", "Sign in before connecting Gmail.");
  const attempt = attemptSchema.parse({ state: `gmail.${random()}`, nonce: random(), verifier: random(), studentId: value.studentId, sessionHash: hash(value.sessionToken), connectionVersion: value.connectionVersion });
  const cookie = await new SignJWT(attempt).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("placement-gmail-consent").setAudience("placement-gmail-callback").setIssuedAt().setExpirationTime("10m").sign(secret(config));
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: `${config.appUrl}/api/auth/callback`, response_type: "code", scope: `openid email ${GMAIL_READ_SCOPE}`, access_type: "offline", prompt: "consent", login_hint: z.email().parse(value.email), state: attempt.state, nonce: attempt.nonce, code_challenge: hash(attempt.verifier), code_challenge_method: "S256" }).toString();
  return { url: url.toString(), cookie };
}

export async function readGmailAttempt(cookie: string | undefined, state: string, sessionToken: string, config: AuthConfig) {
  try {
    if (!cookie || cookie.length > 4096 || !sessionToken || !stateSchema.safeParse(state).success) throw new Error("Missing consent");
    const { payload } = await jwtVerify(cookie, secret(config), { algorithms: ["HS256"], issuer: "placement-gmail-consent", audience: "placement-gmail-callback", requiredClaims: ["iat", "exp"], maxTokenAge: "10m" });
    const attempt = attemptSchema.parse({ state: payload.state, nonce: payload.nonce, verifier: payload.verifier, studentId: payload.studentId, sessionHash: payload.sessionHash, connectionVersion: payload.connectionVersion });
    if (!equal(attempt.state, state) || !equal(attempt.sessionHash, hash(sessionToken))) throw new Error("Changed consent session");
    return attempt;
  } catch { throw new TrackerError("GMAIL_OAUTH_STATE", "The Gmail connection request expired or your sign-in changed. Start the connection again."); }
}

export async function exchangeGmailCode(code: string, verifier: string, config: AuthConfig, fetcher: typeof fetch = fetch) {
  try {
    if (!code || code.length > 2048 || !token.safeParse(verifier).success) throw new Error("Invalid authorization response");
    const response = await fetcher("https://oauth2.googleapis.com/token", { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8_000), headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, code_verifier: verifier, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: `${config.appUrl}/api/auth/callback`, grant_type: "authorization_code" }).toString() });
    if (!response.ok) throw new Error("Google rejected the grant");
    const grant = z.object({ access_token: z.string().min(1).max(16_000), refresh_token: z.string().min(1).max(8192), id_token: z.string().min(1).max(16_384), scope: z.string().max(16_000), token_type: z.literal("Bearer") }).safeParse(await boundedJson(response, 65_536));
    if (!grant.success || !grant.data.scope.split(/\s+/).includes(GMAIL_READ_SCOPE)) throw new TrackerError("GMAIL_CONSENT_INCOMPLETE", "Allow read-only Gmail access and reconnect so Google can issue a refresh token.");
    return { refreshToken: grant.data.refresh_token, idToken: grant.data.id_token };
  } catch (error) {
    if (error instanceof TrackerError && error.code === "GMAIL_CONSENT_INCOMPLETE") throw error;
    throw new TrackerError("GMAIL_OAUTH_UNAVAILABLE", "Google could not complete the Gmail connection. Retry the connection.");
  }
}
