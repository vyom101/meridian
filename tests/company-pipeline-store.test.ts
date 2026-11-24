import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createCompanyJobsStore } from "../src/lib/company-jobs/store";
import { createCompanyPipelineStore } from "../src/lib/company-pipeline/store";
import { createWorkspaceStore } from "../src/lib/workspace/store";
import { createDashboardStore } from "../src/lib/dashboard/store";

// Test-only fixtures: fictional companies, people and example domains.
const companyId = "21000000-0000-4000-8000-000000000001";
const otherCompanyId = "21000000-0000-4000-8000-000000000002";
const rep = { userId: "11000000-0000-4000-8000-000000000001", role: "company" as const };
const other = { userId: "11000000-0000-4000-8000-000000000002", role: "company" as const };
const student = { userId: "11000000-0000-4000-8000-000000000003", role: "student" as const };
const posting = { title: "Graduate Backend Engineer", description: "Build reliable TypeScript and PostgreSQL services with our engineering team.", location: "Mumbai", workPolicy: "hybrid" as const, applyUrl: "https://careers.acme.com/jobs/graduate", isOpen: true };

describe("recruiter hiring decisions", () => {
  let pg: PGlite;
  let jobs: ReturnType<typeof createCompanyJobsStore>;
  let pipeline: ReturnType<typeof createCompanyPipelineStore>;
  let workspace: ReturnType<typeof createWorkspaceStore>;
  let dashboard: ReturnType<typeof createDashboardStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    jobs = createCompanyJobsStore(db); pipeline = createCompanyPipelineStore(db); workspace = createWorkspaceStore(db); dashboard = createDashboardStore(db);
  });
  beforeEach(async () => {
    await pg.exec("TRUNCATE users, companies, jobs, applications, app_runtime.job_feed_boards CASCADE");
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name) VALUES($1,'company_rep','Rep','rep@example.test','College'),($2,'company_rep','Other','other@example.test','College'),($3,'student','Asha Student','student@example.test','College')", [rep.userId, other.userId, student.userId]);
    await pg.query("INSERT INTO companies(id,name,domain) VALUES($1,'Acme','acme.com'),($2,'Other','other.com')", [companyId, otherCompanyId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id,company_id) VALUES($1,$4),($2,$5),($3,null)", [rep.userId, other.userId, student.userId, companyId, otherCompanyId]);
  });
  afterAll(async () => { await pg?.close(); });

  async function applied() {
    const job = await jobs.create(rep, posting);
    const application = await workspace.createApplication(student, { jobId: job.id, stage: "applied", appliedVia: "direct_portal" });
    return application.applicationId;
  }

  it("moves its own applicant to interview, records it as the company's decision and shows the student the note", async () => {
    const id = await applied();
    expect(await pipeline.decide(rep, id, { stage: "interview_scheduled", note: "Expect a calendar invite this week." })).toEqual({ applicationId: id, stage: "interview_scheduled", changed: true });
    const { rows: [saved] } = await pg.query<{ stage: string; last_stage_update_reason: string }>("SELECT stage, last_stage_update_reason FROM applications WHERE id=$1", [id]);
    expect(saved).toEqual({ stage: "interview_scheduled", last_stage_update_reason: "Acme invited you to interview. Note: Expect a calendar invite this week." });
    const { rows: events } = await pg.query<{ from_stage: string; to_stage: string; source: string }>("SELECT from_stage, to_stage, source FROM app_runtime.application_stage_events WHERE application_id=$1 ORDER BY sequence", [id]);
    expect(events.at(-1)).toEqual({ from_stage: "applied", to_stage: "interview_scheduled", source: "company" });
    // The student's own dashboard carries the decision, and the brief leads with it.
    const snapshot = await dashboard.load({ userId: student.userId }, "student");
    expect(snapshot.applications.find((row) => row.id === id)).toMatchObject({ stage: "interview_scheduled" });
    expect(snapshot.digest?.items[0]).toMatchObject({ kind: "interview", title: "Acme invited you to interview", href: `/dashboard/student/applications/${id}` });
    expect(snapshot.digest?.items[0].detail).toContain('"Expect a calendar invite this week."');
  });

  it("does nothing when the stage is unchanged, and allows an offer or a rejection later", async () => {
    const id = await applied();
    await pipeline.decide(rep, id, { stage: "oa_received" });
    expect((await pipeline.decide(rep, id, { stage: "oa_received" })).changed).toBe(false);
    expect((await pipeline.decide(rep, id, { stage: "offer_received" })).stage).toBe("offer_received");
    const { rows } = await pg.query("SELECT to_stage FROM app_runtime.application_stage_events WHERE application_id=$1 AND source='company' ORDER BY sequence", [id]);
    expect(rows).toEqual([{ to_stage: "oa_received" }, { to_stage: "offer_received" }]);
  });

  it("refuses other companies, students, disabled accounts, saved roles and unsupported stages", async () => {
    const id = await applied();
    await expect(pipeline.decide(other, id, { stage: "rejected" })).rejects.toMatchObject({ status: 404 });
    await expect(pipeline.decide(student, id, { stage: "offer_received" })).rejects.toMatchObject({ status: 403 });
    await expect(pipeline.decide(rep, id, { stage: "saved" })).rejects.toThrow();
    await expect(pipeline.decide(rep, id, { stage: "applied" })).rejects.toThrow();
    await expect(pipeline.decide(rep, id, { stage: "rejected", note: "x".repeat(301) })).rejects.toThrow();
    // A role the student only saved isn't an application the company can act on.
    await pg.query("UPDATE applications SET stage='saved' WHERE id=$1", [id]);
    await expect(pipeline.decide(rep, id, { stage: "interview_scheduled" })).rejects.toMatchObject({ status: 404 });
    await pg.query("UPDATE applications SET stage='applied' WHERE id=$1", [id]);
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [rep.userId]);
    await expect(pipeline.decide(rep, id, { stage: "interview_scheduled" })).rejects.toMatchObject({ status: 403 });
    const { rows: [unchanged] } = await pg.query<{ stage: string }>("SELECT stage FROM applications WHERE id=$1", [id]);
    expect(unchanged.stage).toBe("applied");
  });
});
