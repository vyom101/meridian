import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createTrackerStore } from "../src/lib/agents/tracker/store";

const studentId = "10000000-0000-4000-8000-000000000001";
const otherId = "10000000-0000-4000-8000-000000000002";
const companyId = "20000000-0000-4000-8000-000000000001";
const jobId = "30000000-0000-4000-8000-000000000001";
describe("durable PostgreSQL Gmail tracker", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createTrackerStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createTrackerStore(db);
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, jobs, applications, contacts_and_alumni, "college_company_Outreach" CASCADE');
    await pg.query("INSERT INTO users (id,role,full_name,email,college_name,gmail_oauth_refresh_token) VALUES ($1,'student','Student','college@example.com','College','encrypted'), ($2,'student','Other','other@example.com','College','encrypted-other')", [studentId, otherId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES ($1),($2)", [studentId, otherId]);
    await pg.query("INSERT INTO companies(id,name,domain) VALUES ($1,'Acme','acme.example')", [companyId]);
    await pg.query("INSERT INTO jobs(id,company_id,title,jd_raw_text,channel) VALUES($1,$2,'Developer','Build applications','direct_off_campus')", [jobId, companyId]);
    await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url) VALUES($1,'ashby','fixture','developer','https://careers.example/developer','https://careers.example/developer')", [jobId]);
    await store.registerMailbox({ studentId, emailAddress: "gmail@example.com", historyId: "10", expiresAt: new Date(Date.now() + 86400_000) });
  });
  afterAll(async () => { await pg?.close(); });

  async function event(messageId = "mail-1", stage = "oa_received", receivedAt = new Date("2030-01-01T10:00:00Z")) {
    const claim = await store.claimMailbox("gmail@example.com", "20");
    if (!claim) throw new Error("expected mailbox lease");
    return { studentId, leaseId: claim.leaseId, messageId, threadId: "thread-1", receivedAt,
      update: { student_id: studentId, company_name: "Acme", role_title: "Developer", new_stage: stage, reason: "Detected assessment via Gmail.", gmail_thread_id: "thread-1" } };
  }
  it("creates one scoped application and a durable receipt in the same transaction", async () => {
    const value = await event();
    expect(await store.apply(value)).toMatchObject({ outcome: "updated", duplicate: false });
    expect(await store.apply(value)).toMatchObject({ outcome: "updated", duplicate: true });
    const apps = await pg.query<{ student_id: string; stage: string; gmail_thread_id: string }>("SELECT student_id,stage,gmail_thread_id FROM applications");
    expect(apps.rows).toEqual([{ student_id: studentId, stage: "oa_received", gmail_thread_id: "thread-1" }]);
    const receipts = await pg.query<{ notification: string }>("SELECT notification FROM agent_runtime.gmail_receipts");
    expect(receipts.rows).toHaveLength(1);
    expect(receipts.rows[0].notification).toContain("Acme");
    const history = await pg.query("SELECT from_stage,to_stage,source,occurred_at,event_key FROM app_runtime.application_stage_events");
    expect(history.rows).toEqual([{from_stage:null,to_stage:"oa_received",source:"gmail",occurred_at:value.receivedAt,event_key:"gmail:mail-1"}]);
    const snapshot=await pg.query<{job_snapshot:{captureReason:string;description:string}}>("SELECT job_snapshot FROM app_runtime.application_workspaces");
    expect(snapshot.rows[0].job_snapshot).toMatchObject({captureReason:"application_saved",description:"Build applications"});
  });
  it("preserves stages for older, regressive, and terminal updates", async () => {
    const value = await event("new", "interview_scheduled");
    await store.apply(value);
    expect(await store.apply({ ...value, messageId: "old", receivedAt: new Date("2029-01-01"), update: { ...value.update, new_stage: "rejected" } })).toMatchObject({ outcome: "unchanged" });
    expect(await store.apply({ ...value, messageId: "regressive", receivedAt: new Date("2031-01-01"), update: { ...value.update, new_stage: "applied" } })).toMatchObject({ outcome: "unchanged" });
    await store.apply({ ...value, messageId: "offer", receivedAt: new Date("2031-01-01"), update: { ...value.update, new_stage: "offer_received" } });
    expect(await store.apply({ ...value, messageId: "later-rejection", receivedAt: new Date("2032-01-01"), update: { ...value.update, new_stage: "rejected" } })).toMatchObject({ outcome: "unchanged" });
    expect((await pg.query<{ stage: string }>("SELECT stage FROM applications")).rows[0].stage).toBe("offer_received");
    expect((await pg.query("SELECT from_stage,to_stage,source FROM app_runtime.application_stage_events ORDER BY occurred_at")).rows).toEqual([{from_stage:null,to_stage:"interview_scheduled",source:"gmail"},{from_stage:"interview_scheduled",to_stage:"offer_received",source:"gmail"}]);
  });
  it("advances the same unique application when assessment mail starts a new thread", async () => {
    const confirmation = await event("confirmation", "applied");
    await store.apply({ ...confirmation, threadId: "confirmation-thread", update: { ...confirmation.update, gmail_thread_id: "confirmation-thread" } });
    const assessment = { ...confirmation, messageId: "assessment", threadId: "assessment-thread", receivedAt: new Date("2030-01-02T10:00:00Z"), update: { ...confirmation.update, new_stage: "oa_received", gmail_thread_id: "assessment-thread" } };
    expect(await store.apply(assessment)).toMatchObject({ outcome: "updated" });
    expect((await pg.query<{ student_id: string; stage: string; gmail_thread_id: string }>("SELECT student_id,stage,gmail_thread_id FROM applications")).rows)
      .toEqual([{ student_id: studentId, stage: "oa_received", gmail_thread_id: "assessment-thread" }]);
  });
  it("records unknown or ambiguous identities for review without inventing jobs", async () => {
    const value = await event();
    expect(await store.apply({ ...value, update: { ...value.update, company_name: "Unknown" } })).toMatchObject({ outcome: "needs_review", notification: expect.stringContaining("No saved role matches") });
    await pg.query("INSERT INTO jobs(id,company_id,title,jd_raw_text) VALUES('30000000-0000-4000-8000-000000000002',$1,'Developer','duplicate role')", [companyId]);
    await pg.exec("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url) VALUES('30000000-0000-4000-8000-000000000002','ashby','fixture','developer-duplicate','https://careers.example/developer-duplicate','https://careers.example/developer-duplicate')");
    expect(await store.apply({ ...value, messageId: "ambiguous" })).toMatchObject({ outcome: "needs_review", notification: expect.stringContaining("More than one role matches") });
    expect((await pg.query("SELECT * FROM applications")).rows).toEqual([]);
    expect((await pg.query("SELECT * FROM companies")).rows).toHaveLength(1);
  });
  it("persists specific safe review explanations and preserves them on replay", async () => {
    const value=await event();
    const review={...value,update:null,review:true,reviewReason:"message_too_large"};
    const first=await store.apply(review);
    expect(first).toMatchObject({outcome:"needs_review",applicationId:null,notification:expect.stringContaining("too large")});
    expect(await store.apply(review)).toMatchObject({...first,duplicate:true});
    expect((await pg.query("SELECT notification FROM agent_runtime.gmail_receipts")).rows).toEqual([{notification:first.notification}]);
    expect((await pg.query("SELECT * FROM applications")).rows).toEqual([]);
    await expect(store.apply({...review,messageId:"injected",reviewReason:"PRIVATE PROVIDER ERROR"})).rejects.toThrow();
  });
  it("does not attach inbox events to another student's privately pasted role", async () => {
    await pg.exec("DELETE FROM app_runtime.job_sources");
    await pg.query("INSERT INTO applications(id,student_id,job_id,stage) VALUES('40000000-0000-4000-8000-000000000001',$1,$2,'saved')", [otherId, jobId]);
    expect(await store.apply(await event())).toMatchObject({ outcome: "needs_review" });
    expect((await pg.query<{ student_id: string }>("SELECT student_id FROM applications")).rows).toEqual([{ student_id: otherId }]);
  });
  it("can update the connected student's own manually tracked role", async () => {
    await pg.exec("DELETE FROM app_runtime.job_sources");
    await pg.query("INSERT INTO applications(id,student_id,job_id,stage,updated_at) VALUES('40000000-0000-4000-8000-000000000001',$1,$2,'saved','2029-01-01')", [studentId, jobId]);
    expect(await store.apply(await event())).toMatchObject({ outcome: "updated" });
    expect((await pg.query<{ student_id: string; stage: string }>("SELECT student_id,stage FROM applications")).rows).toEqual([{ student_id: studentId, stage: "oa_received" }]);
    const history=(await pg.query("SELECT from_stage,to_stage,source FROM app_runtime.application_stage_events ORDER BY recorded_at,occurred_at")).rows;
    expect(history).toEqual([{from_stage:null,to_stage:"saved",source:"legacy_baseline"},{from_stage:"saved",to_stage:"oa_received",source:"gmail"}]);
    expect((await pg.query<{job_snapshot:{captureReason:string}}>("SELECT job_snapshot FROM app_runtime.application_workspaces")).rows[0].job_snapshot.captureReason).toBe("first_workspace_open");
  });
  it("rolls back a new Gmail application, workspace and receipt if its initial history fails",async()=>{
    const value=await event();
    await pg.exec("ALTER TABLE app_runtime.application_stage_events ADD CONSTRAINT test_tracker_initial_fail CHECK (source <> 'gmail')");
    try {
      await expect(store.apply(value)).rejects.toThrow();
      expect((await pg.query("SELECT id FROM applications")).rows).toHaveLength(0);
      expect((await pg.query("SELECT application_id FROM app_runtime.application_workspaces")).rows).toHaveLength(0);
      expect((await pg.query("SELECT message_id FROM agent_runtime.gmail_receipts")).rows).toHaveLength(0);
    } finally {await pg.exec("ALTER TABLE app_runtime.application_stage_events DROP CONSTRAINT test_tracker_initial_fail");}
    expect(await store.apply(value)).toMatchObject({outcome:"updated",duplicate:false});
  });
  it("rolls back stage and receipt on history failure, then records one real transition on replay",async()=>{
    const first=await event("confirmation","applied"); await store.apply(first);
    const next={...first,messageId:"assessment",receivedAt:new Date("2030-01-02T10:00:00Z"),update:{...first.update,new_stage:"oa_received"}};
    await pg.exec("ALTER TABLE app_runtime.application_stage_events ADD CONSTRAINT test_tracker_advance_fail CHECK (to_stage <> 'oa_received')");
    try {
      await expect(store.apply(next)).rejects.toThrow();
      expect((await pg.query("SELECT stage FROM applications")).rows).toEqual([{stage:"applied"}]);
      expect((await pg.query("SELECT message_id FROM agent_runtime.gmail_receipts")).rows).toEqual([{message_id:"confirmation"}]);
    } finally {await pg.exec("ALTER TABLE app_runtime.application_stage_events DROP CONSTRAINT test_tracker_advance_fail");}
    expect(await store.apply(next)).toMatchObject({outcome:"updated",duplicate:false}); expect(await store.apply(next)).toMatchObject({duplicate:true});
    expect((await pg.query("SELECT from_stage,to_stage,event_key FROM app_runtime.application_stage_events ORDER BY occurred_at")).rows).toEqual([{from_stage:null,to_stage:"applied",event_key:"gmail:confirmation"},{from_stage:"applied",to_stage:"oa_received",event_key:"gmail:assessment"}]);
  });
  it("fences expired leases, rejects another student's update, and prevents parallel claims", async () => {
    const value = await event();
    await expect(store.claimMailbox("gmail@example.com", "21")).rejects.toMatchObject({ code: "GMAIL_BUSY" });
    await expect(store.apply({ ...value, update: { ...value.update, student_id: otherId } })).rejects.toMatchObject({ code: "FORBIDDEN_TRACKER_UPDATE" });
    await pg.exec("UPDATE agent_runtime.gmail_mailboxes SET lease_until = '2000-01-01'");
    const newClaim = await store.claimMailbox("gmail@example.com", "21");
    expect(newClaim?.leaseId).not.toBe(value.leaseId);
    await expect(store.apply(value)).rejects.toMatchObject({ code: "GMAIL_LEASE_LOST" });
    expect((await pg.query("SELECT * FROM applications")).rows).toEqual([]);
  });
  it("keeps the cursor on failed work, advances once, and ignores stale notifications", async () => {
    const value = await event();
    await store.releaseMailbox(studentId, value.leaseId);
    expect((await store.readMailbox("gmail@example.com"))?.historyId).toBe("10");
    const claim = await store.claimMailbox("gmail@example.com", "20");
    await store.finishMailbox(studentId, claim!.leaseId, "22");
    expect((await store.readMailbox("gmail@example.com"))?.historyId).toBe("22");
    expect(await store.claimMailbox("gmail@example.com", "21")).toBeNull();
  });
  it("renews a watch without dropping the cursor and requires explicit reset after history expiry", async () => {
    await store.registerMailbox({ studentId, emailAddress: "gmail@example.com", historyId: "50", expiresAt: new Date(Date.now() + 86400_000) });
    expect((await store.readMailbox("gmail@example.com"))?.historyId).toBe("10");
    const value = await event();
    await store.markResync(studentId, value.leaseId);
    await store.releaseMailbox(studentId, value.leaseId);
    await expect(store.claimMailbox("gmail@example.com", "60")).rejects.toMatchObject({ code: "GMAIL_RESYNC_REQUIRED" });
    await store.registerMailbox({ studentId, emailAddress: "gmail@example.com", historyId: "70", expiresAt: new Date(Date.now() + 86400_000) }, true);
    expect((await store.readMailbox("gmail@example.com"))?.historyId).toBe("70");
  });
});
