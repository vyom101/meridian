import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createApplicationWorkspaceStore } from "../src/lib/application-workspace/store";
import { createWorkspaceStore } from "../src/lib/workspace/store";
import { appendStageEvent, ensureApplicationWorkspace } from "../src/lib/application-workspace/history";
import { profile, repositories, validModelResume } from "./fixtures/resume";

const studentId = "10000000-0000-4000-8000-000000000001", otherId = "10000000-0000-4000-8000-000000000002";
const companyId = "20000000-0000-4000-8000-000000000001", jobId = "30000000-0000-4000-8000-000000000001";
const student = { userId: studentId, role: "student" as const }, other = { userId: otherId, role: "student" as const };
let pg: PGlite, store: ReturnType<typeof createApplicationWorkspaceStore>, old: ReturnType<typeof createWorkspaceStore>, db: ReturnType<typeof drizzle<typeof schema>>;
beforeAll(async () => { pg = await PGlite.create({ extensions: { vector } }); db = drizzle(pg, { schema }); await migrate(db, { migrationsFolder: "drizzle" }); store = createApplicationWorkspaceStore(db); old = createWorkspaceStore(db); });
afterAll(async () => { await pg?.close(); });
beforeEach(async () => {
  await pg.exec('TRUNCATE users, companies, jobs, applications CASCADE');
  await pg.query("INSERT INTO users(id,role,full_name,email,college_name,github_username,static_profile_json,github_cached_repos_json) VALUES ($1,'student','Student','student@example.com','Example College','student',$3,$4),($2,'student','Other','other@example.com','Example College',null,null,null)", [studentId,otherId,JSON.stringify(profile),JSON.stringify(repositories)]);
  await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES ($1),($2)", [studentId,otherId]);
  await pg.query("INSERT INTO companies(id,name) VALUES($1,'Acme')", [companyId]);
  await pg.query("INSERT INTO jobs(id,company_id,title,jd_raw_text,channel) VALUES($1,$2,'Full Stack Developer','Build applications using React, TypeScript, PostgreSQL, and Docker.','direct_off_campus')", [jobId,companyId]);
  await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url,is_open) VALUES($1,'greenhouse','acme','1','https://acme.example/1','https://acme.example/apply/1',true)", [jobId]);
});
const patch = { revision: 1, notes: "Private discussion", deadlineAt: "2026-11-01T10:00:00+05:30", interviewAt: "2026-11-02T10:00:00+05:30", interviewTimeZone: "Asia/Kolkata", interviewUrl: "https://meet.example/a", interviewLocation: null, contacts: [{ name: "HR", email: "hr@example.com" }] };
it("captures a frozen snapshot at save and records only actual stage changes", async () => {
  const saved = await old.createApplication(student,{jobId,stage:"saved"});
  await pg.query("UPDATE jobs SET jd_raw_text='Changed JD' WHERE id=$1",[jobId]);
  const detail=await store.read(student,saved.applicationId);
  expect(detail.jobSnapshot.description).toContain("TypeScript"); expect(detail.jobSnapshot.captureReason).toBe("application_saved"); expect(detail.stageHistory).toHaveLength(1);
  await old.updateApplication(student,saved.applicationId,{stage:"applied"}); await old.updateApplication(student,saved.applicationId,{stage:"applied"});
  expect((await store.read(student,saved.applicationId)).stageHistory.map(e=>e.toStage)).toEqual(["saved","applied"]);
});
it("lazily labels old rows and blocks foreign/disabled owners", async () => {
  const id="40000000-0000-4000-8000-000000000001"; await pg.query("INSERT INTO applications(id,student_id,job_id,stage) VALUES($1,$2,$3,'applied')",[id,studentId,jobId]);
  await expect(store.read(other,id)).rejects.toMatchObject({status:404});
  const detail=await store.read(student,id); expect(detail.jobSnapshot.captureReason).toBe("first_workspace_open"); expect(detail.stageHistory[0]).toMatchObject({fromStage:null,toStage:"applied",source:"legacy_baseline"});
  await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1",[studentId]); await expect(store.read(student,id)).rejects.toMatchObject({status:403});
});
it("keeps private edits bounded, atomic, UTC and revision checked",async()=>{
  const saved=await old.createApplication(student,{jobId,stage:"saved"}); const detail=await store.patch(student,saved.applicationId,patch);
  expect(detail.revision).toBe(2); expect(detail.deadlineAt).toBe("2026-11-01T04:30:00.000Z"); expect(detail.notes).toBe(patch.notes);
  await expect(store.patch(student,saved.applicationId,{...patch,notes:"stale"})).rejects.toMatchObject({status:409});
  await expect(store.patch(student,saved.applicationId,{...patch,revision:2,studentId:otherId})).rejects.toThrow();
  await expect(store.patch(student,saved.applicationId,{...patch,revision:2,notes:"x".repeat(8001)})).rejects.toThrow();
  await expect(store.patch(student,saved.applicationId,{...patch,revision:2,interviewUrl:"javascript:alert(1)"})).rejects.toThrow();
  expect((await store.read(student,saved.applicationId)).notes).toBe(patch.notes);
});
it("saves immutable idempotent versions with frozen identity and explicit submitted selection",async()=>{
  const saved=await old.createApplication(student,{jobId,stage:"saved"}); const resume=validModelResume();
  const first=await store.saveResume(student,saved.applicationId,{resume,acknowledgeWarnings:true});
  expect(first.version.version).toBe(1); expect(first.usedResumeVersionId).toBeNull();
  expect((await store.saveResume(student,saved.applicationId,{resume,acknowledgeWarnings:true})).version.id).toBe(first.version.id);
  await expect(store.useResume(student,saved.applicationId,{versionId:first.version.id})).rejects.toMatchObject({status:409});
  await old.updateApplication(student,saved.applicationId,{stage:"applied"}); await store.useResume(student,saved.applicationId,{versionId:first.version.id});
  await pg.query("UPDATE users SET full_name='New name' WHERE id=$1",[studentId]);
  const second=await store.saveResume(student,saved.applicationId,{resume:{...resume,summary:"Student building reliable React applications."},acknowledgeWarnings:true});
  expect(second.version.version).toBe(2); expect(second.usedResumeVersionId).toBe(first.version.id); expect((await store.read(student,saved.applicationId)).resumeVersions[0].identity.fullName).toBe("Student");
  await expect(store.useResume(other,saved.applicationId,{versionId:first.version.id})).rejects.toMatchObject({status:404});
});
it("rolls back application creation if its transactional snapshot/history write fails",async()=>{
  await pg.exec("ALTER TABLE app_runtime.application_workspaces ADD CONSTRAINT test_workspace_fail CHECK (revision < 1)");
  try { await expect(old.createApplication(student,{jobId,stage:"saved"})).rejects.toThrow(); expect((await pg.query("SELECT id FROM applications")).rows).toHaveLength(0); } finally { await pg.exec("ALTER TABLE app_runtime.application_workspaces DROP CONSTRAINT test_workspace_fail"); }
});
it("rejects foreign application versions and invalid drafts without changing saved versions",async()=>{
  const own=await old.createApplication(student,{jobId,stage:"applied"}), foreign=await old.createApplication(other,{jobId,stage:"applied"});
  const resume=validModelResume(); const first=await store.saveResume(student,own.applicationId,{resume,acknowledgeWarnings:true});
  await expect(store.useResume(student,foreign.applicationId,{versionId:first.version.id})).rejects.toMatchObject({status:404});
  await expect(store.useResume(other,foreign.applicationId,{versionId:first.version.id})).rejects.toMatchObject({status:404});
  await expect(store.readResumeVersion(other,own.applicationId,first.version.id)).rejects.toMatchObject({status:404});
  await expect(store.readResumeVersion(other,foreign.applicationId,first.version.id)).rejects.toMatchObject({status:404});
  await expect(store.saveResume(student,own.applicationId,{resume:{...resume,summary:"I built AWS systems for 9000 customers."},acknowledgeWarnings:true})).rejects.toMatchObject({status:400});
  expect((await store.read(student,own.applicationId)).resumeVersions).toHaveLength(1);
});
it("requires warning acknowledgement and protects submitted selection from stale detail saves",async()=>{
  const saved=await old.createApplication(student,{jobId,stage:"applied"}); const resume=validModelResume();
  await expect(store.saveResume(student,saved.applicationId,{resume})).rejects.toMatchObject({code:"RESUME_WARNINGS_UNACKNOWLEDGED"});
  const version=await store.saveResume(student,saved.applicationId,{resume,acknowledgeWarnings:true});
  await store.useResume(student,saved.applicationId,{versionId:version.version.id});
  await expect(store.patch(student,saved.applicationId,patch)).rejects.toMatchObject({status:409});
  expect((await store.read(student,saved.applicationId)).usedResumeVersionId).toBe(version.version.id);
});
it("records original event time, deduplicates replay keys, and rolls back actual stage failures",async()=>{
  const saved=await old.createApplication(student,{jobId,stage:"saved"});
  const event={applicationId:saved.applicationId,fromStage:"saved" as const,toStage:"applied" as const,source:"gmail",reason:"Received confirmation",occurredAt:new Date("2026-10-01T10:00:00Z"),eventKey:"message-1"};
  await db.transaction(async tx=>{await appendStageEvent(tx,event);await appendStageEvent(tx,event);await appendStageEvent(tx,{...event,fromStage:"applied"});});
  const events=(await store.read(student,saved.applicationId)).stageHistory.filter(e=>e.source==="gmail"); expect(events).toHaveLength(1); expect(events[0].occurredAt).toBe("2026-10-01T10:00:00.000Z"); expect(events[0].recordedAt).not.toBe(events[0].occurredAt);
  await pg.exec("ALTER TABLE app_runtime.application_stage_events ADD CONSTRAINT test_event_fail CHECK (to_stage <> 'interview_scheduled')");
  try {await expect(old.updateApplication(student,saved.applicationId,{stage:"interview_scheduled"})).rejects.toThrow(); expect((await store.read(student,saved.applicationId)).stage).toBe("saved");} finally {await pg.exec("ALTER TABLE app_runtime.application_stage_events DROP CONSTRAINT test_event_fail");}
});
it("captures an initial Gmail stage with its real source and original time exactly once",async()=>{
 const id="40000000-0000-4000-8000-000000000001"; await pg.query("INSERT INTO applications(id,student_id,job_id,stage,last_stage_update_reason) VALUES($1,$2,$3,'oa_received','Assessment received')",[id,studentId,jobId]);
 await db.transaction(async tx=>{
   await ensureApplicationWorkspace(tx,studentId,id,"application_saved",{source:"gmail",occurredAt:new Date("2026-10-01T10:00:00Z"),eventKey:"initial-email"});
   await appendStageEvent(tx,{applicationId:id,fromStage:null,toStage:"oa_received",source:"gmail",reason:"Assessment received",occurredAt:new Date("2026-10-01T10:00:00Z"),eventKey:"initial-email"});
 });
 const detail=await store.read(student,id); expect(detail.stageHistory).toHaveLength(1); expect(detail.stageHistory[0]).toMatchObject({source:"gmail",fromStage:null,toStage:"oa_received",occurredAt:"2026-10-01T10:00:00.000Z"});
});
it("keeps a lazy baseline before the first transition even when timestamps and UUID order disagree",async()=>{
 const id="40000000-0000-4000-8000-000000000001"; await pg.query("INSERT INTO applications(id,student_id,job_id,stage) VALUES($1,$2,$3,'saved')",[id,studentId,jobId]);
 await old.updateApplication(student,id,{stage:"applied"});
 await pg.query("UPDATE app_runtime.application_stage_events SET id=CASE WHEN from_stage IS NULL THEN 'ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid ELSE '00000000-0000-4000-8000-000000000001'::uuid END,recorded_at='2026-01-01T00:00:00Z' WHERE application_id=$1",[id]);
 expect((await store.read(student,id)).stageHistory.map(e=>e.toStage)).toEqual(["saved","applied"]);
});
