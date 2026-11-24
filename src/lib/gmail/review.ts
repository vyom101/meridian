import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { executeBoundTool } from "../ai/runtime";
import { TrackerError } from "../agents/tracker/errors";
import { type TrackerEvent, type TrackerResult, type StageUpdate } from "../agents/tracker/schemas";
import { gmailMessageSchema, type GmailClient, type GmailMessage } from "./client";
import { reviewDecisionSchema, reviewIdsSchema, reviewReasonSchema, type ReviewApplication, type ReviewDecision, type ReviewReason, type GmailReviewSummary } from "./review-contracts";
import type { GmailReviewStore } from "./review-store";
import { gmailReviewContext } from "./review-context";

export type GmailReviewModel = { review(input: { message: GmailMessage; applications: ReviewApplication[] }): Promise<unknown> };
export const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();
export const includesTerm = (quote: string, term: string) => new RegExp(`(^|[^a-z0-9])${normalize(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(normalize(quote));
export const personalEvidence = /\b(your (?:application|assessment|interview|offer|candidacy)|you (?:have been|are (?:invited|selected|shortlisted)|were)|thank you for applying|we (?:would like to )?invite you|offer you)\b/i;
export const stages: Record<StageUpdate["new_stage"], RegExp> = {
  applied: /\b(thank you for applying|(?:your )?application (?:has been |was )?(?:received|submitted|confirmed)|received your application)\b/i,
  oa_received: /\b(assessment|hackerrank|mettl|unstop|take-home|coding test|online test)\b/i,
  interview_scheduled: /\b(interview|calendly|google meet)\b/i,
  offer_received: /\b(offer (?:letter|of employment)|pleased to offer|job offer|offer you|selected for (?:the )?(?:role|position))\b/i,
  rejected: /\b(unfortunately|not moving forward|not selected|rejected|unsuccessful)\b/i,
};
/** Do not use older quoted/forwarded correspondence as a new stage. */
export function currentBody(body: string) {
  return body.split(/\n(?:\s*>|On .{8,250}wrote:|[-_]{2,}[^\n]*(?:Original Message|Forwarded message)|Begin forwarded message:)/i)[0];
}
function verify(message: GmailMessage, applications: ReviewApplication[], decision: ReviewDecision): { applicationId: string | null; update: Omit<StageUpdate, "student_id" | "reason" | "gmail_thread_id"> | null; reason: ReviewReason; review: boolean } {
  const unresolved = (reason: ReviewReason = "insufficient_evidence") => ({ applicationId: null, update: null, reason, review: true });
  if (decision.action !== "update") {
    if (decision.action === "ignore" && decision.reason === "not_recruitment") return { applicationId: null, update: null, reason: "not_recruitment", review: false };
    return unresolved(decision.reason === "not_recruitment" ? "insufficient_evidence" : decision.reason);
  }
  const candidate = applications.find((app) => app.id === decision.application_id);
  if (!candidate || !decision.new_stage) return unresolved("missing_application");
  if(!gmailReviewContext(message,applications).applications.some((app)=>app.id===candidate.id))return unresolved("missing_application");
  const source = normalize(`${message.subject}\n${message.from}\n${currentBody(message.body)}`);
  const present = (quote: string | null): quote is string => !!quote && source.includes(normalize(quote));
  const linked = applications.filter((app) => app.threadId === message.threadId);
  const roleInEmail = present(decision.role_evidence) && includesTerm(decision.role_evidence, candidate.roleTitle);
  const uniqueThread = linked.length === 1 && linked[0].id === candidate.id;
  if (linked.length > 0 && !uniqueThread) return unresolved("ambiguous_application");
  if (!uniqueThread && applications.filter((app) => normalize(app.companyName) === normalize(candidate.companyName) && normalize(app.roleTitle) === normalize(candidate.roleTitle)).length > 1) return unresolved("ambiguous_application");
  if (!present(decision.company_evidence) || !includesTerm(decision.company_evidence, candidate.companyName) ||
      !(roleInEmail || decision.role_evidence === null && uniqueThread) ||
      !present(decision.stage_evidence) || !stages[decision.new_stage].test(decision.stage_evidence) ||
      !present(decision.personal_evidence) || !personalEvidence.test(decision.personal_evidence)) return unresolved();
  return { applicationId: candidate.id, update: { company_name: candidate.companyName, role_title: candidate.roleTitle, new_stage: decision.new_stage }, reason: "insufficient_evidence", review: false };
}

export function createGmailReviewService({ store, client, decrypt, model, timeBudgetMs = 90_000 }: {
  store: GmailReviewStore; client: { open(token: string): Promise<Pick<Awaited<ReturnType<GmailClient["open"]>>, "profile" | "message">> };
  decrypt(token: string, studentId: string): string; model: GmailReviewModel; timeBudgetMs?: number;
}) {
  z.number().int().min(1000).max(90_000).parse(timeBudgetMs);
  async function save(event: TrackerEvent, applicationId: string | null, reason: ReviewReason) {
    const result = await executeBoundTool({ name: "resolve_flagged_gmail_message", description: "Save the verified review of the selected mailbox-bound email and its existing application atomically.",
      schema: z.strictObject({ messageId: z.string().min(1).max(200), applicationId: z.uuid().nullable(), reason: reviewReasonSchema }),
      boundArguments: { messageId: event.messageId, applicationId, reason }, execute: (value) => store.apply(event, value.applicationId, value.reason),
    });
    return result.value;
  }
  const State = Annotation.Root({ event: Annotation<TrackerEvent>(), message: Annotation<GmailMessage>(), applications: Annotation<ReviewApplication[]>(), decision: Annotation<ReviewDecision>(), result: Annotation<TrackerResult>() });
  const graph = new StateGraph(State)
    .addNode("review_evidence", async (state) => {
      const result = reviewDecisionSchema.safeParse(await model.review({ message: state.message, applications: state.applications }));
      if (!result.success) throw new TrackerError("TRACKER_INVALID_OUTPUT", "The AI review did not return a valid decision. The email remains flagged.");
      return { decision: result.data };
    })
    .addNode("verify_and_save", async (state) => {
      const verified = verify(state.message, state.applications, state.decision);
      const update = verified.update ? { ...verified.update, student_id: state.event.studentId, gmail_thread_id: state.event.threadId, reason: `AI reviewed ${verified.update.new_stage} evidence in Gmail on ${state.event.receivedAt.toISOString().slice(0, 10)} (message ${state.event.messageId}).` } : null;
      return { result: await save({ ...state.event, update, review: verified.review }, verified.applicationId, verified.reason) };
    })
    .addEdge(START, "review_evidence").addEdge("review_evidence", "verify_and_save").addEdge("verify_and_save", END).compile();
  return { async run(studentId: string, messageIds: string[]): Promise<GmailReviewSummary> {
    z.uuid().parse(studentId); reviewIdsSchema.parse(messageIds);
    const claim = await store.claim(studentId, messageIds);
    const summary: GmailReviewSummary = { reviewed: 0, updated: 0, unchanged: 0, ignored: 0, needsInput: 0, remaining: claim.receipts.length };
    const started = Date.now();
    try {
      const mailbox = await client.open(decrypt(claim.encryptedRefreshToken, studentId));
      if (await mailbox.profile() !== claim.emailAddress) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "The connected mailbox does not match this student.");
      for (const receipt of claim.receipts) {
        if (Date.now() - started > timeBudgetMs) break;
        await store.renewLease(studentId, claim.leaseId);
        const event: TrackerEvent = { studentId, leaseId: claim.leaseId, messageId: receipt.messageId, threadId: receipt.threadId, receivedAt: receipt.receivedAt, update: null };
        let message: GmailMessage | null;
        try { message = await mailbox.message(receipt.messageId); }
        catch (error) {
          if (!(error instanceof TrackerError) || !["GMAIL_INVALID_MESSAGE", "GMAIL_MESSAGE_LIMIT", "GMAIL_UNSUPPORTED_CHARSET", "BODY_TOO_LARGE"].includes(error.code)) throw error;
          message = null;
        }
        let result: TrackerResult;
        if (!message || message.id !== receipt.messageId || message.threadId !== receipt.threadId || message.receivedAt.getTime() !== receipt.receivedAt.getTime()) {
          result = await save({ ...event, review: true }, null, "unavailable_message");
        } else if (message.labels.some((label) => ["SPAM", "TRASH", "SENT", "DRAFT"].includes(label))) {
          result = await save(event, null, "not_recruitment");
        } else {
          gmailMessageSchema.parse(message);
          const applications = await store.applications(studentId, message.threadId);
          const output = await graph.invoke({ event, message, applications }, { recursionLimit: 5 });
          result = output.result;
        }
        summary.reviewed++; summary.remaining--;
        if (result.outcome === "updated") summary.updated++;
        else if (result.outcome === "unchanged") summary.unchanged++;
        else if (result.outcome === "ignored") summary.ignored++;
        else summary.needsInput++;
      }
      return summary;
    } finally { await store.releaseMailbox(studentId, claim.leaseId); }
  } };
}
