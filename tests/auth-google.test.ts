import { createHash } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { authConfiguration, readAuthConfig } from "../src/lib/auth/config";
import { beginGoogleSignIn, readGoogleAttempt, verifyGoogleIdToken, exchangeGoogleCode } from "../src/lib/auth/google";

const env = { APP_URL: "https://placement.example", GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "secret", DASHBOARD_SESSION_SECRET: "test-session-secret-with-more-than-thirty-two-bytes", DATABASE_URL: "postgres://db.example/placement" };
const config = readAuthConfig(env);

describe("Google sign-in security", () => {
  it("reports missing or invalid configuration without exposing secrets", () => {
    expect(authConfiguration({})).toEqual({ ready: false, missing: ["APP_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "DASHBOARD_SESSION_SECRET", "DATABASE_URL"] });
    expect(authConfiguration({ ...env, APP_URL: "https://placement.example/attacker", DASHBOARD_SESSION_SECRET: "short" }).missing).toEqual(["APP_URL", "DASHBOARD_SESSION_SECRET"]);
    expect(JSON.stringify(authConfiguration(env))).not.toContain(env.GOOGLE_CLIENT_SECRET);
  });

  it("binds state, nonce, PKCE and an optional invitation to a signed ten-minute attempt", async () => {
    const invitation = "a".repeat(43);
    const start = await beginGoogleSignIn(config, invitation);
    const url = new URL(start.url);
    const attempt = await readGoogleAttempt(start.cookie, url.searchParams.get("state")!, config);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("redirect_uri")).toBe("https://placement.example/api/auth/callback");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(createHash("sha256").update(attempt.verifier).digest("base64url"));
    expect(attempt.nonce).toBe(url.searchParams.get("nonce"));
    expect(attempt.inviteToken).toBe(invitation);
    await expect(readGoogleAttempt(start.cookie, "forged-state", config)).rejects.toMatchObject({ code: "OAUTH_STATE" });
    await expect(readGoogleAttempt(`${start.cookie}x`, attempt.state, config)).rejects.toMatchObject({ code: "OAUTH_STATE" });
    await expect(readGoogleAttempt(undefined, attempt.state, config)).rejects.toMatchObject({ code: "OAUTH_STATE" });
  });

  it("rejects an expired authorization attempt", async () => {
    const token = await new SignJWT({ state: "a".repeat(43), nonce: "b".repeat(43), verifier: "c".repeat(43) }).setProtectedHeader({ alg: "HS256" }).setIssuer("placement-oauth").setAudience("placement-google-callback").setIssuedAt(Math.floor(Date.now() / 1000) - 700).setExpirationTime(Math.floor(Date.now() / 1000) - 1).sign(new TextEncoder().encode(env.DASHBOARD_SESSION_SECRET));
    await expect(readGoogleAttempt(token, "a".repeat(43), config)).rejects.toMatchObject({ code: "OAUTH_STATE" });
  });

  it("verifies signature, issuer, audience, expiry, nonce and a verified email", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    const keys = createLocalJWKSet({ keys: [{ ...jwk, alg: "RS256", kid: "test" }] });
    async function token(overrides = {}) {
      return new SignJWT({ sub: "google-123", email: "Student@Example.com", email_verified: true, name: "Student Name", nonce: "expected-nonce", iss: "https://accounts.google.com", aud: env.GOOGLE_CLIENT_ID, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300, ...overrides }).setProtectedHeader({ alg: "RS256", kid: "test" }).sign(privateKey);
    }
    expect(await verifyGoogleIdToken(await token(), "expected-nonce", config, keys)).toEqual({ subject: "google-123", email: "student@example.com", fullName: "Student Name" });
    for (const overrides of [{ nonce: "wrong" }, { aud: "wrong-client" }, { iss: "https://attacker.example" }, { email_verified: false }, { email_verified: "true" }, { exp: 1 }, { sub: "" }, { azp: "wrong-client" }]) {
      await expect(verifyGoogleIdToken(await token(overrides), "expected-nonce", config, keys)).rejects.toMatchObject({ code: "GOOGLE_IDENTITY" });
    }
  });

  it("exchanges only against Google's fixed token host and bounds response size", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetcher: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return Response.json({ id_token: "signed-id-token", access_token: "discard-this" });
    };
    expect(await exchangeGoogleCode("authorization-code", "a".repeat(43), config, fetcher)).toBe("signed-id-token");
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(calls[0].init.redirect).toBe("error");
    const params = new URLSearchParams(calls[0].init.body as string);
    expect(params.get("code_verifier")).toBe("a".repeat(43));
    expect(params.get("redirect_uri")).toBe("https://placement.example/api/auth/callback");
    await expect(exchangeGoogleCode("authorization-code", "a".repeat(43), config, async () => new Response("x".repeat(70_000)))).rejects.toMatchObject({ code: "GOOGLE_UNAVAILABLE" });
  });
});
