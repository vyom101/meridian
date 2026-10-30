import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createCampusStore } from "../src/lib/campus/store";
import { createCampusProposalService } from "../src/lib/campus/proposals";
import { interpretCampusLocally } from "../src/lib/campus/local-interpreter";

const tpoId = "12000000-0000-4000-8000-000000000001";
const otherTpoId = "12000000-0000-4000-8000-000000000002";
const repId = "12000000-0000-4000-8000-000000000003";
const otherRepId = "12000000-0000-4000-8000-000000000004";
const studentId = "12000000-0000-4000-8000-000000000005";
const companyId = "22000000-0000-4000-8000-000000000001";
const otherCompanyId = "22000000-0000-4000-8000-000000000002";
const contactId = "52000000-0000-4000-8000-000000000001";
const otherContactId = "52000000-0000-4000-8000-000000000002";
const tpo = { userId: tpoId, role: "tpo" as const };
const otherTpo = { userId: otherTpoId, role: "tpo" as const };
const rep = { userId: repId, role: "company" as const };
const otherRep = { userId: otherRepId, role: "company" as const };
const student = { userId: studentId, role: "student" as const };
const details = {
  title: "Graduate Software Engineer", description: "The employer supplied this graduate role: build TypeScript services with PostgreSQL.",
  location: "Mumbai", workPolicy: "hybrid" as const, status: "open" as const, descriptionOrigin: "provided" as const,
  sourceUrl: null, sourceNote: "Role description provided by the employer to our placement team.",
  applicationUrl: "https://employer.example/careers/graduate", applicationInstructions: "Apply through the employer page, then mark this role applied.",
  scheduledAt: "2030-11-25T04:30:00.000Z", applicationDeadline: "2030-11-20T12:30:00.000Z", timeZone: "Asia/Kolkata",
  minCgpa: 7.5, graduationYears: [2027], eligibilityNotes: "Please check the employer's additional instructions.",
};
const create = { ...details, companyId };

describe("campus management tenant boundaries", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createCampusStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createCampusStore(db);
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, jobs, applications, contacts_and_alumni, "college_company_Outreach" CASCADE');
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name,graduation_year,cgpa) VALUES($1,'tpo','College Officer','officer@example.com','Assigned College',null,null),($2,'tpo','Other Officer','other-officer@example.com','Other College',null,null),($3,'company_rep','Company Rep','rep@example.com','Assigned College',null,null),($4,'company_rep','Other Rep','other-rep@example.com','Other College',null,null),($5,'student','Private Student','student@example.com','Assigned College',2027,8.5)", [tpoId, otherTpoId, repId, otherRepId, studentId]);
    await pg.query("INSERT INTO companies(id,name,domain) VALUES($1,'Published Employer','employer.example'),($2,'Other Employer','other-employer.example')", [companyId, otherCompanyId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id,company_id,college_sharing) VALUES($1,null,false),($2,null,false),($3,$6,false),($4,$7,false),($5,null,false)", [tpoId, otherTpoId, repId, otherRepId, studentId, companyId, otherCompanyId]);
    await pg.query("INSERT INTO contacts_and_alumni(id,company_id,full_name,job_title,linkedin_url) VALUES($1,$3,'Published Recruiter','Recruiter','https://www.linkedin.com/in/published-recruiter'),($2,$4,'Other Recruiter','Recruiter','https://www.linkedin.com/in/other-recruiter')", [contactId, otherContactId, companyId, otherCompanyId]);
  });
  afterAll(async () => { await pg?.close(); });

  it("creates a campus job and operational drive for the officer's saved college", async () => {
    const result = await store.createDrive(tpo, create);
    expect(result).toMatchObject({ revision: 1 });
    expect((await pg.query("SELECT college_name,created_by_user_id,description_origin FROM app_runtime.campus_drives")).rows).toEqual([{ college_name: "Assigned College", created_by_user_id: tpoId, description_origin: "provided" }]);
    expect((await pg.query("SELECT company_id,channel,title,jd_raw_text FROM jobs")).rows).toEqual([{ company_id: companyId, channel: "on_campus_tpo", title: details.title, jd_raw_text: details.description }]);
    expect((await pg.query("SELECT * FROM applications")).rows).toHaveLength(0);
    await expect(store.createDrive(tpo, { ...create, collegeName: "Other College" })).rejects.toThrow();
  });

  it("replays a reviewed drive creation once and rejects a changed college assignment", async () => {
    const requestId = "42000000-0000-4000-8000-000000000099";
    const options = { scope: { role: "tpo" as const, collegeName: "Assigned College" }, requestId };
    const first = await store.createDrive(tpo, create, options);
    expect(await store.createDrive(tpo, create, options)).toEqual(first);
    expect((await pg.query("SELECT count(*)::int n FROM app_runtime.campus_drives")).rows).toEqual([{ n: 1 }]);
    await pg.query("UPDATE users SET college_name='Other College' WHERE id=$1", [tpoId]);
    await expect(store.createDrive(tpo, create, { ...options, requestId: "42000000-0000-4000-8000-000000000098" })).rejects.toMatchObject({ code: "CAMPUS_SCOPE_CHANGED" });
    expect((await pg.query("SELECT count(*)::int n FROM app_runtime.campus_drives")).rows).toEqual([{ n: 1 }]);
  });

  it("prepares, confirms and replays a real drive creation, then opens that drive from a second reviewed request", async () => {
    const service = createCampusProposalService({ store: () => store, readWorkspace: (actor) => store.readWorkspace(actor), interpret: async (text, role, candidates) => interpretCampusLocally(text, role, candidates), secret: "a long independent proposal signing secret for tests" });
    const scope = { role: "tpo" as const, collegeName: "Assigned College" };
    const text = "Create a drive for Published Employer; title: Graduate Engineer; description: Build Java services with our engineering team.; source note: Supplied by the employer; application url: https://careers.employer.com/jobs/graduate";
    const createReview = await service.propose(tpo, text, scope);
    expect((await pg.query("SELECT count(*)::int n FROM jobs")).rows).toEqual([{ n: 0 }]);
    expect(createReview.fields).toEqual(expect.arrayContaining([{ label: "Role title", before: "Not set", after: "Graduate Engineer" }, { label: "Drive status", before: "Not set", after: "draft" }]));
    const created = await service.confirm(tpo, createReview.token);
    expect(await service.confirm(tpo, createReview.token)).toEqual(created);
    const openReview = await service.propose(tpo, "Open the Graduate Engineer drive for Published Employer", scope);
    expect(openReview.fields).toEqual([{ label: "Drive status", before: "draft", after: "open" }]);
    await service.confirm(tpo, openReview.token);
    expect((await pg.query("SELECT status FROM app_runtime.campus_drives")).rows).toEqual([{ status: "open" }]);
  });

  it("rejects reviewed relationship changes if a representative's company assignment changed", async () => {
    const first = await store.createOutreach(tpo, { companyId, primaryContactId: null, notes: "" });
    await pg.query("UPDATE app_runtime.account_access SET company_id=$2 WHERE user_id=$1", [repId, otherCompanyId]);
    await expect(store.updateOutreach(rep, first.outreachId, { stage: "contacted", primaryContactId: null, notes: "A recorded conversation happened.", expectedUpdatedAt: first.updatedAt }, { scope: { role: "company", companyId } })).rejects.toMatchObject({ code: "CAMPUS_SCOPE_CHANGED" });
  });

  it("rejects forged roles, students, company creation and disabled accounts", async () => {
    await expect(store.createDrive({ ...student, role: "tpo" }, create)).rejects.toMatchObject({ status: 403 });
    await expect(store.createDrive(student, create)).rejects.toMatchObject({ status: 403 });
    await expect(store.createDrive(rep, create)).rejects.toMatchObject({ status: 403 });
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [tpoId]);
    await expect(store.createDrive(tpo, create)).rejects.toMatchObject({ status: 403 });
    expect((await pg.query("SELECT * FROM jobs")).rows).toHaveLength(0);
  });

  it("requires an existing shared company and valid published/provided job provenance", async () => {
    await expect(store.createDrive(tpo, { ...create, companyId: "22000000-0000-4000-8000-000000000099" })).rejects.toMatchObject({ status: 404 });
    await expect(store.createDrive(tpo, { ...create, descriptionOrigin: "published", sourceUrl: null })).rejects.toThrow();
    await expect(store.createDrive(tpo, { ...create, sourceNote: "" })).rejects.toThrow();
    await expect(store.createDrive(tpo, { ...create, applicationDeadline: "2030-12-01T00:00:00Z" })).rejects.toThrow();
    await expect(store.createDrive(tpo, { ...create, timeZone: "Mars/Olympus" })).rejects.toThrow();
  });

  it("keeps drive edits in the assigned college and detects stale revisions", async () => {
    const result = await store.createDrive(tpo, create);
    await expect(store.updateDrive(otherTpo, result.driveId, { ...details, title: "Other title", expectedRevision: 1 })).rejects.toMatchObject({ status: 404 });
    await expect(store.updateDrive(rep, result.driveId, { ...details, expectedRevision: 1 })).rejects.toMatchObject({ status: 403 });
    const changed = await store.updateDrive(tpo, result.driveId, { ...details, status: "closed", expectedRevision: 1 });
    expect(changed.revision).toBe(2);
    await expect(store.updateDrive(tpo, result.driveId, { ...details, title: "Stale title", expectedRevision: 1 })).rejects.toMatchObject({ code: "CAMPUS_CONFLICT" });
    expect((await pg.query("SELECT status,revision FROM app_runtime.campus_drives")).rows).toEqual([{ status: "closed", revision: 2 }]);
  });

  it("allows identical drive retries without rewriting dates or revisions", async () => {
    const result = await store.createDrive(tpo, create);
    const changed = await store.updateDrive(tpo, result.driveId, { ...details, status: "closed", expectedRevision: 1 });
    expect(await store.updateDrive(tpo, result.driveId, { ...details, status: "closed", expectedRevision: 1 })).toEqual(changed);
    expect((await pg.query("SELECT revision FROM app_runtime.campus_drives")).rows).toEqual([{ revision: 2 }]);
  });

  it("rejects reopening a completed drive and rolls back orphan jobs when creation fails", async () => {
    const result = await store.createDrive(tpo, create);
    const completed = await store.updateDrive(tpo, result.driveId, { ...details, status: "completed", expectedRevision: 1 });
    await expect(store.updateDrive(tpo, result.driveId, { ...details, expectedRevision: completed.revision })).rejects.toMatchObject({ code: "CAMPUS_STAGE_TRANSITION" });
    await pg.exec("ALTER TABLE app_runtime.campus_drives ADD CONSTRAINT test_no_draft CHECK (status <> 'draft')");
    try {
      await expect(store.createDrive(tpo, { ...create, status: "draft", title: "Must roll back" })).rejects.toThrow();
      expect((await pg.query("SELECT id FROM jobs WHERE title='Must roll back'")).rows).toHaveLength(0);
    } finally { await pg.exec("ALTER TABLE app_runtime.campus_drives DROP CONSTRAINT test_no_draft"); }
  });

  it("shows a private student only published drives for their saved college and their own eligibility", async () => {
    const visible = await store.createDrive(tpo, create);
    await store.createDrive(tpo, { ...create, title: "Draft role", status: "draft" });
    await store.createDrive(otherTpo, { ...create, title: "Other college role" });
    const result = await store.readWorkspace(student);
    expect(result.drives.map((drive) => drive.id)).toEqual([visible.driveId]);
    expect(result.drives[0].eligibility).toEqual({ eligible: true, reasons: [] });
    expect(result.outreach).toEqual([]);
    expect(result.contacts).toEqual([]);
    expect(result.companies).toEqual([]);
  });

  it("scopes company drive and relationship reads to the saved company grant", async () => {
    await store.createDrive(tpo, create);
    await store.createDrive(otherTpo, { ...create, companyId: otherCompanyId });
    await store.createOutreach(tpo, { companyId, primaryContactId: contactId, notes: "Known public company contact." });
    await store.createOutreach(otherTpo, { companyId: otherCompanyId, primaryContactId: otherContactId, notes: "Other college contact." });
    const result = await store.readWorkspace(rep);
    expect(result.drives.map((drive) => drive.companyId)).toEqual([companyId]);
    expect(result.outreach.map((record) => record.companyId)).toEqual([companyId]);
    expect(result.contacts.map((contact) => contact.id)).toEqual([contactId]);
    await pg.query("UPDATE app_runtime.account_access SET company_id=null WHERE user_id=$1", [repId]);
    await expect(store.readWorkspace(rep)).rejects.toMatchObject({ status: 403 });
  });

  it("validates contact company membership on relationship creation and every edit", async () => {
    await expect(store.createOutreach(tpo, { companyId, primaryContactId: otherContactId, notes: "Incorrect company contact." })).rejects.toMatchObject({ code: "CAMPUS_CONTACT" });
    const first = await store.createOutreach(tpo, { companyId, primaryContactId: contactId, notes: "Known company contact." });
    await expect(store.updateOutreach(tpo, first.outreachId, { stage: "contacted", primaryContactId: otherContactId, notes: "We recorded a phone call today.", expectedUpdatedAt: first.updatedAt })).rejects.toMatchObject({ code: "CAMPUS_CONTACT" });
    expect((await pg.query('SELECT primary_contact_id,tpo_stage FROM "college_company_Outreach"')).rows).toEqual([{ primary_contact_id: contactId, tpo_stage: "lead_discovered_in_datalake" }]);
  });

  it("prevents cross-college and cross-company outreach writes", async () => {
    const first = await store.createOutreach(tpo, { companyId, primaryContactId: contactId, notes: "Known company contact." });
    const patch = { stage: "contacted", primaryContactId: contactId, notes: "A real conversation was recorded.", expectedUpdatedAt: first.updatedAt };
    await expect(store.updateOutreach(otherTpo, first.outreachId, patch)).rejects.toMatchObject({ status: 404 });
    await expect(store.updateOutreach(otherRep, first.outreachId, patch)).rejects.toMatchObject({ status: 404 });
    await expect(store.updateOutreach(student, first.outreachId, patch)).rejects.toMatchObject({ status: 403 });
    await expect(store.createOutreach(rep, { companyId: otherCompanyId, primaryContactId: null, notes: "" })).rejects.toMatchObject({ status: 403 });
  });

  it("records an authorized company's stage and note once, without sending or creating applications", async () => {
    const first = await store.createOutreach(tpo, { companyId, primaryContactId: contactId, notes: "Shared introduction lead." });
    const patch = { stage: "contacted", primaryContactId: contactId, notes: "Recorded our call with the college placement officer.", expectedUpdatedAt: first.updatedAt };
    const updated = await store.updateOutreach(rep, first.outreachId, patch);
    expect(await store.updateOutreach(rep, first.outreachId, patch)).toEqual(updated);
    expect((await pg.query('SELECT tpo_stage,notes FROM "college_company_Outreach"')).rows).toEqual([{ tpo_stage: "contacted", notes: patch.notes }]);
    expect((await pg.query("SELECT * FROM applications")).rows).toHaveLength(0);
    expect((await store.readWorkspace(tpo)).outreach[0].stage).toBe("contacted");
  });

  it("requires a note to advance, rejects skipped/backward stages and stale edits", async () => {
    const first = await store.createOutreach(tpo, { companyId, primaryContactId: null, notes: "" });
    const patch = { stage: "contacted", primaryContactId: null, notes: "", expectedUpdatedAt: first.updatedAt };
    await expect(store.updateOutreach(tpo, first.outreachId, patch)).rejects.toMatchObject({ code: "CAMPUS_STAGE_NOTE" });
    await expect(store.updateOutreach(tpo, first.outreachId, { ...patch, stage: "drive_completed", notes: "Skipping unrecorded stages." })).rejects.toMatchObject({ code: "CAMPUS_STAGE_TRANSITION" });
    const updated = await store.updateOutreach(tpo, first.outreachId, { ...patch, notes: "Recorded a first conversation." });
    await expect(store.updateOutreach(tpo, first.outreachId, { ...patch, stage: "lead_discovered_in_datalake", notes: "Trying to regress.", expectedUpdatedAt: updated.updatedAt })).rejects.toMatchObject({ code: "CAMPUS_STAGE_TRANSITION" });
    await expect(store.updateOutreach(tpo, first.outreachId, { ...patch, notes: "A stale replacement note." })).rejects.toMatchObject({ code: "CAMPUS_CONFLICT" });
    await expect(store.updateOutreach(tpo, first.outreachId, { ...patch, stage: "jd_shared", notes: "Recorded a first conversation.", expectedUpdatedAt: updated.updatedAt })).rejects.toMatchObject({ code: "CAMPUS_STAGE_NOTE" });
  });

  it("deduplicates repeated relationship creation for a college/company", async () => {
    const body = { companyId, primaryContactId: contactId, notes: "Shared company lead." };
    const first = await store.createOutreach(tpo, body);
    expect(await store.createOutreach(tpo, body)).toEqual(first);
    expect((await pg.query('SELECT * FROM "college_company_Outreach"')).rows).toHaveLength(1);
  });
  it("reports a conflicting reviewed relationship creation instead of claiming an unsaved note was applied", async () => {
    const first = await store.createOutreach(tpo, { companyId, primaryContactId: null, notes: "Someone else created this." });
    const options = { scope: { role: "tpo" as const, collegeName: "Assigned College" } };
    await expect(store.createOutreach(tpo, { companyId, primaryContactId: null, notes: "A different reviewed note." }, options)).rejects.toMatchObject({ code: "CAMPUS_CONFLICT" });
    expect(await store.createOutreach(tpo, { companyId, primaryContactId: null, notes: "Someone else created this." }, options)).toEqual(first);
  });
});
