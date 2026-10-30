import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createAccountStore } from "../src/lib/auth/store";

describe("database-backed Google account access", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createAccountStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createAccountStore(db);
  });
  beforeEach(async () => { await pg.exec('TRUNCATE users, companies, app_runtime.account_invitations CASCADE'); });
  afterAll(async () => { await pg?.close(); });
  const identity = { subject: "google-subject-1", email: "student@example.com", fullName: "Actual Student" };

  it("creates an empty student once and keeps the verified Google subject as identity", async () => {
    const first = await store.resolveGoogleIdentity(identity);
    expect(first.account).toMatchObject({ role: "student", email: identity.email, collegeName: "", companyId: null, profileComplete: false, collegeSharing: false });
    expect(first.session).toMatchObject({ userId: first.account.userId, sessionVersion: 1 });
    const again = await store.resolveGoogleIdentity({ ...identity, email: "changed@example.com" });
    expect(again.account.userId).toBe(first.account.userId);
    expect((await pg.query("SELECT id FROM users")).rows).toHaveLength(1);
    expect((await pg.query("SELECT * FROM applications")).rows).toEqual([]);
  });

  it("does not link an unbound existing account or another Google identity by email", async () => {
    await pg.query("INSERT INTO users (role, full_name, email, college_name) VALUES ('tpo', 'Existing officer', $1, 'College')", [identity.email]);
    await expect(store.resolveGoogleIdentity(identity)).rejects.toMatchObject({ code: "ACCOUNT_LINK_REQUIRED" });
    await pg.exec("TRUNCATE users CASCADE");
    await store.resolveGoogleIdentity(identity);
    await expect(store.resolveGoogleIdentity({ ...identity, subject: "attacker-subject" })).rejects.toMatchObject({ code: "ACCOUNT_LINK_REQUIRED" });
  });

  it("accepts an administrator's email-bound invitation once and grants only its saved role", async () => {
    const companyId = randomUUID();
    await pg.query("INSERT INTO companies (id, name) VALUES ($1, 'Actual Employer')", [companyId]);
    const invitation = await store.createInvitation({ email: "rep@example.com", role: "company", collegeName: "Partner College", companyId, expiresInHours: 24 });
    const stored = (await pg.query<{ token_hash: string }>("SELECT token_hash FROM app_runtime.account_invitations")).rows[0];
    expect(stored.token_hash).not.toBe(invitation.token);
    const rep = await store.resolveGoogleIdentity({ ...identity, subject: "rep-google", email: "rep@example.com" }, invitation.token);
    expect(rep.account).toMatchObject({ role: "company", companyId, collegeName: "Partner College" });
    expect(rep.session.companyId).toBe(companyId);
    await expect(store.resolveGoogleIdentity({ ...identity, subject: "rep-google", email: "rep@example.com" }, invitation.token)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
  });

  it("rejects mismatched, expired and invalid invitations without creating any account", async () => {
    const invitation = await store.createInvitation({ email: "officer@example.com", role: "tpo", collegeName: "College", expiresInHours: 1 });
    await expect(store.resolveGoogleIdentity(identity, invitation.token)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    await pg.exec("UPDATE app_runtime.account_invitations SET expires_at = now() - interval '1 minute'");
    await expect(store.resolveGoogleIdentity({ ...identity, email: "officer@example.com" }, invitation.token)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    await expect(store.resolveGoogleIdentity(identity, "unknown".repeat(8))).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    expect((await pg.query("SELECT * FROM users")).rows).toEqual([]);
  });

  it("requires explicit invitations to elevate an existing verified student", async () => {
    const student = await store.resolveGoogleIdentity(identity);
    expect((await store.resolveGoogleIdentity(identity)).account.role).toBe("student");
    const invitation = await store.createInvitation({ email: identity.email, role: "tpo", collegeName: "Invited College", expiresInHours: 24 });
    const officer = await store.resolveGoogleIdentity(identity, invitation.token);
    expect(officer.account).toMatchObject({ userId: student.account.userId, role: "tpo", collegeName: "Invited College" });
    await expect(store.readAccount(student.session)).rejects.toMatchObject({ code: "SESSION_REVOKED" });
  });

  it("rechecks disabled access, version and company membership on every protected read", async () => {
    const student = await store.resolveGoogleIdentity(identity);
    expect((await store.readAccount(student.session)).userId).toBe(student.account.userId);
    await expect(store.readAccount({ userId: student.account.userId })).rejects.toMatchObject({ code: "SESSION_REVOKED" });
    await expect(store.readAccount({ ...student.session, companyId: randomUUID() })).rejects.toMatchObject({ code: "SESSION_REVOKED" });
    await store.revokeSessions(student.account.userId);
    await expect(store.readAccount(student.session)).rejects.toMatchObject({ code: "SESSION_REVOKED" });
    const fresh = await store.resolveGoogleIdentity(identity);
    await pg.query("UPDATE app_runtime.account_access SET disabled = true WHERE user_id = $1", [student.account.userId]);
    await expect(store.readAccount(fresh.session)).rejects.toMatchObject({ code: "ACCOUNT_DISABLED" });
    await expect(store.resolveGoogleIdentity(identity)).rejects.toMatchObject({ code: "ACCOUNT_DISABLED" });
  });

  it("validates privileged role and company grants before issuing an invitation", async () => {
    await expect(store.createInvitation({ email: "rep@example.com", role: "company", collegeName: "College", expiresInHours: 24 })).rejects.toThrow();
    await expect(store.createInvitation({ email: "rep@example.com", role: "company", collegeName: "College", companyId: randomUUID(), expiresInHours: 24 })).rejects.toMatchObject({ code: "INVITATION_COMPANY" });
    await expect(store.createInvitation({ email: "student@example.com", role: "student", collegeName: "College", expiresInHours: 24 })).rejects.toThrow();
  });
});
