import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createWorkspaceStore } from "../src/lib/workspace/store";
const studentId = "11000000-0000-4000-8000-000000000001";
const otherId = "11000000-0000-4000-8000-000000000002";
const companyId = "21000000-0000-4000-8000-000000000001";
const jobId = "31000000-0000-4000-8000-000000000001";
const driveId = "41000000-0000-4000-8000-000000000001";
const actor = { userId: studentId, role: "student" as const };

describe("campus application authorization and private history", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createWorkspaceStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createWorkspaceStore(db);
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, jobs, applications, contacts_and_alumni, "college_company_Outreach" CASCADE');
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name,graduation_year,cgpa) VALUES ($1,'student','Student','student@example.com','Assigned College',2027,8.5),($2,'student','Other','other@example.com','Other College',2027,9)", [studentId, otherId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id,college_sharing) VALUES($1,false),($2,true)", [studentId, otherId]);
    await pg.query("INSERT INTO companies(id,name,domain) VALUES($1,'Published Employer','employer.example')", [companyId]);
    await pg.query("INSERT INTO jobs(id,company_id,title,jd_raw_text,channel) VALUES($1,$2,'Graduate Developer','A supplied company job description for graduate developers.','on_campus_tpo')", [jobId, companyId]);
    await pg.query("INSERT INTO app_runtime.campus_drives(id,job_id,college_name,created_by_user_id,status,description_origin,min_cgpa,graduation_years,application_deadline) VALUES($1,$2,'Assigned College',$3,'open','provided',7.5,ARRAY[2027],now() + interval '10 days')", [driveId, jobId, studentId]);
  });
  afterAll(async () => { await pg?.close(); });

  it("lets an eligible student track their college drive without sharing private applications", async () => {
    const saved = await store.createApplication(actor, { jobId, stage: "saved" });
    expect(saved).toMatchObject({ jobId, stage: "saved" });
    const rows = await pg.query("SELECT student_id,applied_via FROM applications");
    expect(rows.rows).toEqual([{ student_id: studentId, applied_via: "college_tpo" }]);
    expect((await pg.query("SELECT college_sharing FROM app_runtime.account_access WHERE user_id=$1", [studentId])).rows).toEqual([{ college_sharing: false }]);
  });

  it("rejects a foreign college even when a public URL exists for the campus job", async () => {
    await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url) VALUES($1,'greenhouse','college','1','https://employer.example/job','https://employer.example/apply')", [jobId]);
    await expect(store.createApplication({ userId: otherId, role: "student" }, { jobId, stage: "applied" })).rejects.toMatchObject({ status: 404 });
    expect((await pg.query("SELECT * FROM applications")).rows).toHaveLength(0);
  });

  it.each(["draft", "closed", "completed", "cancelled"])("does not start tracking a %s drive", async (status) => {
    await pg.query("UPDATE app_runtime.campus_drives SET status=$1", [status]);
    await expect(store.createApplication(actor, { jobId, stage: "saved" })).rejects.toMatchObject({ status: 409 });
  });

  it("checks the deadline, known CGPA and graduation year before a new application", async () => {
    await pg.query("UPDATE app_runtime.campus_drives SET application_deadline=now() - interval '1 minute'");
    await expect(store.createApplication(actor, { jobId, stage: "applied" })).rejects.toMatchObject({ code: "CAMPUS_INELIGIBLE" });
    await pg.query("UPDATE app_runtime.campus_drives SET application_deadline=null,min_cgpa=9");
    await expect(store.createApplication(actor, { jobId, stage: "saved" })).rejects.toMatchObject({ code: "CAMPUS_INELIGIBLE" });
    await pg.query("UPDATE app_runtime.campus_drives SET min_cgpa=7");
    await pg.query("UPDATE users SET cgpa=null WHERE id=$1", [studentId]);
    await expect(store.createApplication(actor, { jobId, stage: "saved" })).rejects.toMatchObject({ code: "CAMPUS_INELIGIBLE" });
    await pg.query("UPDATE users SET cgpa=8.5,graduation_year=2028 WHERE id=$1", [studentId]);
    await expect(store.createApplication(actor, { jobId, stage: "saved" })).rejects.toMatchObject({ code: "CAMPUS_INELIGIBLE" });
    await pg.query("UPDATE users SET graduation_year=null WHERE id=$1", [studentId]);
    await expect(store.createApplication(actor, { jobId, stage: "saved" })).rejects.toMatchObject({ code: "CAMPUS_INELIGIBLE" });
  });

  it("records saved and submitted once, with the campus channel and existing history", async () => {
    const saved = await store.createApplication(actor, { jobId, stage: "saved", appliedVia: "direct_portal" });
    expect(await store.createApplication(actor, { jobId, stage: "saved" })).toEqual(saved);
    const applied = await store.createApplication(actor, { jobId, stage: "applied" });
    expect(await store.createApplication(actor, { jobId, stage: "applied" })).toEqual(applied);
    expect((await pg.query("SELECT applied_via,stage FROM applications")).rows).toEqual([{ applied_via: "college_tpo", stage: "applied" }]);
    expect((await pg.query("SELECT from_stage,to_stage,source FROM app_runtime.application_stage_events ORDER BY sequence")).rows).toEqual([
      { from_stage: null, to_stage: "saved", source: "student" }, { from_stage: "saved", to_stage: "applied", source: "student" },
    ]);
    await pg.query("UPDATE app_runtime.campus_drives SET status='closed'");
    expect(await store.createApplication(actor, { jobId, stage: "applied" })).toEqual(applied);
  });

  it("does not let a saved role bypass closing when marking it submitted", async () => {
    const saved = await store.createApplication(actor, { jobId, stage: "saved" });
    await pg.query("UPDATE app_runtime.campus_drives SET status='closed'");
    await expect(store.createApplication(actor, { jobId, stage: "applied" })).rejects.toMatchObject({ code: "CAMPUS_INELIGIBLE" });
    await expect(store.updateApplication(actor, saved.applicationId, { stage: "applied" })).rejects.toMatchObject({ code: "CAMPUS_INELIGIBLE" });
    expect((await pg.query("SELECT stage FROM applications")).rows).toEqual([{ stage: "saved" }]);
  });
});
