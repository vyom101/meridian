import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { placementDatabase, placementIds as id } from "./fixtures/placement";
import { createTrackerStore } from "../src/lib/agents/tracker/store";
import { createGmailReviewStore } from "../src/lib/gmail/review-store";
import { createGmailReviewService, type GmailReviewModel } from "../src/lib/gmail/review";
import type { GmailClient, GmailMessage } from "../src/lib/gmail/client";
import { TrackerError } from "../src/lib/agents/tracker/errors";

const message: GmailMessage = { id: "review-1", threadId: "aabb", receivedAt: new Date("2030-01-01T10:00:00Z"), labels: ["INBOX"], subject: "Employer Frontend Developer interview", from: "hr@employer.example", body: "We invite you to an interview for the Frontend Developer role at Employer. Your interview is scheduled for Monday." };
const decision = { action: "update", application_id: id.application, new_stage: "interview_scheduled", company_evidence: "Employer", role_evidence: "Frontend Developer", stage_evidence: "Your interview is scheduled for Monday.", personal_evidence: "We invite you to an interview", reason: "insufficient_evidence" };

describe("AI review of flagged Gmail messages", () => {
  let f: Awaited<ReturnType<typeof placementDatabase>>;
  let tracker: ReturnType<typeof createTrackerStore>;
  let store: ReturnType<typeof createGmailReviewStore>;
  beforeAll(async () => { f = await placementDatabase(); tracker = createTrackerStore(f.db); store = createGmailReviewStore(f.db); });
  beforeEach(async () => {
    await f.reset();
    await f.pg.query("UPDATE users SET gmail_oauth_refresh_token='synthetic-encrypted' WHERE id=$1", [id.student]);
    await tracker.registerMailbox({ studentId: id.student, emailAddress: "related@example.com", historyId: "10", expiresAt: new Date(Date.now() + 86_400_000) });
    const lease = await tracker.claimMailbox("related@example.com", "20");
    await tracker.apply({ studentId: id.student, leaseId: lease!.leaseId, messageId: message.id, threadId: message.threadId, receivedAt: message.receivedAt, update: null, review: true, reviewReason: "unsupported_evidence" });
    await tracker.releaseMailbox(id.student, lease!.leaseId);
  });
  afterAll(async () => f?.pg.close());

  function setup(output: unknown = decision, email: GmailMessage | null = message) {
    const classify = vi.fn<GmailReviewModel["review"]>(async () => output);
    const open = vi.fn(async () => ({ profile: async () => "related@example.com", message: vi.fn<Awaited<ReturnType<GmailClient["open"]>>["message"]>(async () => email) }));
    const review = createGmailReviewService({ store, client: { open }, decrypt: () => "synthetic-token", model: { review: classify } });
    return { review, classify, open };
  }
  const receipts = () => f.pg.query<{ outcome: string; notification: string; received_at: Date }>("SELECT outcome,notification,received_at FROM agent_runtime.gmail_receipts WHERE student_id=$1", [id.student]);

  it("replaces one flagged receipt atomically, preserves event time/cursor, and does not classify resolved mail twice", async () => {
    const s = setup();
    expect(await s.review.run(id.student, [message.id])).toMatchObject({ reviewed: 1, updated: 1, needsInput: 0 });
    expect((await receipts()).rows).toEqual([expect.objectContaining({ outcome: "updated", received_at: message.receivedAt, notification: expect.stringContaining("AI review:") })]);
    expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1", [id.application])).rows).toEqual([{ stage: "interview_scheduled" }]);
    expect((await f.pg.query("SELECT occurred_at,event_key FROM app_runtime.application_stage_events WHERE source='gmail'")).rows).toEqual([{ occurred_at: message.receivedAt, event_key: `gmail:${message.id}` }]);
    expect((await tracker.readMailbox("related@example.com"))?.historyId).toBe("10");
    await expect(s.review.run(id.student, [message.id])).rejects.toMatchObject({ code: "GMAIL_REVIEW_NOT_FOUND" });
    expect(s.classify).toHaveBeenCalledTimes(1);
  });
  it("passes only this student's bounded company/role context to the model", async () => {
    const s = setup(); await s.review.run(id.student, [message.id]);
    expect(s.classify.mock.calls[0]).toEqual([expect.objectContaining({ message: expect.objectContaining({ id: message.id }), applications: [expect.objectContaining({ id: id.application, companyName: "Employer", roleTitle: "Frontend Developer" })] })]);
    expect(JSON.stringify(s.classify.mock.calls)).not.toMatch(/PRIVATE EXPERIENCE|Foreign Applicant|github_cached|encrypted|related@example.com/);
  });
  it("uses a unique saved thread for an omitted role, without inventing role evidence", async () => {
    await f.pg.query("UPDATE applications SET gmail_thread_id=$1 WHERE id=$2", [message.threadId, id.application]);
    const email = { ...message, subject: "Employer interview", body: "Your interview at Employer is scheduled for Monday." };
    const s = setup({ ...decision, role_evidence: null, personal_evidence: "Your interview", stage_evidence: "Your interview at Employer is scheduled for Monday." }, email);
    expect(await s.review.run(id.student, [message.id])).toMatchObject({ updated: 1 });
  });
  it.each([
    { ...decision, role_evidence: null },
    { ...decision, company_evidence: "Invented Employer" },
    { ...decision, application_id: "53000000-0000-4000-8000-000000000099" },
    { ...decision, new_stage: "offer_received" },
    { ...decision, personal_evidence: "not actually in email" },
  ])("retains an evidence-rejected decision for user input", async (output) => {
    const s = setup(output); expect(await s.review.run(id.student, [message.id])).toMatchObject({ updated: 0, needsInput: 1 });
    expect((await receipts()).rows[0]).toMatchObject({ outcome: "needs_review", notification: expect.stringContaining("AI review:") });
    expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1", [id.application])).rows[0]).toEqual({ stage: "oa_received" });
  });
  it("explains a hiring announcement without pretending that the student applied", async () => {
    const s = setup({ ...decision, action: "needs_input", application_id: null, new_stage: null, reason: "announcement_only" }, { ...message, body: "Dear Students, Employer is coming to hire Frontend Developer candidates. Register by Friday." });
    expect(await s.review.run(id.student, [message.id])).toMatchObject({ needsInput: 1 });
    expect((await receipts()).rows[0].notification).toContain("announcement");
  });
  it("rejects a forced update of a generic announcement even with literal quotes", async () => {
    const email = { ...message, body: "Employer Frontend Developer interview. Students can register for an interview." };
    const s = setup({ ...decision, stage_evidence: "interview", personal_evidence: "Students can register" }, email);
    expect(await s.review.run(id.student, [message.id])).toMatchObject({ updated: 0, needsInput: 1 });
  });
  it("can dismiss unrelated mail and reports why without saving its contents", async () => {
    const s = setup({ ...decision, action: "ignore", application_id: null, new_stage: null, reason: "not_recruitment" });
    expect(await s.review.run(id.student, [message.id])).toMatchObject({ ignored: 1, updated: 0 });
    expect((await receipts()).rows[0]).toMatchObject({ outcome: "ignored", notification: expect.stringContaining("AI review:") });
    expect(JSON.stringify((await receipts()).rows)).not.toContain(message.body);
  });
  it("will not overwrite a newer manual stage with an older reviewed email", async () => {
    await f.pg.query("UPDATE applications SET stage='offer_received',updated_at='2031-01-01' WHERE id=$1", [id.application]);
    expect(await setup().review.run(id.student, [message.id])).toMatchObject({ unchanged: 1, updated: 0 });
    expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1", [id.application])).rows[0]).toEqual({ stage: "offer_received" });
  });
  it("preserves review receipts on provider failure and releases the mailbox", async () => {
    const s = setup(); s.classify.mockRejectedValueOnce(new TrackerError("TRACKER_RATE_LIMITED", "Synthetic rate limit"));
    await expect(s.review.run(id.student, [message.id])).rejects.toMatchObject({ code: "TRACKER_RATE_LIMITED" });
    expect((await receipts()).rows[0].outcome).toBe("needs_review");
    expect((await tracker.readMailbox("related@example.com"))?.leaseId).toBeNull();
  });
  it("rejects another student's receipt, oversized batches and repeats before opening Gmail", async () => {
    const s = setup();
    await expect(s.review.run(id.saver, [message.id])).rejects.toThrow();
    await expect(s.review.run(id.student, ["1", "2", "3", "4"])).rejects.toThrow();
    await expect(s.review.run(id.student, [message.id, message.id])).rejects.toThrow();
    expect(s.open).not.toHaveBeenCalled();
  });
  it("retains flagged mail if the message disappeared or its identity changed", async () => {
    const s = setup(decision, null); expect(await s.review.run(id.student, [message.id])).toMatchObject({ needsInput: 1 });
    expect(s.classify).not.toHaveBeenCalled();
  });
  it("does not commit after disconnect", async () => {
    const s = setup();
    s.classify.mockImplementationOnce(async () => { await f.pg.exec("DELETE FROM agent_runtime.gmail_mailboxes"); return decision; });
    await expect(s.review.run(id.student, [message.id])).rejects.toMatchObject({ code: "GMAIL_LEASE_LOST" });
    expect((await receipts()).rows[0].outcome).toBe("needs_review");
  });
  it("rolls back the receipt and stage when the history write fails", async () => {
    await f.pg.exec("ALTER TABLE app_runtime.application_stage_events ADD CONSTRAINT test_ai_review_history CHECK(source<>'gmail')");
    try {
      await expect(setup().review.run(id.student, [message.id])).rejects.toThrow();
      expect((await receipts()).rows[0]).toMatchObject({outcome:"needs_review",notification:expect.not.stringContaining("AI review:")});
      expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1",[id.application])).rows[0]).toEqual({stage:"oa_received"});
    } finally {await f.pg.exec("ALTER TABLE app_runtime.application_stage_events DROP CONSTRAINT test_ai_review_history");}
  });
  it("shares the existing persistent throttle and mailbox lease with polling", async () => {
    const lease=await tracker.claimMailbox("related@example.com","20");
    const s=setup(); await expect(s.review.run(id.student,[message.id])).rejects.toMatchObject({code:"GMAIL_BUSY"});
    await tracker.releaseMailbox(id.student,lease!.leaseId);
    expect(s.open).not.toHaveBeenCalled();
    // The polling interval alone no longer blocks a review of a few listed emails.
    await f.pg.exec("UPDATE agent_runtime.gmail_mailboxes SET next_poll_at=now()+interval '1 minute'");
    await s.review.run(id.student,[message.id]);
    expect(s.open).toHaveBeenCalled();
  });
  it("never treats an earlier quoted offer as the current message stage",async()=>{
    const email={...message,body:"Please confirm availability.\nOn 12 October Recruiter wrote:\nWe offer you a job offer as Frontend Developer at Employer."};
    const s=setup({...decision,new_stage:"offer_received",stage_evidence:"job offer",personal_evidence:"We offer you"},email);
    expect(await s.review.run(id.student,[message.id])).toMatchObject({updated:0,needsInput:1});
  });
  it("cannot replace another student's application by returning its real ID",async()=>{
    const other=(await f.pg.query<{id:string}>("SELECT id FROM applications WHERE student_id=$1",[id.foreign])).rows[0].id;
    expect(await setup({...decision,application_id:other}).review.run(id.student,[message.id])).toMatchObject({updated:0,needsInput:1});
    expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1",[other])).rows[0]).toEqual({stage:"applied"});
  });
  it("does not send emails to AI when the connected mailbox identity changes",async()=>{
    const s=setup();s.open.mockResolvedValueOnce({profile:async()=>"wrong@example.com",message:vi.fn(async()=>message)});
    await expect(s.review.run(id.student,[message.id])).rejects.toMatchObject({code:"GMAIL_ACCOUNT_CHANGED"});
    expect(s.classify).not.toHaveBeenCalled();expect((await receipts()).rows[0].outcome).toBe("needs_review");
  });
  it("requires a unique application when two saved records have the same identity",async()=>{
    await f.pg.query("INSERT INTO applications (id,student_id,job_id,stage) VALUES (gen_random_uuid(),$1,$2,'applied')",[id.student,id.job]);
    expect(await setup().review.run(id.student,[message.id])).toMatchObject({updated:0,needsInput:1});
    expect((await receipts()).rows[0].notification).toContain("More than one application");
  });
  it("records outcomes for a bounded mixed batch and preserves the future-only cursor",async()=>{
    const lease=await tracker.claimMailbox("related@example.com","20");
    for(const messageId of ["review-2","review-3"]){await tracker.apply({studentId:id.student,leaseId:lease!.leaseId,messageId,threadId:messageId,receivedAt:message.receivedAt,update:null,review:true});}
    await tracker.releaseMailbox(id.student,lease!.leaseId);
    const s=setup();s.open.mockResolvedValueOnce({profile:async()=>"related@example.com",message:vi.fn(async(id)=>({...message,id,threadId:id===message.id?message.threadId:id}))});
    s.classify.mockImplementation(async(input)=>input.message.id===message.id?decision:input.message.id==="review-2"?{...decision,action:"ignore",reason:"not_recruitment"}:{...decision,action:"needs_input",reason:"announcement_only"});
    expect(await s.review.run(id.student,[message.id,"review-2","review-3"])).toMatchObject({reviewed:3,updated:1,ignored:1,needsInput:1,remaining:0});
    expect(s.classify).toHaveBeenCalledTimes(3);expect((await tracker.readMailbox("related@example.com"))?.historyId).toBe("10");
    expect((await f.pg.query("SELECT event_key FROM app_runtime.application_stage_events WHERE source='gmail'")).rows).toEqual([{event_key:`gmail:${message.id}`}]);
  });
  it("can explicitly review a known flagged receipt after reconnect without scanning history",async()=>{
    await f.pg.exec("UPDATE agent_runtime.gmail_mailboxes SET connected_at='2031-01-01'");
    expect(await setup().review.run(id.student,[message.id])).toMatchObject({reviewed:1,updated:1});
    expect((await tracker.readMailbox("related@example.com"))?.historyId).toBe("10");
  });
});
