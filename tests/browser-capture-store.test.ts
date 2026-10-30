import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createBrowserCaptureStore } from "../src/lib/browser-capture/store";
import { createWorkspaceStore } from "../src/lib/workspace/store";

const studentId = "10000000-0000-4000-8000-000000000001";
const otherId = "10000000-0000-4000-8000-000000000002";
const student = { userId: studentId, role: "student" as const };
const other = { userId: otherId, role: "student" as const };
const extensionOrigin = `chrome-extension://${"a".repeat(32)}`;
const otherOrigin = `chrome-extension://${"b".repeat(32)}`;
const installationId = "20000000-0000-4000-8000-000000000001";
const body = {
  captureId: "30000000-0000-4000-8000-000000000001",
  sourceUrl: "https://jobs.lever.co/acme/21b2bfe0-f6f6-4444-8000-000000000001/thanks",
  companyName: "Acme", title: "Software Engineer", description: "Build TypeScript applications with PostgreSQL and test customer workflows.",
  confirmation: "manual" as const, reviewed: true as const,
};

describe("consented browser capture persistence", () => {
  let pg: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let now: Date;
  let store: ReturnType<typeof createBrowserCaptureStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, jobs, applications, contacts_and_alumni, "college_company_Outreach" CASCADE');
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name) VALUES ($1,'student','Student','student@example.com','College'), ($2,'student','Other','other@example.com','College')", [studentId, otherId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES ($1),($2)", [studentId, otherId]);
    now = new Date("2026-10-21T10:00:00Z");
    store = createBrowserCaptureStore(db, { now: () => now });
  });
  afterAll(async () => { await pg?.close(); });
  async function paired() {
    const pairing = await store.createPairing(student, { extensionId: "a".repeat(32), label: "My browser" });
    return store.exchangePairing(extensionOrigin, { code: pairing.code, installationId });
  }

  it("stores only hashes and binds a single-use pairing code to its student and exact extension", async () => {
    const pairing = await store.createPairing(student, { extensionId: "a".repeat(32), label: "My browser" });
    await expect(store.exchangePairing(otherOrigin, { code: pairing.code, installationId })).rejects.toMatchObject({ status: 401 });
    const connection = await store.exchangePairing(extensionOrigin, { code: pairing.code, installationId });
    await expect(store.exchangePairing(extensionOrigin, { code: pairing.code, installationId })).rejects.toMatchObject({ status: 401 });
    const stored = JSON.stringify((await pg.query("SELECT * FROM app_runtime.browser_capture_devices")).rows);
    expect(stored).not.toContain(connection.token);
    expect(JSON.stringify((await pg.query("SELECT * FROM app_runtime.browser_capture_pairings")).rows)).not.toContain(pairing.code);
    const result = await store.capture(extensionOrigin, connection.token, body);
    expect((await pg.query("SELECT student_id FROM applications WHERE id=$1", [result.applicationId])).rows).toEqual([{ student_id: studentId }]);
    expect(await store.listDevices(other)).toEqual({ devices: [] });
  });

  it("rejects expired codes, expired tokens, wrong extension origins, disabled accounts and wrong-role pairing", async () => {
    await expect(store.createPairing({ ...student, role: "tpo" }, { extensionId: "a".repeat(32), label: "Browser" })).rejects.toMatchObject({ status: 403 });
    const pairing = await store.createPairing(student, { extensionId: "a".repeat(32), label: "Browser" });
    now = new Date(now.getTime() + 5 * 60_000 + 1);
    await expect(store.exchangePairing(extensionOrigin, { code: pairing.code, installationId })).rejects.toMatchObject({ status: 401 });
    const connected = await paired();
    await expect(store.capture(otherOrigin, connected.token, body)).rejects.toMatchObject({ status: 401 });
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [studentId]);
    await expect(store.capture(extensionOrigin, connected.token, body)).rejects.toMatchObject({ status: 403 });
    await pg.query("UPDATE app_runtime.account_access SET disabled=false WHERE user_id=$1", [studentId]);
    now = new Date(now.getTime() + 31 * 24 * 60 * 60_000);
    await expect(store.capture(extensionOrigin, connected.token, body)).rejects.toMatchObject({ status: 401 });
  });

  it("revokes only the current student's device and rejects capture immediately after revocation", async () => {
    const connected = await paired();
    await expect(store.revokeDevice(other, connected.device.id)).rejects.toMatchObject({ status: 404 });
    await store.revokeDevice(student, connected.device.id);
    await expect(store.capture(extensionOrigin, connected.token, body)).rejects.toMatchObject({ status: 401 });
    expect((await pg.query("SELECT * FROM applications")).rows).toHaveLength(0);
  });

  it("keeps live connections visible for revocation even after many newer revoked records", async () => {
    const connected = await paired();
    await pg.query("INSERT INTO app_runtime.browser_capture_devices(student_id,token_hash,extension_origin,installation_id,label,expires_at,revoked_at,created_at) SELECT $1,'old-token-'||i,$2,gen_random_uuid(),'Revoked browser',now()+interval '30 days',now(),now()+i*interval '1 second' FROM generate_series(1,32) i", [studentId, extensionOrigin]);
    const listed = await store.listDevices(student);
    expect(listed.devices.map((device) => device.id)).toContain(connected.device.id);
    expect(listed.devices).toHaveLength(30);
  });

  it("records one application and one history event across retries, new capture IDs and URL tracking parameters", async () => {
    const connected = await paired();
    const first = await store.capture(extensionOrigin, connected.token, body);
    const repeat = await store.capture(extensionOrigin, connected.token, body);
    const another = await store.capture(extensionOrigin, connected.token, { ...body, captureId: "30000000-0000-4000-8000-000000000002", sourceUrl: `${body.sourceUrl}?token=private&email=private%40mail.com#secret` });
    expect(repeat).toMatchObject({ ...first, duplicate: true });
    expect(another.applicationId).toBe(first.applicationId);
    expect(another.duplicate).toBe(true);
    expect((await pg.query("SELECT * FROM applications")).rows).toHaveLength(1);
    expect((await pg.query("SELECT * FROM app_runtime.application_stage_events")).rows).toHaveLength(1);
    expect((await pg.query("SELECT * FROM app_runtime.browser_capture_events")).rows).toHaveLength(1);
    expect(JSON.stringify((await pg.query("SELECT source_url FROM app_runtime.browser_capture_events")).rows)).not.toMatch(/private|secret|token/);
    await expect(store.capture(extensionOrigin, connected.token, { ...body, title: "Different role" })).rejects.toMatchObject({ status: 409 });
  });

  it("rejects a reused capture ID even when its changed details match a different existing receipt", async () => {
    const connected = await paired();
    const different = { ...body, captureId: "30000000-0000-4000-8000-000000000002", sourceUrl: "https://jobs.lever.co/acme/a-different-role", title: "Data Engineer" };
    await store.capture(extensionOrigin, connected.token, different);
    await store.capture(extensionOrigin, connected.token, body);
    await expect(store.capture(extensionOrigin, connected.token, { ...different, captureId: body.captureId })).rejects.toMatchObject({ status: 409 });
    expect((await pg.query("SELECT * FROM app_runtime.browser_capture_events")).rows).toHaveLength(2);
  });

  it("uses a real saved JD when the canonical job URL matches and never downgrades a later stage", async () => {
    const saved = await createWorkspaceStore(db).createApplication(student, { companyName: body.companyName, title: body.title, description: body.description, sourceUrl: body.sourceUrl, stage: "saved" });
    const connected = await paired();
    const captured = await store.capture(extensionOrigin, connected.token, { ...body, description: undefined });
    expect(captured.applicationId).toBe(saved.applicationId);
    expect(captured.stage).toBe("applied");
    expect((await pg.query("SELECT * FROM app_runtime.application_stage_events")).rows).toHaveLength(2);
    await createWorkspaceStore(db).updateApplication(student, saved.applicationId, { stage: "interview_scheduled" });
    await store.capture(extensionOrigin, connected.token, { ...body, captureId: "30000000-0000-4000-8000-000000000003" });
    expect((await pg.query("SELECT stage FROM applications")).rows).toEqual([{ stage: "interview_scheduled" }]);
    expect((await pg.query("SELECT * FROM app_runtime.application_stage_events")).rows).toHaveLength(3);
  });

  it("requires a real JD when no accessible role matches and never reads another student's pasted JD", async () => {
    await createWorkspaceStore(db).createApplication(other, { companyName: body.companyName, title: body.title, sourceUrl: body.sourceUrl, description: body.description, stage: "saved" });
    const connected = await paired();
    await expect(store.capture(extensionOrigin, connected.token, { ...body, description: undefined })).rejects.toMatchObject({ code: "CAPTURE_JD_REQUIRED", status: 422 });
    expect((await pg.query("SELECT * FROM applications WHERE student_id=$1", [studentId])).rows).toHaveLength(0);
  });

  it("rolls application and history writes back when the capture receipt cannot be committed", async () => {
    const connected = await paired();
    await pg.exec("ALTER TABLE app_runtime.browser_capture_events ADD CONSTRAINT test_capture_failure CHECK(false) NOT VALID");
    try {
      await expect(store.capture(extensionOrigin, connected.token, body)).rejects.toThrow();
      expect((await pg.query("SELECT * FROM applications")).rows).toHaveLength(0);
      expect((await pg.query("SELECT * FROM app_runtime.application_stage_events")).rows).toHaveLength(0);
    } finally { await pg.exec("ALTER TABLE app_runtime.browser_capture_events DROP CONSTRAINT test_capture_failure"); }
  });
});
