import { z } from "zod";
import { TrackerError } from "../agents/tracker/errors";
import { trackerStageSchema } from "../agents/tracker/schemas";
import type { GmailClient, GmailMessage } from "./client";
import { reviewIdsSchema } from "./review-contracts";
import type { GmailReviewStore } from "./review-store";
import { currentBody, includesTerm, normalize, personalEvidence, stages } from "./review";

/**
 * "Find applications in my inbox": flagged emails often confirm applications the student
 * never saved, so the tracker had nothing to update. The AI proposes the company, role and
 * stage; the server keeps a proposal only when each comes with a quote that is really in
 * the email. Nothing is saved here: the student chooses what to add.
 */
const quote = z.string().trim().min(1).max(1000).nullable();
export const applicationExtractionSchema = z.strictObject({
  own_application: z.boolean(),
  company_name: z.string().trim().min(2).max(120).nullable(),
  role_title: z.string().trim().min(2).max(160).nullable(),
  stage: trackerStageSchema.nullable(),
  company_evidence: quote, role_evidence: quote, stage_evidence: quote, personal_evidence: quote,
});
export type ApplicationExtraction = z.infer<typeof applicationExtractionSchema>;
export type GmailSuggestionModel = { extract(message: GmailMessage): Promise<unknown> };

export type ApplicationSuggestion = {
  messageId: string; companyName: string; roleTitle: string; stage: z.infer<typeof trackerStageSchema>;
  receivedAt: string; subject: string;
  /** Set when the student already tracks this company and role. */
  existingApplicationId: string | null;
};
export type SuggestionSkip = { messageId: string; reason: "not_own_application" | "not_enough_evidence" | "unavailable" };
export type SuggestionResult = { suggestions: ApplicationSuggestion[]; skipped: SuggestionSkip[] };

/** Keeps a proposal only when the company, role, stage and the student's own candidacy are quoted from this email. */
export function verifyExtraction(message: GmailMessage, extraction: ApplicationExtraction) {
  if (!extraction.own_application || !extraction.company_name || !extraction.role_title || !extraction.stage) return null;
  const source = normalize(`${message.subject}\n${message.from}\n${currentBody(message.body)}`);
  const present = (value: string | null): value is string => !!value && source.includes(normalize(value));
  if (!present(extraction.company_evidence) || !includesTerm(extraction.company_evidence, extraction.company_name)) return null;
  if (!present(extraction.role_evidence) || !includesTerm(extraction.role_evidence, extraction.role_title)) return null;
  if (!present(extraction.stage_evidence) || !stages[extraction.stage].test(extraction.stage_evidence)) return null;
  if (!present(extraction.personal_evidence) || !personalEvidence.test(extraction.personal_evidence)) return null;
  return { companyName: extraction.company_name, roleTitle: extraction.role_title, stage: extraction.stage };
}

export function createGmailSuggestionService({ store, client, decrypt, model, tracked }: {
  store: Pick<GmailReviewStore, "claim" | "releaseMailbox" | "renewLease">;
  client: { open(token: string): Promise<Pick<Awaited<ReturnType<GmailClient["open"]>>, "profile" | "message">> };
  decrypt(token: string, studentId: string): string;
  model: GmailSuggestionModel;
  tracked(studentId: string): Promise<{ id: string; companyName: string; roleTitle: string }[]>;
}) {
  return {
    async run(studentId: string, messageIds: string[]): Promise<SuggestionResult> {
      z.uuid().parse(studentId); reviewIdsSchema.parse(messageIds);
      const claim = await store.claim(studentId, messageIds);
      const result: SuggestionResult = { suggestions: [], skipped: [] };
      try {
        const mailbox = await client.open(decrypt(claim.encryptedRefreshToken, studentId));
        if (await mailbox.profile() !== claim.emailAddress) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "The connected mailbox does not match this student.");
        const saved = await tracked(studentId);
        await store.renewLease(studentId, claim.leaseId);
        // The (at most three) emails are read side by side; each AI call is the slow part.
        // One failed call only skips its own email, unless every email in the batch failed.
        const outcomes = await Promise.all(claim.receipts.map(async (receipt): Promise<{ suggestion: ApplicationSuggestion } | { skip: SuggestionSkip } | { failure: unknown }> => {
          let message: GmailMessage | null = null;
          try { message = await mailbox.message(receipt.messageId); }
          catch (error) {
            if (!(error instanceof TrackerError) || !["GMAIL_INVALID_MESSAGE", "GMAIL_MESSAGE_LIMIT", "GMAIL_UNSUPPORTED_CHARSET", "BODY_TOO_LARGE"].includes(error.code)) return { failure: error };
          }
          if (!message || message.id !== receipt.messageId || message.threadId !== receipt.threadId || message.labels.some((label) => ["SPAM", "TRASH", "SENT", "DRAFT"].includes(label)))
            return { skip: { messageId: receipt.messageId, reason: "unavailable" } };
          let output: unknown;
          try { output = await model.extract(message); } catch (error) { return { failure: error }; }
          const parsed = applicationExtractionSchema.safeParse(output);
          if (!parsed.success) return { skip: { messageId: receipt.messageId, reason: "not_enough_evidence" } };
          if (!parsed.data.own_application) return { skip: { messageId: receipt.messageId, reason: "not_own_application" } };
          const verified = verifyExtraction(message, parsed.data);
          if (!verified) return { skip: { messageId: receipt.messageId, reason: "not_enough_evidence" } };
          const existing = saved.find((row) => normalize(row.companyName) === normalize(verified.companyName) && normalize(row.roleTitle) === normalize(verified.roleTitle));
          return { suggestion: { messageId: receipt.messageId, ...verified, receivedAt: receipt.receivedAt.toISOString(), subject: message.subject.slice(0, 200), existingApplicationId: existing?.id ?? null } };
        }));
        const failures = outcomes.filter((row): row is { failure: unknown } => "failure" in row);
        if (failures.length === outcomes.length && failures.length) throw failures[0].failure;
        for (const [index, row] of outcomes.entries()) {
          if ("suggestion" in row) result.suggestions.push(row.suggestion);
          else if ("skip" in row) result.skipped.push(row.skip);
          else result.skipped.push({ messageId: claim.receipts[index].messageId, reason: "unavailable" });
        }
        return result;
      } finally { await store.releaseMailbox(studentId, claim.leaseId); }
    },
  };
}
