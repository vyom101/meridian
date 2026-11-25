import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createCampusStore } from "../src/lib/campus/store";

// Test-only fixtures: fictional colleges, companies and people.
const tpoId = "12000000-0000-4000-8000-000000000001";
const repId = "12000000-0000-4000-8000-000000000003";
const otherRepId = "12000000-0000-4000-8000-000000000004";
const studentId = "12000000-0000-4000-8000-000000000005";
const companyId = "22000000-0000-4000-8000-000000000001";
const otherCompanyId = "22000000-0000-4000-8000-000000000002";
const tpo = { userId: tpoId, role: "tpo" as const };
const rep = { userId: repId, role: "company" as const };
const otherRep = { userId: otherRepId, role: "company" as const };
const student = { userId: studentId, role: "student" as const };
const request = {
  collegeName: "assigned college", title: "Graduate Software Engineer",
  description: "Build TypeScript services with PostgreSQL alongside our platform team.", location: "Mumbai", workPolicy: "hybrid" as const,
  applicationUrl: "https://employer.example/careers/graduate", applicationInstructions: "",
  scheduledAt: "2030-11-25T04:30:00.000Z", applicationDeadline: "2030-11-20T12:30:00.000Z",
  minCgpa: 7, graduationYears: [2027], eligibilityNotes: "", note: "We can visit in the last week of November.",
};

describe("company requests for campus drives", () => {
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
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name,graduation_year,cgpa) VALUES($1,'tpo','College Officer','officer@example.com','Assigned College',null,null),($2,'company_rep','Company Rep','rep@example.com','',null,null),($3,'company_rep','Other Rep','other-rep@example.com','',null,null),($4,'student','Student','student@example.com','Assigned College',2027,8.1)", [tpoId, repId, otherRepId, studentId]);
    await pg.query("INSERT INTO companies(id,name,domain) VALUES($1,'Published Employer','employer.example'),($2,'Other Employer','other-employer.example')", [companyId, otherCompanyId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id,company_id,college_sharing) VALUES($1,null,false),($2,$5,false),($3,$6,false),($4,null,true)", [tpoId, repId, otherRepId, studentId, companyId, otherCompanyId]);
  });
  afterAll(async () => { await pg?.close(); });

  it("lists colleges using Placement, then saves a request as a hidden draft and a shared relationship", async () => {
    expect((await store.readWorkspace(rep)).colleges).toEqual([{ name: "Assigned College", hasPlacementTeam: true }]);
    const sent = await store.requestDrive(rep, request);
    expect(sent.duplicate).toBe(false);
    const { rows: [drive] } = await pg.query<{ status: string; college_name: string; source_note: string; created_by_user_id: string }>("SELECT status, college_name, source_note, created_by_user_id FROM app_runtime.campus_drives");
    expect(drive).toEqual({ status: "draft", college_name: "Assigned College", source_note: "Requested by Published Employer through Placement. Note: We can visit in the last week of November.", created_by_user_id: repId });
    expect((await pg.query('SELECT tpo_stage, notes FROM "college_company_Outreach"')).rows).toEqual([{ tpo_stage: "jd_shared", notes: "Published Employer requested a campus drive for Graduate Software Engineer." }]);
    // The placement team sees it as a request; students don't see drafts; other companies don't see it.
    expect((await store.readWorkspace(tpo)).drives).toEqual([expect.objectContaining({ title: "Graduate Software Engineer", status: "draft", requestedByCompany: true })]);
    expect((await store.readWorkspace(student)).drives).toEqual([]);
    expect((await store.readWorkspace(otherRep)).drives).toEqual([]);
    expect((await store.readWorkspace(rep)).drives).toEqual([expect.objectContaining({ status: "draft", requestedByCompany: true })]);
  });

  it("opens to students once the placement team accepts it, and reads as declined when they cancel", async () => {
    const sent = await store.requestDrive(rep, request);
    const [drive] = (await store.readWorkspace(tpo)).drives;
    const patch = { title: drive.title, description: drive.description, location: drive.location, workPolicy: drive.workPolicy, descriptionOrigin: drive.descriptionOrigin, sourceUrl: drive.sourceUrl, sourceNote: drive.sourceNote,
      applicationUrl: drive.applicationUrl, applicationInstructions: drive.applicationInstructions, scheduledAt: drive.scheduledAt, applicationDeadline: drive.applicationDeadline, timeZone: drive.timeZone,
      minCgpa: drive.minCgpa, graduationYears: drive.graduationYears, eligibilityNotes: drive.eligibilityNotes, expectedRevision: drive.revision };
    await store.updateDrive(tpo, sent.driveId, { ...patch, status: "open" });
    expect((await store.readWorkspace(student)).drives).toEqual([expect.objectContaining({ jobId: sent.jobId, status: "open", eligibility: expect.objectContaining({ eligible: true }) })]);
    const second = await store.requestDrive(rep, { ...request, title: "Data Analyst Intern" });
    const declined = (await store.readWorkspace(tpo)).drives.find((row) => row.id === second.driveId)!;
    await store.updateDrive(tpo, second.driveId, { ...patch, title: declined.title, description: declined.description, expectedRevision: declined.revision, status: "cancelled" });
    expect((await store.readWorkspace(rep)).drives.find((row) => row.id === second.driveId)).toMatchObject({ status: "cancelled", requestedByCompany: true });
    // The second request adds to the existing relationship instead of creating another.
    expect((await pg.query('SELECT count(*)::int n FROM "college_company_Outreach"')).rows[0]).toEqual({ n: 1 });
  });

  it("lists each college once and lets a company without a saved website send requests", async () => {
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name) VALUES('12000000-0000-4000-8000-000000000009','student','Second Student','second@example.com','assigned  COLLEGE')");
    await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES('12000000-0000-4000-8000-000000000009')");
    expect((await store.readWorkspace(rep)).colleges).toHaveLength(1);
    await pg.query("UPDATE companies SET domain=null WHERE id=$1", [companyId]);
    expect((await store.requestDrive(rep, request)).duplicate).toBe(false);
  });

  it("takes no student applications until the college opens the drive", async () => {
    const { createWorkspaceStore } = await import("../src/lib/workspace/store");
    const { drizzle: wrap } = await import("drizzle-orm/pglite");
    const workspace = createWorkspaceStore(wrap(pg, { schema }));
    const sent = await store.requestDrive(rep, request);
    await expect(workspace.createApplication(student, { jobId: sent.jobId, stage: "saved", appliedVia: "college_tpo" })).rejects.toMatchObject({ code: "CAMPUS_INELIGIBLE" });
    const [drive] = (await store.readWorkspace(tpo)).drives;
    await store.updateDrive(tpo, sent.driveId, { title: drive.title, description: drive.description, location: drive.location, workPolicy: drive.workPolicy, descriptionOrigin: drive.descriptionOrigin, sourceUrl: drive.sourceUrl, sourceNote: drive.sourceNote,
      applicationUrl: drive.applicationUrl, applicationInstructions: drive.applicationInstructions, scheduledAt: drive.scheduledAt, applicationDeadline: drive.applicationDeadline, timeZone: drive.timeZone,
      minCgpa: drive.minCgpa, graduationYears: drive.graduationYears, eligibilityNotes: drive.eligibilityNotes, expectedRevision: drive.revision, status: "open" });
    expect((await workspace.createApplication(student, { jobId: sent.jobId, stage: "applied", appliedVia: "college_tpo" })).stage).toBe("applied");
  });

  it("ignores a repeated request, refuses unknown colleges and non-company accounts", async () => {
    const first = await store.requestDrive(rep, request);
    expect(await store.requestDrive(rep, { ...request, collegeName: "Assigned College" })).toEqual({ driveId: first.driveId, jobId: first.jobId, duplicate: true });
    await expect(store.requestDrive(rep, { ...request, collegeName: "Made Up College" })).rejects.toMatchObject({ code: "CAMPUS_COLLEGE" });
    await expect(store.requestDrive(tpo, request)).rejects.toMatchObject({ status: 403 });
    await expect(store.requestDrive(student, request)).rejects.toMatchObject({ status: 403 });
    await expect(store.requestDrive(rep, { ...request, applicationUrl: null, applicationInstructions: "" })).rejects.toThrow();
    expect((await pg.query("SELECT count(*)::int n FROM app_runtime.campus_drives")).rows[0]).toEqual({ n: 1 });
  });
});
