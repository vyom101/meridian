import { z } from "zod";

const text = z.string().trim().min(1).max(300);
export const trackerStageSchema = z.enum(["applied", "oa_received", "interview_scheduled", "offer_received", "rejected"]);
export const classificationSchema = z.strictObject({
  is_recruitment_related: z.boolean(), company_name: text.nullable(), role_title: text.nullable(), new_stage: trackerStageSchema.nullable(),
  company_evidence: z.string().min(1).max(2000).nullable(), role_evidence: z.string().min(1).max(2000).nullable(), stage_evidence: z.string().min(1).max(2000).nullable(),
});
export const stageUpdateSchema = z.strictObject({
  student_id: z.uuid(), company_name: text, role_title: text, new_stage: trackerStageSchema,
  reason: z.string().trim().min(1).max(500), gmail_thread_id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
});
export const trackerEventSchema = z.strictObject({
  studentId: z.uuid(), leaseId: z.uuid(), messageId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/), threadId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
  receivedAt: z.date(), update: stageUpdateSchema.nullable(), review: z.boolean().optional(),
  reviewReason: z.enum(["missing_company", "missing_role", "missing_stage", "incomplete_evidence", "message_too_large", "unreadable_message", "unsupported_evidence"]).optional(),
});
export type TrackerClassification = z.infer<typeof classificationSchema>;
export type StageUpdate = z.infer<typeof stageUpdateSchema>;
export type TrackerEvent = z.infer<typeof trackerEventSchema>;
export type TrackerResult = { outcome: string; applicationId: string | null; notification: string | null; duplicate: boolean };
