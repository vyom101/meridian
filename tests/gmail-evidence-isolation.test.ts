import { afterAll,beforeAll,beforeEach,describe,expect,it } from "vitest";
import { placementDatabase,placementIds as id } from "./fixtures/placement";
import { createTrackerStore } from "../src/lib/agents/tracker/store";
import { createTrackerService } from "../src/lib/agents/tracker/service";
import { createGmailSync } from "../src/lib/gmail/sync";
import { TrackerError } from "../src/lib/agents/tracker/errors";
import type { GmailMessage } from "../src/lib/gmail/client";

describe("one unsupported email cannot block Gmail history",()=>{
  let fixture:Awaited<ReturnType<typeof placementDatabase>>;
  let store:ReturnType<typeof createTrackerStore>;
  beforeAll(async()=>{fixture=await placementDatabase();store=createTrackerStore(fixture.db);});
  beforeEach(async()=>{
    await fixture.reset();
    await fixture.pg.query("UPDATE users SET gmail_oauth_refresh_token='synthetic-encrypted' WHERE id=$1",[id.student]);
    await store.registerMailbox({studentId:id.student,emailAddress:"related@example.com",historyId:"10",expiresAt:new Date(Date.now()+86_400_000)});
  });
  afterAll(async()=>fixture?.pg.close());
  function setup(failureCode?:string) {
    let classifications=0,stageCalls=0;
    const tracker=createTrackerService({store,model:{
      async classify(message){
        classifications++;
        if(failureCode)throw new TrackerError(failureCode,"Synthetic provider failure");
        return {is_recruitment_related:true,company_name:message.id==="bad-1"?"Invented":"Employer",role_title:"Frontend Developer",new_stage:"interview_scheduled",company_evidence:message.id==="bad-1"?"Invented":"Employer",role_evidence:"Frontend Developer",stage_evidence:"scheduled an interview"};
      },
      async upsert(update,handler){stageCalls++;await handler(update);},
    }});
    const sync=createGmailSync({store,tracker,decrypt:()=>"synthetic-token",client:{async open(){return {
      async profile(){return "related@example.com";},
      async history(){return {historyId:"20",messageIds:["bad-1","valid-2"]};},
      async message(messageId):Promise<GmailMessage>{return {id:messageId,threadId:messageId==="bad-1"?"aabb":"ccdd",receivedAt:new Date(messageId==="bad-1"?"2030-01-01T10:00:00Z":"2030-01-02T10:00:00Z"),labels:["INBOX"],from:"hr@employer.example",subject:"Employer Frontend Developer interview",body:"Employer has scheduled an interview for Frontend Developer."};},
    };}}});
    return {sync,counts:()=>({classifications,stageCalls})};
  }
  it("records the rejected prediction, processes the next real graph event, advances once and deduplicates replay",async()=>{
    const state=setup();
    await expect(state.sync.process({emailAddress:"related@example.com",historyId:"20"})).resolves.toBeUndefined();
    const receipts=await fixture.pg.query<{message_id:string;outcome:string;notification:string;thread_id:string}>("SELECT message_id,outcome,notification,thread_id FROM agent_runtime.gmail_receipts ORDER BY message_id");
    expect(receipts.rows).toMatchObject([{message_id:"bad-1",thread_id:"aabb",outcome:"needs_review",notification:expect.stringContaining("could not be verified")},{message_id:"valid-2",thread_id:"ccdd",outcome:"updated"}]);
    expect(JSON.stringify(receipts.rows[0])).not.toContain("Invented");
    expect((await fixture.pg.query("SELECT stage FROM applications WHERE id=$1",[id.application])).rows).toEqual([{stage:"interview_scheduled"}]);
    expect((await fixture.pg.query("SELECT event_key FROM app_runtime.application_stage_events WHERE source='gmail'")).rows).toEqual([{event_key:"gmail:valid-2"}]);
    expect((await store.readMailbox("related@example.com"))?.historyId).toBe("20");
    await state.sync.process({emailAddress:"related@example.com",historyId:"20"});
    expect(state.counts()).toEqual({classifications:2,stageCalls:1});
  });
  it("sets aside an email the AI cannot classify for review and keeps tracking the rest",async()=>{
    const state=setup("TRACKER_INVALID_OUTPUT");
    await expect(state.sync.process({emailAddress:"related@example.com",historyId:"20"})).resolves.toBeUndefined();
    const receipts=await fixture.pg.query<{message_id:string;outcome:string;notification:string}>("SELECT message_id,outcome,notification FROM agent_runtime.gmail_receipts ORDER BY message_id");
    expect(receipts.rows).toMatchObject([{message_id:"bad-1",outcome:"needs_review",notification:expect.stringContaining("Ask AI to take another look")},{message_id:"valid-2",outcome:"needs_review"}]);
    expect((await store.readMailbox("related@example.com"))?.historyId).toBe("20");
    expect(state.counts()).toEqual({classifications:2,stageCalls:0});
  });
  it.each(["TRACKER_RATE_LIMITED","TRACKER_AUTH_FAILED","FORBIDDEN_TRACKER_UPDATE"])("keeps %s failures pending instead of silently receipting them",async(code)=>{
    const state=setup(code);
    await expect(state.sync.process({emailAddress:"related@example.com",historyId:"20"})).rejects.toMatchObject({code});
    expect((await store.readMailbox("related@example.com"))?.historyId).toBe("10");
    expect((await fixture.pg.query("SELECT message_id FROM agent_runtime.gmail_receipts")).rows).toEqual([]);
    expect(state.counts()).toEqual({classifications:1,stageCalls:0});
  });
  it("does not advance past an unverified email when its review receipt fails to save",async()=>{
    await fixture.pg.exec("ALTER TABLE agent_runtime.gmail_receipts ADD CONSTRAINT test_review_save_failure CHECK(outcome<>'needs_review')");
    try {
      const state=setup();
      await expect(state.sync.process({emailAddress:"related@example.com",historyId:"20"})).rejects.toThrow();
      expect((await store.readMailbox("related@example.com"))?.historyId).toBe("10");
      expect((await fixture.pg.query("SELECT message_id FROM agent_runtime.gmail_receipts")).rows).toEqual([]);
      expect(state.counts()).toEqual({classifications:1,stageCalls:0});
    }finally {await fixture.pg.exec("ALTER TABLE agent_runtime.gmail_receipts DROP CONSTRAINT test_review_save_failure");}
  });
});
