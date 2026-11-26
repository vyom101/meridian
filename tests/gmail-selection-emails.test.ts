import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { placementDatabase, placementIds as id } from "./fixtures/placement";
import { createTrackerService, type TrackerModel } from "../src/lib/agents/tracker/service";
import { createTrackerStore } from "../src/lib/agents/tracker/store";
import { mayBeRecruitment } from "../src/lib/agents/tracker/excerpt";
import type { TrackerClassification, TrackerResult } from "../src/lib/agents/tracker/schemas";
import { createGmailReviewStore } from "../src/lib/gmail/review-store";
import { createGmailReviewService } from "../src/lib/gmail/review";
import { verifyExtraction, type ApplicationExtraction } from "../src/lib/gmail/suggest";
import type { GmailMessage } from "../src/lib/gmail/client";

// Test-only fixtures: fictional companies, people and email text.
const studentId = "10000000-0000-4000-8000-000000000001";
const leaseId = "40000000-0000-4000-8000-000000000001";
const mail = (patch: Partial<GmailMessage>): GmailMessage => ({ id: "sel1", threadId: "selthread", receivedAt: new Date("2026-11-10T09:00:00Z"), labels: ["INBOX"], subject: "", from: "hr@northwind.example.test", body: "", ...patch });
const finalSelection = mail({ subject: "Final selection - Congratulations", body: "Dear Meera,\nCongratulations! You have been selected for the position of Software Engineer Intern at Northwind Labs. We are pleased to inform you that you cleared all rounds.\nRegards, Northwind HR" });
const extendedOffer = mail({ subject: "Your Northwind Labs application", body: "Dear Meera,\nAfter your interviews we are happy to extend an offer for the Software Engineer Intern role at Northwind Labs." });
const offerLetterComing = mail({ subject: "Selection update", body: "Hi Meera,\nYour offer letter will be shared within three working days for the Software Engineer Intern role at Northwind Labs." });
const selectedForInterview = mail({ subject: "Northwind Labs interview round", body: "Dear Meera,\nYou have been selected for the interview for the Software Engineer Intern role at Northwind Labs. We will send slots shortly." });
const shortlistedNextRound = mail({ subject: "Northwind Labs update", body: "Dear Meera,\nYou have been shortlisted for the next round for the Software Engineer Intern role at Northwind Labs." });
const publicList = mail({ subject: "Northwind Labs campus drive results", body: "Dear all,\nThe following students have been selected for the role of Software Engineer Intern at Northwind Labs. The candidate list is attached. Selected students will receive letters from the placement cell." });

const classification = (patch: Partial<TrackerClassification>): TrackerClassification => ({ is_recruitment_related: true, company_name: "Northwind Labs", role_title: "Software Engineer Intern", new_stage: "offer_received",
  company_evidence: "Northwind Labs", role_evidence: "Software Engineer Intern", stage_evidence: "You have been selected for the position", ...patch });
const result: TrackerResult = { outcome: "updated", applicationId: "50000000-0000-4000-8000-000000000001", notification: "ok", duplicate: false };
async function firstPass(email: GmailMessage, value: TrackerClassification) {
  const events: { update: { new_stage: string } | null }[] = [];
  const model: TrackerModel = { async classify() { return value; }, async upsert(update, handler) { await handler(update); } };
  const service = createTrackerService({ model, store: { async apply(event) { events.push(event as never); return result; } } });
  const outcome = await service.processMessage(studentId, leaseId, email).then(() => "recorded", (error: { code: string }) => error.code);
  return { outcome, stage: events[0]?.update?.new_stage ?? null };
}

describe("first-pass tracker with selection emails", () => {
  it.each([
    ["final selection", finalSelection, "You have been selected for the position"],
    ["extended offer", extendedOffer, "we are happy to extend an offer"],
    ["offer letter coming", offerLetterComing, "Your offer letter will be shared"],
  ])("records %s as an offer", async (_name, email, stage_evidence) => {
    expect(mayBeRecruitment(email)).toBe(true);
    expect(await firstPass(email, classification({ stage_evidence }))).toEqual({ outcome: "recorded", stage: "offer_received" });
  });
  it("never records selection or shortlisting for an interview or next round as an offer", async () => {
    expect(await firstPass(selectedForInterview, classification({ stage_evidence: "You have been selected for the interview" }))).toEqual({ outcome: "UNSUPPORTED_CLASSIFICATION", stage: null });
    expect(await firstPass(shortlistedNextRound, classification({ stage_evidence: "You have been shortlisted for the next round" }))).toEqual({ outcome: "UNSUPPORTED_CLASSIFICATION", stage: null });
    expect(await firstPass(selectedForInterview, classification({ new_stage: "interview_scheduled", stage_evidence: "You have been selected for the interview" }))).toEqual({ outcome: "recorded", stage: "interview_scheduled" });
    expect(await firstPass(shortlistedNextRound, classification({ new_stage: "interview_scheduled", stage_evidence: "You have been shortlisted for the next round" }))).toEqual({ outcome: "recorded", stage: "interview_scheduled" });
  });
  it("does not treat a public list of selected students as the student's own offer", async () => {
    expect(await firstPass(publicList, classification({ stage_evidence: "have been selected for the role of Software Engineer Intern" }))).toEqual({ outcome: "UNSUPPORTED_CLASSIFICATION", stage: null });
  });
});

const extraction = (patch: Partial<ApplicationExtraction>): ApplicationExtraction => ({ own_application: true, company_name: "Northwind Labs", role_title: "Software Engineer Intern", stage: "offer_received",
  company_evidence: "Northwind Labs", role_evidence: "Software Engineer Intern", stage_evidence: "You have been selected for the position", personal_evidence: "You have been selected", ...patch });
describe("finding applications in the inbox from selection emails", () => {
  it("accepts a final selection, an extended offer and an offer letter notice as offers", () => {
    expect(verifyExtraction(finalSelection, extraction({}))).toEqual({ companyName: "Northwind Labs", roleTitle: "Software Engineer Intern", stage: "offer_received" });
    expect(verifyExtraction(extendedOffer, extraction({ stage_evidence: "we are happy to extend an offer", personal_evidence: "we are happy to extend an offer" }))).toMatchObject({ stage: "offer_received" });
    expect(verifyExtraction(offerLetterComing, extraction({ stage_evidence: "Your offer letter will be shared", personal_evidence: "Your offer letter" }))).toMatchObject({ stage: "offer_received" });
  });
  it("does not call interview or next-round progress an offer, but keeps it as interview progress", () => {
    expect(verifyExtraction(selectedForInterview, extraction({ stage_evidence: "You have been selected for the interview" }))).toBeNull();
    expect(verifyExtraction(shortlistedNextRound, extraction({ stage_evidence: "You have been shortlisted for the next round", personal_evidence: "You have been shortlisted" }))).toBeNull();
    expect(verifyExtraction(selectedForInterview, extraction({ stage: "interview_scheduled", stage_evidence: "You have been selected for the interview" }))).toMatchObject({ stage: "interview_scheduled" });
    expect(verifyExtraction(shortlistedNextRound, extraction({ stage: "interview_scheduled", stage_evidence: "You have been shortlisted for the next round", personal_evidence: "You have been shortlisted" }))).toMatchObject({ stage: "interview_scheduled" });
  });
  it("rejects a public selected-students list because nothing addresses the student", () => {
    expect(verifyExtraction(publicList, extraction({ stage_evidence: "have been selected for the role of Software Engineer Intern", personal_evidence: "students have been selected for the role" }))).toBeNull();
  });
});

describe("AI review of selection emails against a saved application", () => {
  let f: Awaited<ReturnType<typeof placementDatabase>>;
  let tracker: ReturnType<typeof createTrackerStore>;
  let store: ReturnType<typeof createGmailReviewStore>;
  beforeAll(async () => { f = await placementDatabase(); tracker = createTrackerStore(f.db); store = createGmailReviewStore(f.db); });
  beforeEach(async () => { await f.reset(); await f.pg.query("UPDATE users SET gmail_oauth_refresh_token='synthetic-encrypted' WHERE id=$1", [id.student]); });
  afterAll(async () => f?.pg.close());

  async function review(email: GmailMessage, output: unknown) {
    await tracker.registerMailbox({ studentId: id.student, emailAddress: "related@example.com", historyId: "10", expiresAt: new Date(Date.now() + 86_400_000) });
    const lease = await tracker.claimMailbox("related@example.com", "20");
    await tracker.apply({ studentId: id.student, leaseId: lease!.leaseId, messageId: email.id, threadId: email.threadId, receivedAt: email.receivedAt, update: null, review: true, reviewReason: "unsupported_evidence" });
    await tracker.releaseMailbox(id.student, lease!.leaseId);
    const service = createGmailReviewService({ store, client: { open: async () => ({ profile: async () => "related@example.com", message: async () => email }) }, decrypt: () => "token", model: { review: async () => output } });
    return service.run(id.student, [email.id]);
  }
  const decision = { action: "update", application_id: id.application, new_stage: "offer_received", company_evidence: "Employer", role_evidence: "Frontend Developer", stage_evidence: "You have been selected for the position", personal_evidence: "You have been selected", reason: "insufficient_evidence" };
  const selected = mail({ subject: "Final selection - Congratulations", from: "hr@employer.example.test", body: "Congratulations! You have been selected for the position of Frontend Developer at Employer." });

  it("moves the saved application to offer on a final selection", async () => {
    expect(await review(selected, decision)).toMatchObject({ updated: 1, needsInput: 0 });
    expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1", [id.application])).rows).toEqual([{ stage: "offer_received" }]);
  });
  it("leaves the email for the student when it only says selected for the interview", async () => {
    const email = { ...selected, body: "You have been selected for the interview for the position of Frontend Developer at Employer." };
    expect(await review(email, { ...decision, stage_evidence: "You have been selected for the interview" })).toMatchObject({ updated: 0, needsInput: 1 });
    expect((await f.pg.query("SELECT stage FROM applications WHERE id=$1", [id.application])).rows).not.toEqual([{ stage: "offer_received" }]);
  });
});
