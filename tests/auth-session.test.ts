import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { signDashboardSession, verifyDashboardSession } from "../src/lib/dashboard/session";
import { authConfiguration } from "../src/lib/auth/config";

describe("real account session version", () => {
  it("preserves a signed revocation version without breaking legacy session verification", async () => {
    const identity = { userId: "10000000-0000-4000-8000-000000000001", sessionVersion: 3 };
    const secret = "a-test-secret-with-at-least-thirty-two-bytes-long";
    const token = await signDashboardSession(identity, secret);
    expect(await verifyDashboardSession(token, secret)).toEqual(identity);
  });
  it("supports HTTP on exact loopback hosts for local production previews", () => {
    const env = { NODE_ENV: "production", APP_URL: "http://127.0.0.1:3000", GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret", DASHBOARD_SESSION_SECRET: "a-test-secret-with-at-least-thirty-two-bytes-long", DATABASE_URL: "postgres://db" };
    expect(authConfiguration(env).ready).toBe(true);
    expect(authConfiguration({ ...env, APP_URL: "http://127.0.0.1.attacker.example" }).ready).toBe(false);
    expect(authConfiguration({ ...env, APP_URL: "http://public.example" }).ready).toBe(false);
  });
});
