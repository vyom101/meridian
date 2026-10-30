import { afterEach, describe, expect, it, vi } from "vitest";
const context = vi.hoisted(() => ({ token: undefined as string | undefined, databaseReads: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => context.token === undefined ? undefined : { value: context.token } }) }));
vi.mock("../src/db/client", () => ({ getDb: () => { context.databaseReads++; throw new Error("Database must not be used by previews"); } }));
import { loadDashboard } from "../src/lib/dashboard/server";
import { signDashboardSession } from "../src/lib/dashboard/session";

describe("dashboard preview isolation", () => {
  afterEach(() => { context.token = undefined; context.databaseReads = 0; vi.unstubAllEnvs(); });
  it("requires sign-in by default rather than presenting a fictional account", async () => {
    await expect(loadDashboard("student")).rejects.toMatchObject({ status: 401 });
    expect(context.databaseReads).toBe(0);
  });
  it("never enables fixtures in production, even when the development flag is set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DASHBOARD_DEMO_ENABLED", "true");
    await expect(loadDashboard("student")).rejects.toMatchObject({ status: 401 });
    expect(context.databaseReads).toBe(0);
  });
  it("uses fictional fixtures even if a database is configured, without touching it", async () => {
    vi.stubEnv("DASHBOARD_DEMO_ENABLED", "true");
    vi.stubEnv("DATABASE_URL", "postgres://must-not-be-opened/private");
    expect((await loadDashboard("student")).mode).toBe("demo");
    expect(context.databaseReads).toBe(0);
  });
  it("rejects invalid sessions without downgrading to sample data", async () => {
    vi.stubEnv("DASHBOARD_SESSION_SECRET", "a-test-secret-that-is-at-least-thirty-two-bytes");
    context.token = "invalid";
    await expect(loadDashboard("tpo")).rejects.toMatchObject({ code: "SESSION_INVALID" });
    expect(context.databaseReads).toBe(0);
  });
  it("reports a live database failure instead of returning a successful preview", async () => {
    vi.stubEnv("DASHBOARD_SESSION_SECRET", "a-test-secret-that-is-at-least-thirty-two-bytes");
    context.token = await signDashboardSession({ userId: "10000000-0000-4000-8000-000000000001", sessionVersion: 1 });
    await expect(loadDashboard("student")).rejects.toMatchObject({ code: "ACCOUNT_UNAVAILABLE", status: 503 });
    expect(context.databaseReads).toBe(1);
  });
});
