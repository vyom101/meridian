import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ token: undefined as string | undefined, db: undefined as unknown }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => state.token === undefined ? undefined : { value: state.token } }) }));
vi.mock("../src/db/client", () => ({ getDb: () => state.db }));
import * as schema from "../src/db/schema";
import { createAccountStore } from "../src/lib/auth/store";
import { readCurrentAccount, requireWorkspaceSession } from "../src/lib/auth/server";
import { signDashboardSession } from "../src/lib/dashboard/session";

describe("protected workspace authentication", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createAccountStore>;
  beforeAll(async () => {
    vi.stubEnv("DASHBOARD_SESSION_SECRET", "a-test-secret-with-at-least-thirty-two-bytes-long");
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createAccountStore(db);
    state.db = db;
  });
  beforeEach(async () => { state.token = undefined; await pg.exec("TRUNCATE users CASCADE"); });
  afterAll(async () => { vi.unstubAllEnvs(); await pg?.close(); });

  it("returns no current account when absent and requires sign-in for protected calls", async () => {
    expect(await readCurrentAccount()).toBeNull();
    await expect(requireWorkspaceSession()).rejects.toMatchObject({ status: 401, code: "ACCOUNT_REQUIRED" });
  });
  it("rechecks database revocation instead of caching account access", async () => {
    const student = await store.resolveGoogleIdentity({ subject: "real-subject", email: "student@example.com", fullName: "Actual Student" });
    state.token = await signDashboardSession(student.session);
    expect((await requireWorkspaceSession()).userId).toBe(student.account.userId);
    await store.revokeSessions(student.account.userId);
    await expect(requireWorkspaceSession()).rejects.toMatchObject({ status: 401, code: "SESSION_REVOKED" });
  });
  it("fails closed for forged cookies without a preview identity", async () => {
    state.token = "forged";
    await expect(readCurrentAccount()).rejects.toMatchObject({ status: 401, code: "SESSION_INVALID" });
  });
});
