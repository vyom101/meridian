import { z } from "zod";
import { trackerStageSchema } from "../agents/tracker/schemas";

export const reviewIdsSchema = z.array(z.string().regex(/^[A-Za-z0-9_-]{1,200}$/)).min(1).max(3)
  .refine((ids) => new Set(ids).size === ids.length, "Select each email once.");
export const reviewRequestSchema = z.strictObject({ messageIds: reviewIdsSchema, consent: z.literal(true) });
export const reviewReasonSchema = z.enum(["not_recruitment", "announcement_only", "missing_application", "ambiguous_application", "insufficient_evidence", "unavailable_message", "unsupported_message"]);
export type ReviewReason = z.infer<typeof reviewReasonSchema>;
const quote = z.string().trim().min(1).max(1000).nullable();
export const reviewDecisionSchema = z.strictObject({
  action: z.enum(["update", "ignore", "needs_input"]), application_id: z.uuid().nullable(), new_stage: trackerStageSchema.nullable(),
  company_evidence: quote, role_evidence: quote, stage_evidence: quote, personal_evidence: quote, reason: reviewReasonSchema,
});
export type ReviewDecision = z.infer<typeof reviewDecisionSchema>;
export type ReviewApplication = { id: string; companyName: string; roleTitle: string; threadId: string | null };
export type GmailReviewSummary = { reviewed: number; updated: number; unchanged: number; ignored: number; needsInput: number; remaining: number };
export const reviewExplanations: Record<ReviewReason, string> = {
  not_recruitment: "This is not an application stage update. No stage was changed.",
  announcement_only: "This is a hiring announcement, not confirmation of your own application progress. No stage was changed.",
  missing_application: "Save the real company and role in your applications, then ask AI to review this email again. No stage was changed.",
  ambiguous_application: "More than one application could match. Link the correct conversation to your application or review it manually. No stage was changed.",
  insufficient_evidence: "The email still does not clearly prove your company, role and personal application stage. Open Gmail to check it; no stage was changed.",
  unavailable_message: "The original email is unavailable or its saved reference could not be verified. Open Gmail to check it; no stage was changed.",
  unsupported_message: "The email text cannot be safely read by the reviewer. Open Gmail to check it; no stage was changed.",
};
