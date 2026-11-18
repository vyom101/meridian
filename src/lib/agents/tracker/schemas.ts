import { z } from "zod";

const text = z.string().trim().min(1).max(300);
export const trackerStageSchema = z.enum(["applied", "oa_received", "interview_scheduled", "offer_received", "rejected"]);
export const classificationSchema = z.strictObject({
  is_recruitment_related: z.boolean(), company_name: text.nullable(), role_title: text.nullable(), new_stage: trackerStageSchema.nullable(),
  company_evidence: z.string().min(1).max(2000).nullable(), role_evidence: z.string().min(1).max(2000).nullable(), stage_evidence: z.string().min(1).max(2000).nullable(),
});
// What the model is asked to return. Deliberately looser than classificationSchema:
// models often emit "" for "absent" or an over-long quotation. Those are normalised
// (to null) by normalizeClassification rather than failing the whole mailbox.
const loose = z.string().nullable();
export const modelClassificationSchema = z.strictObject({
  is_recruitment_related: z.boolean(), company_name: loose, role_title: loose, new_stage: z.string().nullable(),
  company_evidence: loose, role_evidence: loose, stage_evidence: loose,
});
export function normalizeClassification(value: z.infer<typeof modelClassificationSchema>): TrackerClassification {
  const name = (text: string | null) => { const tidy = text?.replace(/\s+/g, " ").trim(); return tidy && tidy.length <= 300 ? tidy : null; };
  const quote = (text: string | null) => (text && text.trim() && text.length <= 2000 ? text : null);
  const stage = trackerStageSchema.safeParse(value.new_stage?.trim().toLowerCase());
  if (!value.is_recruitment_related) return { is_recruitment_related: false, company_name: null, role_title: null, new_stage: null, company_evidence: null, role_evidence: null, stage_evidence: null };
  return { is_recruitment_related: true, company_name: name(value.company_name), role_title: name(value.role_title), new_stage: stage.success ? stage.data : null,
    company_evidence: quote(value.company_evidence), role_evidence: quote(value.role_evidence), stage_evidence: quote(value.stage_evidence) };
}
export const stageUpdateSchema = z.strictObject({
  student_id: z.uuid(), company_name: text, role_title: text, new_stage: trackerStageSchema,
  reason: z.string().trim().min(1).max(500), gmail_thread_id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
});
export const trackerEventSchema = z.strictObject({
  studentId: z.uuid(), leaseId: z.uuid(), messageId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/), threadId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
  receivedAt: z.date(), update: stageUpdateSchema.nullable(), review: z.boolean().optional(),
  reviewReason: z.enum(["missing_company", "missing_role", "missing_stage", "incomplete_evidence", "message_too_large", "unreadable_message", "unsupported_evidence", "ai_unclassified"]).optional(),
});
export type TrackerClassification = z.infer<typeof classificationSchema>;
export type StageUpdate = z.infer<typeof stageUpdateSchema>;
export type TrackerEvent = z.infer<typeof trackerEventSchema>;
export type TrackerResult = { outcome: string; applicationId: string | null; notification: string | null; duplicate: boolean };
