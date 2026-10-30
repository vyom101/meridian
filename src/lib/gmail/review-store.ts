import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { TrackerError } from "../agents/tracker/errors";
import { createTrackerStore } from "../agents/tracker/store";
import { reviewIdsSchema, type ReviewApplication, type ReviewReason } from "./review-contracts";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
const { users, accountAccess, gmailMailboxes, gmailReceipts, applications, jobs, companies } = schema;
export function createGmailReviewStore(db: Database) {
  const tracker = createTrackerStore(db);
  return {
    renewLease: tracker.renewLease, releaseMailbox: tracker.releaseMailbox,
    async claim(studentId: string, messageIds: string[]) {
      z.uuid().parse(studentId); reviewIdsSchema.parse(messageIds);
      return db.transaction(async (tx) => {
        const [mailbox] = await tx.select().from(gmailMailboxes).where(eq(gmailMailboxes.studentId, studentId)).for("update");
        const [student] = await tx.select({ role: users.role, token: users.gmailOauthRefreshToken, disabled: accountAccess.disabled }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id)).where(eq(users.id, studentId));
        if (!mailbox || student?.role !== "student" || !student.token || student.disabled) throw new TrackerError("GMAIL_NOT_CONNECTED", "Connect your student Gmail account before asking AI to review.");
        // A selected ID is never permission to fetch arbitrary Gmail messages.
        const receipts = await tx.select({ messageId: gmailReceipts.messageId, threadId: gmailReceipts.threadId, receivedAt: gmailReceipts.receivedAt }).from(gmailReceipts).where(and(eq(gmailReceipts.studentId, studentId), inArray(gmailReceipts.messageId, messageIds), eq(gmailReceipts.outcome, "needs_review")));
        if (receipts.length !== messageIds.length) throw new TrackerError("GMAIL_REVIEW_NOT_FOUND", "A selected email is no longer awaiting review for this student. Refresh the dashboard.");
        if (mailbox.leaseUntil && mailbox.leaseUntil > new Date()) throw new TrackerError("GMAIL_BUSY", "A Gmail check is already running. Wait for it to finish, then ask AI to review.");
        if (mailbox.nextPollAt && mailbox.nextPollAt > new Date()) throw new TrackerError("GMAIL_REVIEW_WAIT", "A recent Gmail check is still within the waiting interval. Wait about a minute, then ask AI to review.");
        const leaseId = randomUUID();
        await tx.update(gmailMailboxes).set({ leaseId, leaseUntil: new Date(Date.now() + 120_000), nextPollAt: new Date(Date.now() + 60_000) }).where(eq(gmailMailboxes.studentId, studentId));
        return { studentId, leaseId, emailAddress: mailbox.emailAddress, encryptedRefreshToken: student.token, receipts: receipts.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime()) };
      });
    },
    async applications(studentId: string, threadId: string): Promise<ReviewApplication[]> {
      z.uuid().parse(studentId);
      // Bound context, prioritizing this conversation. No profile, other user's
      // records, job descriptions or integration secrets are sent to the model.
      const rows = await db.select({ id: applications.id, companyName: companies.name, roleTitle: jobs.title, threadId: applications.gmailThreadId }).from(applications).innerJoin(jobs, eq(jobs.id, applications.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId)).where(eq(applications.studentId, studentId)).orderBy(desc(sql`coalesce(${applications.gmailThreadId} = ${threadId}, false)`), desc(applications.updatedAt)).limit(100);
      return rows;
    },
    apply(value: unknown, applicationId: string | null, reason: ReviewReason) {
      return tracker.apply(value, { applicationId, reason });
    },
  };
}
export type GmailReviewStore = ReturnType<typeof createGmailReviewStore>;
