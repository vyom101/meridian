import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, customFetch, jwtVerify, SignJWT, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import type { AuthConfig } from "./config";
import type { GoogleIdentity } from "./types";

export const GOOGLE_ATTEMPT_COOKIE = "placement_google_attempt";
export const GOOGLE_ATTEMPT_MAX_AGE = 600;
const randomToken = () => randomBytes(32).toString("base64url");
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const attemptSchema = z.strictObject({ state: tokenSchema, nonce: tokenSchema, verifier: tokenSchema, inviteToken: tokenSchema.optional() });
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const MAX_RESPONSE_BYTES = 65_536;

function equal(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function boundedBody(response: Response): Promise<string> {
  if (!response.ok || (Number(response.headers.get("content-length")) || 0) > MAX_RESPONSE_BYTES || !response.body) throw new Error("Google response unavailable");
  const reader = response.body.getReader();
  let total = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) throw new Error("Google response exceeds size limit");
      chunks.push(next.value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally { await reader.cancel().catch(() => {}); }
}

const googleKeys = createRemoteJWKSet(new URL(JWKS_URL), {
  timeoutDuration: 8_000,
  [customFetch]: async (url, options) => {
    if (url !== JWKS_URL) throw new Error("Unsupported Google key endpoint");
    const response = await fetch(JWKS_URL, { ...options, redirect: "error", cache: "no-store" });
    return new Response(await boundedBody(response), { status: 200, headers: { "content-type": "application/json" } });
  },
});

export async function beginGoogleSignIn(config: AuthConfig, inviteToken?: string): Promise<{ url: string; cookie: string }> {
  const attempt = attemptSchema.parse({ state: randomToken(), nonce: randomToken(), verifier: randomToken(), ...(inviteToken ? { inviteToken } : {}) });
  const cookie = await new SignJWT(attempt).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("placement-oauth").setAudience("placement-google-callback").setIssuedAt().setExpirationTime("10m").sign(new TextEncoder().encode(config.sessionSecret));
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ client_id: config.clientId, response_type: "code", scope: "openid email profile", redirect_uri: `${config.appUrl}/api/auth/callback`, state: attempt.state, nonce: attempt.nonce, code_challenge: createHash("sha256").update(attempt.verifier).digest("base64url"), code_challenge_method: "S256", prompt: "select_account" }).toString();
  return { url: url.toString(), cookie };
}

export async function readGoogleAttempt(cookie: string | undefined, state: string, config: AuthConfig): Promise<z.infer<typeof attemptSchema>> {
  try {
    if (!cookie || cookie.length > 4096 || !tokenSchema.safeParse(state).success) throw new Error("Missing attempt");
    const { payload } = await jwtVerify(cookie, new TextEncoder().encode(config.sessionSecret), { algorithms: ["HS256"], issuer: "placement-oauth", audience: "placement-google-callback", requiredClaims: ["iat", "exp"], maxTokenAge: "10m" });
    const attempt = attemptSchema.parse({ state: payload.state, nonce: payload.nonce, verifier: payload.verifier, ...(payload.inviteToken === undefined ? {} : { inviteToken: payload.inviteToken }) });
    if (!equal(attempt.state, state)) throw new Error("Wrong state");
    return attempt;
  } catch { throw new DashboardError("OAUTH_STATE", "The sign-in request expired or could not be verified. Start sign-in again.", 401); }
}

export async function exchangeGoogleCode(code: string, verifier: string, config: AuthConfig, fetcher: typeof fetch = fetch): Promise<string> {
  try {
    if (!code || code.length > 2048 || !tokenSchema.safeParse(verifier).success) throw new Error("Invalid authorization response");
    const response = await fetcher(TOKEN_URL, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8_000), headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: `${config.appUrl}/api/auth/callback`, grant_type: "authorization_code", code_verifier: verifier }).toString() });
    const result = z.object({ id_token: z.string().min(1).max(16_384) }).parse(JSON.parse(await boundedBody(response)));
    return result.id_token;
  } catch { throw new DashboardError("GOOGLE_UNAVAILABLE", "Google sign-in could not be completed. Try again.", 502); }
}

export async function verifyGoogleIdToken(token: string, nonce: string, config: AuthConfig, keys: JWTVerifyGetKey = googleKeys): Promise<GoogleIdentity> {
  try {
    if (token.length > 16_384) throw new Error("Invalid token size");
    const { payload } = await jwtVerify(token, keys, { algorithms: ["RS256"], issuer: ["https://accounts.google.com", "accounts.google.com"], audience: config.clientId, requiredClaims: ["sub", "iat", "exp", "nonce", "email", "email_verified"], maxTokenAge: "1h" });
    if (payload.email_verified !== true || typeof payload.nonce !== "string" || !equal(payload.nonce, nonce) || (payload.azp !== undefined && payload.azp !== config.clientId)) throw new Error("Invalid identity claims");
    const subject = z.string().min(1).max(255).regex(/^[\x21-\x7e]+$/).parse(payload.sub);
    const email = z.email().max(320).parse(payload.email).toLowerCase();
    const fullName = z.string().trim().min(1).max(160).catch(email.split("@")[0]).parse(payload.name);
    return { subject, email, fullName };
  } catch { throw new DashboardError("GOOGLE_IDENTITY", "Google could not verify this account. Try signing in again.", 401); }
}
