import { afterAll,beforeAll,beforeEach,describe,expect,it } from "vitest";
import { placementDatabase,placementIds as id } from "./fixtures/placement";
import { createTrackerStore } from "../src/lib/agents/tracker/store";
import { createGmailResolutionStore } from "../src/lib/gmail/resolution-store";
import { createGmailConnectionStore } from "../src/lib/gmail/connection-store";

const base={messageId:"flagged",confirmed:true};
const announcement={...base,choice:"announcement"};
const linked={...base,choice:"application",applicationId:id.application,stage:"interview_scheduled",expectedStage:"oa_received",expectedUpdatedAt:"2026-10-01T12:00:00.000Z"};
describe("student input resolves flagged email receipts",()=>{
  let f:Awaited<ReturnType<typeof placementDatabase>>;
  let store:ReturnType<typeof createGmailResolutionStore>;
  let tracker:ReturnType<typeof createTrackerStore>;
  beforeAll(async()=>{f=await placementDatabase();store=createGmailResolutionStore(f.db);tracker=createTrackerStore(f.db);});
  beforeEach(async()=>{
    await f.reset();await f.pg.query("UPDATE users SET gmail_oauth_refresh_token='synthetic' WHERE id=$1",[id.student]);
    await tracker.registerMailbox({studentId:id.student,emailAddress:"related@example.com",historyId:"10",expiresAt:new Date(Date.now()+86_400_000)});
    const lease=await tracker.claimMailbox("related@example.com","20");
    await tracker.apply({studentId:id.student,leaseId:lease!.leaseId,messageId:base.messageId,threadId:"aabb",receivedAt:new Date("2026-10-02"),update:null,review:true});
    await tracker.releaseMailbox(id.student,lease!.leaseId);
  });
  afterAll(async()=>f?.pg.close());
  const receipt=async()=>(await f.pg.query<{outcome:string;notification:string;application_id:string|null}>("SELECT outcome,notification,application_id FROM agent_runtime.gmail_receipts WHERE student_id=$1 AND message_id=$2",[id.student,base.messageId])).rows[0];

  it("marks an announcement reviewed without changing any application or cursor",async()=>{
    expect(await store.resolve(id.student,announcement)).toMatchObject({outcome:"resolved",duplicate:false,applicationId:null});
    expect(await receipt()).toMatchObject({outcome:"resolved",notification:expect.stringContaining("Reviewed by you:")});
    expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1",[id.application])).rows[0]).toEqual({stage:"oa_received"});
    expect((await tracker.readMailbox("related@example.com"))?.historyId).toBe("10");
    const status=await createGmailConnectionStore(f.db).status(id.student);
    expect(status.recentEvents).toContainEqual(expect.objectContaining({messageId:base.messageId,outcome:"resolved"}));
  });
  it("links an owned application, records a human stage event and deduplicates a replay",async()=>{
    expect(await store.resolve(id.student,{...linked,note:"I completed the assessment and have an interview."})).toMatchObject({outcome:"resolved",applicationId:id.application,duplicate:false});
    expect((await f.pg.query("SELECT stage,gmail_thread_id FROM applications WHERE id=$1",[id.application])).rows[0]).toEqual({stage:"interview_scheduled",gmail_thread_id:"aabb"});
    expect((await f.pg.query("SELECT source,to_stage FROM app_runtime.application_stage_events WHERE source='student'")).rows).toEqual([{source:"student",to_stage:"interview_scheduled"}]);
    expect((await receipt()).notification).toContain("I completed the assessment");
    expect(await store.resolve(id.student,linked)).toMatchObject({duplicate:true});
    expect((await f.pg.query("SELECT source FROM app_runtime.application_stage_events WHERE source='student'")).rows).toHaveLength(1);
  });
  it("can link the email without claiming a new stage or altering the application timestamp",async()=>{
    await store.resolve(id.student,{...linked,stage:null});
    expect((await f.pg.query("SELECT stage,updated_at FROM applications WHERE id=$1",[id.application])).rows[0]).toEqual({stage:"oa_received",updated_at:new Date(linked.expectedUpdatedAt)});
    expect((await f.pg.query("SELECT id FROM app_runtime.application_stage_events WHERE source='student'")).rows).toHaveLength(0);
  });
  it("supports review after disconnect because no mailbox or AI read is necessary",async()=>{
    await createGmailConnectionStore(f.db).disconnect(id.student);
    expect(await store.resolve(id.student,announcement)).toMatchObject({outcome:"resolved"});
  });
  it("rejects another student's receipt and application",async()=>{
    await expect(store.resolve(id.foreign,announcement)).rejects.toMatchObject({code:"GMAIL_REVIEW_NOT_FOUND"});
    const other=(await f.pg.query<{id:string}>("SELECT id FROM applications WHERE student_id=$1",[id.foreign])).rows[0].id;
    await expect(store.resolve(id.student,{...linked,applicationId:other})).rejects.toMatchObject({status:404});
    expect((await receipt()).outcome).toBe("needs_review");
  });
  it("rejects stale choices rather than overwriting a newer stage",async()=>{
    await f.pg.query("UPDATE applications SET stage='offer_received',updated_at=now() WHERE id=$1",[id.application]);
    await expect(store.resolve(id.student,linked)).rejects.toMatchObject({status:409});
    expect((await receipt()).outcome).toBe("needs_review");
  });
  it("retains newer conversation mappings",async()=>{
    await f.pg.query("UPDATE applications SET gmail_thread_id='newer-thread' WHERE id=$1",[id.application]);
    await store.resolve(id.student,{...linked,stage:null});
    expect((await f.pg.query("SELECT gmail_thread_id FROM applications WHERE id=$1",[id.application])).rows[0]).toEqual({gmail_thread_id:"newer-thread"});
  });
  it("refuses to attach a conversation already linked to another owned application",async()=>{
    await f.pg.query("INSERT INTO applications (id,student_id,job_id,stage,gmail_thread_id) VALUES(gen_random_uuid(),$1,$2,'applied','aabb')",[id.student,id.otherJob]);
    await expect(store.resolve(id.student,{...linked,stage:null})).rejects.toMatchObject({code:"GMAIL_RESOLUTION_THREAD_CONFLICT",status:409});
    expect((await receipt()).outcome).toBe("needs_review");
  });
  it("preserves campus eligibility checks when a saved application is marked submitted",async()=>{
    await f.pg.query("UPDATE jobs SET channel='on_campus_tpo' WHERE id=$1",[id.job]);
    await f.pg.query("UPDATE applications SET stage='saved' WHERE id=$1",[id.application]);
    await expect(store.resolve(id.student,{...linked,expectedStage:"saved",stage:"applied"})).rejects.toMatchObject({code:"JOB_NOT_FOUND",status:404});
    expect((await receipt()).outcome).toBe("needs_review");
    expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1",[id.application])).rows[0]).toEqual({stage:"saved"});
  });
  it("keeps a receipt and application unchanged when the history write fails",async()=>{
    await f.pg.exec("ALTER TABLE app_runtime.application_stage_events ADD CONSTRAINT test_manual_email_history CHECK(source<>'student')");
    try{
      await expect(store.resolve(id.student,linked)).rejects.toThrow();
      expect((await receipt()).outcome).toBe("needs_review");
      expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1",[id.application])).rows[0]).toEqual({stage:"oa_received"});
    }finally{await f.pg.exec("ALTER TABLE app_runtime.application_stage_events DROP CONSTRAINT test_manual_email_history");}
  });
  it("rolls back the manual stage and its history if saving the resolution receipt fails",async()=>{
    await f.pg.exec("ALTER TABLE agent_runtime.gmail_receipts ADD CONSTRAINT test_resolution_receipt CHECK(outcome<>'resolved')");
    try{
      await expect(store.resolve(id.student,linked)).rejects.toThrow();
      expect((await receipt()).outcome).toBe("needs_review");
      expect((await f.pg.query("SELECT stage,gmail_thread_id FROM applications WHERE id=$1",[id.application])).rows[0]).toEqual({stage:"oa_received",gmail_thread_id:null});
      expect((await f.pg.query("SELECT id FROM app_runtime.application_stage_events WHERE source='student'")).rows).toHaveLength(0);
    }finally{await f.pg.exec("ALTER TABLE agent_runtime.gmail_receipts DROP CONSTRAINT test_resolution_receipt");}
  });
  it("requires an explicit choice and confirmation, bounded notes and an active student account",async()=>{
    await expect(store.resolve(id.student,{...announcement,confirmed:false})).rejects.toThrow();
    await expect(store.resolve(id.student,{...announcement,note:"x".repeat(501)})).rejects.toThrow();
    await expect(store.resolve(id.student,{...announcement,studentId:id.foreign})).rejects.toThrow();
    await f.pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1",[id.student]);
    await expect(store.resolve(id.student,announcement)).rejects.toMatchObject({status:403});
  });
  it("does not race a leased AI review or polling worker",async()=>{
    await tracker.claimMailbox("related@example.com","20");
    await expect(store.resolve(id.student,announcement)).rejects.toMatchObject({code:"GMAIL_BUSY"});
    expect((await receipt()).outcome).toBe("needs_review");
  });
});
