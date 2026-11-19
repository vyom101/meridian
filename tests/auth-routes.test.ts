import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import * as schema from "../src/db/schema";
import { createAuthHandlers } from "../src/lib/auth/handlers";
import { readAuthConfig } from "../src/lib/auth/config";
import { beginGoogleSignIn, GOOGLE_ATTEMPT_COOKIE, verifyGoogleIdToken } from "../src/lib/auth/google";
import { createAccountStore } from "../src/lib/auth/store";
import { DASHBOARD_SESSION_COOKIE, signDashboardSession, verifyDashboardSession } from "../src/lib/dashboard/session";

const config = readAuthConfig({ APP_URL: "http://127.0.0.1:3000", GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "secret", DASHBOARD_SESSION_SECRET: "test-session-secret-with-more-than-thirty-two-bytes", DATABASE_URL: "postgres://db.example/placement" });

describe("account sign-in and logout routes", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createAccountStore>;
  let handlers: ReturnType<typeof createAuthHandlers>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createAccountStore(db);
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), kid: "test", alg: "RS256" }] });
    handlers = createAuthHandlers({ config: () => config, store: () => store, exchangeCode: async (code) => code, verifyIdentity: async (_token, nonce) => {
      const token = await new SignJWT({ email: "student@example.com", email_verified: true, name: "Real Student", nonce }).setProtectedHeader({ alg: "RS256", kid: "test" }).setSubject("google-actual-student").setIssuer("https://accounts.google.com").setAudience(config.clientId).setIssuedAt().setExpirationTime("5m").sign(privateKey);
      return verifyGoogleIdToken(token, nonce, config, keys);
    } });
  });
  beforeEach(async () => { await pg.exec('TRUNCATE users, app_runtime.account_invitations CASCADE'); });
  afterAll(async () => { await pg?.close(); });

  it("sets a bounded HTTP-only attempt cookie and ignores browser role claims", async () => {
    const response = await handlers.google(new Request(`${config.appUrl}/api/auth/google?role=tpo&companyId=forged`));
    const location = new URL(response.headers.get("location")!);
    const cookie = response.headers.get("set-cookie")!;
    expect(location.hostname).toBe("accounts.google.com");
    expect(location.searchParams.has("role")).toBe(false);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=lax");
    expect(cookie).toContain("Max-Age=600");
    expect(cookie).not.toContain("Secure");
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("moves sign-in to the configured host before setting its host-bound OAuth cookie", async () => {
    const invite = "a".repeat(43);
    const response = await handlers.google(new Request(`http://localhost:3000/api/auth/google?invite=${invite}`));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${config.appUrl}/api/auth/google?invite=${invite}`);
    expect(response.headers.get("set-cookie")).toBeNull();
    const canonical = await handlers.google(new Request(response.headers.get("location")!));
    expect(new URL(canonical.headers.get("location")!).searchParams.get("redirect_uri")).toBe(`${config.appUrl}/api/auth/callback`);
    expect(canonical.headers.get("set-cookie")).toContain(`${GOOGLE_ATTEMPT_COOKIE}=`);
  });

  it("does not loop when Next reconstructs a localhost URL for the canonical browser host", async () => {
    const response = await handlers.google(new Request("http://localhost:3000/api/auth/google", { headers: { host: "127.0.0.1:3000" } }));
    expect(new URL(response.headers.get("location")!).hostname).toBe("accounts.google.com");
    expect(response.headers.get("set-cookie")).toContain(`${GOOGLE_ATTEMPT_COOKIE}=`);
  });

  it("fails a forged callback before creating records and clears its attempt", async () => {
    const start = await beginGoogleSignIn(config);
    const response = await handlers.callback(new Request(`${config.appUrl}/api/auth/callback?code=code&state=${"x".repeat(43)}`, { headers: { cookie: `${GOOGLE_ATTEMPT_COOKIE}=${start.cookie}` } }));
    expect(response.headers.get("location")).toBe(`${config.appUrl}/signin?error=oauth_state`);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await pg.query("SELECT id FROM users")).rows).toEqual([]);
  });

  it("creates a real student and redirects first use to onboarding", async () => {
    const start = await beginGoogleSignIn(config);
    const state = new URL(start.url).searchParams.get("state")!;
    const response = await handlers.callback(new Request(`${config.appUrl}/api/auth/callback?code=code&state=${state}`, { headers: { cookie: `${GOOGLE_ATTEMPT_COOKIE}=${start.cookie}` } }));
    expect(response.headers.get("location")).toBe(`${config.appUrl}/onboarding`);
    const sessionCookie = response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${DASHBOARD_SESSION_COOKIE}=`))!;
    const session = await verifyDashboardSession(sessionCookie.split(";")[0].split("=")[1], config.sessionSecret);
    expect((await store.readAccount(session!)).role).toBe("student");
    expect(sessionCookie).toContain("Max-Age=2592000");
  });

  it("requires a same-origin POST before revoking the cookie's account sessions", async () => {
    const student = await store.resolveGoogleIdentity({ subject: "logout-sub", email: "logout@example.com", fullName: "Signed-in Student" });
    const token = await signDashboardSession(student.session, config.sessionSecret);
    const rejected = await handlers.logout(new Request(`${config.appUrl}/api/auth/logout`, { method: "POST", headers: { origin: "https://attacker.example", cookie: `${DASHBOARD_SESSION_COOKIE}=${token}` } }));
    expect(rejected.status).toBe(403);
    expect((await store.readAccount(student.session)).userId).toBe(student.account.userId);
    const response = await handlers.logout(new Request(`${config.appUrl}/api/auth/logout`, { method: "POST", headers: { origin: config.appUrl, cookie: `${DASHBOARD_SESSION_COOKIE}=${token}` } }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${config.appUrl}/signin`);
    expect(response.headers.getSetCookie().some((cookie) => cookie.startsWith(`${DASHBOARD_SESSION_COOKIE}=`) && cookie.includes("Max-Age=0"))).toBe(true);
    await expect(store.readAccount(student.session)).rejects.toMatchObject({ code: "SESSION_REVOKED" });
  });
});
