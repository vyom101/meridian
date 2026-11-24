import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { TrackerError } from "../agents/tracker/errors";
import { trackerStageSchema } from "../agents/tracker/schemas";
import { DashboardError } from "../dashboard/read-model";
import { stageLabels } from "../dashboard/presentation";
import { createWorkspaceStore } from "../workspace/store";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
const { users, accountAccess, gmailMailboxes, gmailReceipts, applications, jobs, companies } = schema;

/** The student's reviewed choice; they can correct the company, role or stage before adding. */
export const acceptSuggestionSchema = z.strictObject({
  messageId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
  companyName: z.string().trim().min(2).max(120),
  roleTitle: z.string().trim().min(2).max(160),
  stage: trackerStageSchema,
});
export type AcceptSuggestion = z.infer<typeof acceptSuggestionSchema>;

export function createGmailSuggestionStore(db: Database) {
  return {
    /** Roles the student already tracks, so suggestions can point at them instead of duplicating. */
    async tracked(studentId: string) {
      z.uuid().parse(studentId);
      return db.select({ id: applications.id, companyName: companies.name, roleTitle: jobs.title }).from(applications)
        .innerJoin(jobs, eq(jobs.id, applications.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId))
        .where(eq(applications.studentId, studentId)).limit(200);
    },
    /**
     * Adds a flagged email's role to the student's tracker: the same path as adding one by hand
     * (which also reuses an identical saved role), then its stage, a link to the email thread so
     * later emails update it, and the flagged email marked resolved. All or nothing.
     */
    async accept(studentId: string, value: unknown) {
      z.uuid().parse(studentId);
      const input = acceptSuggestionSchema.parse(value);
      return db.transaction(async (tx) => {
        const [student] = await tx.select({ role: users.role, disabled: accountAccess.disabled }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id)).where(eq(users.id, studentId)).for("update");
        if (student?.role !== "student" || student.disabled) throw new DashboardError("WORKSPACE_FORBIDDEN", "An active student account is required.", 403);
        const [mailbox] = await tx.select({ leaseUntil: gmailMailboxes.leaseUntil }).from(gmailMailboxes).where(eq(gmailMailboxes.studentId, studentId)).for("update");
        if (mailbox?.leaseUntil && mailbox.leaseUntil > new Date()) throw new TrackerError("GMAIL_BUSY", "An inbox check is running. Wait a moment, then add it again.");
        const [receipt] = await tx.select().from(gmailReceipts).where(and(eq(gmailReceipts.studentId, studentId), eq(gmailReceipts.messageId, input.messageId))).for("update");
        if (!receipt) throw new TrackerError("GMAIL_REVIEW_NOT_FOUND", "This email is unavailable for your account.");
        if (receipt.outcome !== "needs_review") return { applicationId: receipt.applicationId, duplicate: true };
        const workspace = createWorkspaceStore(tx);
        const actor = { userId: studentId, role: "student" as const };
        const received = receipt.receivedAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
        // A role the student already tracks (same company and title) is updated, not duplicated.
        const same = await tx.select({ id: applications.id, stage: applications.stage }).from(applications)
          .innerJoin(jobs, eq(jobs.id, applications.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId))
          .where(and(eq(applications.studentId, studentId), sql`lower(trim(${companies.name})) = ${input.companyName.toLowerCase()}`, sql`lower(trim(${jobs.title})) = ${input.roleTitle.toLowerCase()}`)).limit(2);
        if (same.length > 1) throw new DashboardError("APPLICATION_AMBIGUOUS", "You already track more than one application for this company and role. Open the right one and update it there.", 409);
        const created = same[0] ? { applicationId: same[0].id, stage: same[0].stage ?? "saved" } : await workspace.createApplication(actor, {
          companyName: input.companyName, title: input.roleTitle, stage: "applied", appliedVia: "direct_portal",
          description: `Added from your Gmail: an email from ${input.companyName} on ${received} about ${input.roleTitle}. Paste the full job description here when you have it.`,
        });
        // An email only moves an application forward; a final offer or rejection is never overwritten.
        const rank: Record<string, number> = { saved: 0, applied: 1, oa_received: 2, interview_scheduled: 3, offer_received: 4, rejected: 4 };
        if (!["offer_received", "rejected"].includes(created.stage) && rank[input.stage] > rank[created.stage]) await workspace.updateApplication(actor, created.applicationId, { stage: input.stage });
        // Link the conversation unless another application already owns it.
        const [owner] = await tx.select({ id: applications.id }).from(applications).where(and(eq(applications.studentId, studentId), eq(applications.gmailThreadId, receipt.threadId), ne(applications.id, created.applicationId))).limit(1);
        // An application already linked to another conversation keeps that link.
        if (!owner) await tx.update(applications).set({ gmailThreadId: receipt.threadId }).where(and(eq(applications.id, created.applicationId), eq(applications.studentId, studentId), isNull(applications.gmailThreadId)));
        const notification = `Added to your applications from this email: ${input.roleTitle} at ${input.companyName} (${stageLabels[input.stage]}).`;
        await tx.update(gmailReceipts).set({ outcome: "resolved", applicationId: created.applicationId, notification }).where(and(eq(gmailReceipts.studentId, studentId), eq(gmailReceipts.messageId, input.messageId)));
        return { applicationId: created.applicationId, duplicate: false };
      });
    },
  };
}
