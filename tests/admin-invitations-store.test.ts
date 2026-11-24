import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createInvitationAdminStore } from "../src/lib/admin/invitations";
import { createAccountStore } from "../src/lib/auth/store";

// Test-only fixtures: fictional companies and example.test addresses.
describe("invitation admin store", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createInvitationAdminStore>;
  let accounts: ReturnType<typeof createAccountStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createInvitationAdminStore(db);
    accounts = createAccountStore(db);
  });
  beforeEach(async () => { await pg.exec("TRUNCATE users, companies, app_runtime.account_invitations CASCADE"); });
  afterAll(async () => { await pg?.close(); });

  it("creates a working invitation, lists it as waiting and accepts it at sign-in", async () => {
    const { token } = await store.create({ email: "Officer@Example.test", role: "tpo", collegeName: "Example College", expiresInHours: 72 });
    expect(await store.list()).toMatchObject([{ email: "officer@example.test", role: "tpo", collegeName: "Example College", companyName: null, status: "pending" }]);
    const signedIn = await accounts.resolveGoogleIdentity({ subject: "officer-subject", email: "officer@example.test", fullName: "Example Officer" }, token);
    expect(signedIn.account).toMatchObject({ role: "tpo", collegeName: "Example College" });
    expect((await store.list())[0].status).toBe("accepted");
  });

  it("cancels a waiting invitation so its link stops working, but never an accepted one", async () => {
    const { token } = await store.create({ email: "late@example.test", role: "tpo", collegeName: "Example College", expiresInHours: 24 });
    const [row] = await store.list();
    expect(await store.cancel(row.id)).toBe(true);
    expect((await store.list())[0].status).toBe("expired");
    expect(await store.cancel(row.id)).toBe(false);
    await expect(accounts.resolveGoogleIdentity({ subject: "late-subject", email: "late@example.test", fullName: "Late Officer" }, token)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
  });

  it("finds companies by name or website for company invitations, and rejects unknown companies", async () => {
    await pg.query("INSERT INTO companies (id, name, domain) VALUES ('00000000-0000-4000-8000-0000000000a1', 'Example Labs', 'examplelabs.test'), ('00000000-0000-4000-8000-0000000000a2', 'Other Works', 'otherworks.test')");
    expect((await store.searchCompanies("example")).map((row) => row.name)).toEqual(["Example Labs"]);
    expect((await store.searchCompanies("otherworks")).map((row) => row.name)).toEqual(["Other Works"]);
    expect(await store.searchCompanies("100%")).toEqual([]);
    await store.create({ email: "rep@example.test", role: "company", collegeName: "Example College", companyId: "00000000-0000-4000-8000-0000000000a1" });
    expect((await store.list())[0]).toMatchObject({ role: "company", companyName: "Example Labs" });
    await expect(store.create({ email: "rep2@example.test", role: "company", collegeName: "Example College", companyId: "00000000-0000-4000-8000-0000000000ff" })).rejects.toMatchObject({ code: "INVITATION_COMPANY" });
  });
});
