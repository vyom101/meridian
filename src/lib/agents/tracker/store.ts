import { randomUUID } from "node:crypto";
import { and, eq, exists, gt, inArray, ne, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../../db/schema";
import { historyIdSchema } from "../../gmail/push";
import { appendStageEvent, ensureApplicationWorkspace } from "../../application-workspace/history";
import { TrackerError } from "./errors";
import { trackerEventSchema, type TrackerResult } from "./schemas";
import { reviewExplanations as aiReviewExplanations, reviewReasonSchema, type ReviewReason } from "../../gmail/review-contracts";
import { describeGmailIssue, isGmailReconnectRequired } from "../../gmail/readiness";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
const { users, accountAccess, gmailMailboxes, gmailReceipts, applications, jobs, companies, jobSources } = schema;
const normalize = (value: string) => value.toLowerCase().trim().replace(/\s+/g, " ");
const stageRank: Record<string, number> = { saved: 0, applied: 1, oa_received: 2, interview_scheduled: 3, offer_received: 4, rejected: 4 };
const stageLabels: Record<string, string> = { applied: "application confirmed", oa_received: "assessment received", interview_scheduled: "interview scheduled", offer_received: "offer received", rejected: "application rejected" };
const reviewExplanations = {
  missing_company: "The email does not clearly identify the hiring company.",
  missing_role: "The email does not clearly identify the role.",
  missing_stage: "The email does not confirm an application stage. A hiring announcement alone does not confirm progress.",
  incomplete_evidence: "The company, role and application stage could not all be verified from the email.",
  message_too_large: "The email is too large for automatic tracking.",
  unreadable_message: "The email text could not be read for automatic tracking.",
  unsupported_evidence: "The suggested company, role or application stage could not be verified from the email evidence.",
  ai_unclassified: "The AI could not read this email reliably. Ask AI to take another look, or check it in Gmail.",
};

export function createTrackerStore(db: Database) {
  const mailboxKey = (studentId: string, leaseId: string) => and(eq(gmailMailboxes.studentId, studentId), eq(gmailMailboxes.leaseId, leaseId), gt(gmailMailboxes.leaseUntil, new Date()));
  async function credentials(studentId: string) {
    z.uuid().parse(studentId);
    const [row] = await db.select({ studentId: users.id, encryptedRefreshToken: users.gmailOauthRefreshToken, disabled: accountAccess.disabled, lastErrorCode: gmailMailboxes.lastErrorCode }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id)).leftJoin(gmailMailboxes, eq(gmailMailboxes.studentId, users.id)).where(and(eq(users.id, studentId), eq(users.role, "student"))).limit(1);
    if (!row?.encryptedRefreshToken || row.disabled) throw new TrackerError("GMAIL_NOT_CONNECTED", "The student must connect Gmail before tracking applications.");
    if (isGmailReconnectRequired(row.lastErrorCode)) throw new TrackerError(row.lastErrorCode!, describeGmailIssue(row.lastErrorCode!));
    return { studentId: row.studentId, encryptedRefreshToken: row.encryptedRefreshToken };
  }
  return {
    credentials,
    async readMailbox(emailAddress: string) {
      const [row] = await db.select().from(gmailMailboxes).where(eq(gmailMailboxes.emailAddress, emailAddress.toLowerCase())).limit(1);
      return row ?? null;
    },
    async registerMailbox(value: { studentId: string; emailAddress: string; historyId: string; expiresAt: Date }, reset = false) {
      const parsed = z.strictObject({ studentId: z.uuid(), emailAddress: z.email().transform((s) => s.toLowerCase()), historyId: historyIdSchema, expiresAt: z.date() }).parse(value);
      await db.transaction(async (tx) => {
        const [student] = await tx.select({ role: users.role, token: users.gmailOauthRefreshToken }).from(users).where(eq(users.id, parsed.studentId)).for("update");
        const [access] = await tx.select({ disabled: accountAccess.disabled }).from(accountAccess).where(eq(accountAccess.userId, parsed.studentId));
        if (student?.role !== "student" || !student.token || !access || access.disabled) throw new TrackerError("GMAIL_NOT_CONNECTED", "A connected student account is required.");
        const [existing] = await tx.select().from(gmailMailboxes).where(eq(gmailMailboxes.studentId, parsed.studentId)).for("update");
        if (existing?.leaseUntil && existing.leaseUntil > new Date()) throw new TrackerError("GMAIL_BUSY", "The mailbox is currently being synchronized.");
        if (existing && existing.emailAddress !== parsed.emailAddress && !reset) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "Explicitly reset tracking when connecting a different Gmail account.");
        const row = { studentId: parsed.studentId, emailAddress: parsed.emailAddress, historyId: existing && !reset ? existing.historyId : parsed.historyId, watchExpiresAt: parsed.expiresAt, syncMode: "push" as const,
          resyncRequired: reset ? false : existing?.resyncRequired ?? false, leaseId: null, leaseUntil: null, updatedAt: new Date() };
        await tx.insert(gmailMailboxes).values(row).onConflictDoUpdate({ target: gmailMailboxes.studentId, set: row });
      });
    },
    async claimMailbox(emailAddress: string, notificationHistoryId: string) {
      historyIdSchema.parse(notificationHistoryId);
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(gmailMailboxes).where(eq(gmailMailboxes.emailAddress, emailAddress.toLowerCase())).for("update");
        if (!row || BigInt(notificationHistoryId) <= BigInt(row.historyId)) return null;
        if (row.resyncRequired) throw new TrackerError("GMAIL_RESYNC_REQUIRED", "Gmail history requires explicit resynchronization.");
        if (isGmailReconnectRequired(row.lastErrorCode)) throw new TrackerError(row.lastErrorCode!, describeGmailIssue(row.lastErrorCode!));
        if (row.leaseUntil && row.leaseUntil > new Date()) throw new TrackerError("GMAIL_BUSY", "The mailbox is currently being synchronized.");
        const [student] = await tx.select({ role: users.role, token: users.gmailOauthRefreshToken, disabled: accountAccess.disabled }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id)).where(eq(users.id, row.studentId));
        if (student?.role !== "student" || !student.token || student.disabled) throw new TrackerError("GMAIL_NOT_CONNECTED", "The mailbox is no longer connected to a student.");
        const leaseId: string = randomUUID();
        await tx.update(gmailMailboxes).set({ leaseId, leaseUntil: new Date(Date.now() + 120_000), updatedAt: new Date() }).where(eq(gmailMailboxes.studentId, row.studentId));
        return { studentId: row.studentId, emailAddress: row.emailAddress, historyId: row.historyId, encryptedRefreshToken: student.token, leaseId };
      });
    },
    async renewLease(studentId: string, leaseId: string) {
      const enabled = exists(db.select({ id: users.id }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id)).where(and(eq(users.id, studentId), eq(users.role, "student"), eq(accountAccess.disabled, false), sql`${users.gmailOauthRefreshToken} is not null`)));
      const rows = await db.update(gmailMailboxes).set({ leaseUntil: new Date(Date.now() + 120_000) }).where(and(mailboxKey(studentId, leaseId), enabled)).returning({ id: gmailMailboxes.studentId });
      if (rows.length !== 1) throw new TrackerError("GMAIL_LEASE_LOST", "The mailbox synchronization lease expired.");
    },
    async releaseMailbox(studentId: string, leaseId: string) {
      await db.update(gmailMailboxes).set({ leaseId: null, leaseUntil: null }).where(and(eq(gmailMailboxes.studentId, studentId), eq(gmailMailboxes.leaseId, leaseId)));
    },
    async finishMailbox(studentId: string, leaseId: string, historyId: string) {
      historyIdSchema.parse(historyId);
      const rows = await db.update(gmailMailboxes).set({ historyId: sql`GREATEST(${gmailMailboxes.historyId}::numeric, ${historyId}::numeric)::text`, leaseId: null, leaseUntil: null, updatedAt: new Date() }).where(and(mailboxKey(studentId, leaseId), eq(gmailMailboxes.resyncRequired, false))).returning({ id: gmailMailboxes.studentId });
      if (rows.length !== 1) throw new TrackerError("GMAIL_LEASE_LOST", "The mailbox cursor could not be saved by this worker.");
    },
    async markResync(studentId: string, leaseId: string) {
      const rows = await db.update(gmailMailboxes).set({ resyncRequired: true, updatedAt: new Date() }).where(mailboxKey(studentId, leaseId)).returning({ id: gmailMailboxes.studentId });
      if (rows.length !== 1) throw new TrackerError("GMAIL_LEASE_LOST", "The mailbox recovery state could not be saved.");
    },
    async hasReceipt(studentId: string, messageId: string) {
      const rows = await db.select({ id: gmailReceipts.messageId }).from(gmailReceipts).where(and(eq(gmailReceipts.studentId, studentId), eq(gmailReceipts.messageId, messageId))).limit(1);
      return rows.length === 1;
    },
    /** Which of these Gmail IDs already have a receipt, in one query (callers pass at most the history limit). */
    async receiptedIds(studentId: string, messageIds: string[]) {
      if (!messageIds.length) return new Set<string>();
      const rows = await db.select({ id: gmailReceipts.messageId }).from(gmailReceipts).where(and(eq(gmailReceipts.studentId, studentId), inArray(gmailReceipts.messageId, messageIds)));
      return new Set(rows.map((row) => row.id));
    },
    async apply(value: unknown, review?: { applicationId: string | null; reason: ReviewReason }): Promise<TrackerResult> {
      const event = trackerEventSchema.parse(value);
      if(review)z.strictObject({applicationId:z.uuid().nullable(),reason:reviewReasonSchema}).parse(review);
      if (event.update && (event.update.student_id !== event.studentId || event.update.gmail_thread_id !== event.threadId)) throw new TrackerError("FORBIDDEN_TRACKER_UPDATE", "The stage tool is bound to the current mailbox and thread.");
      return db.transaction(async (tx) => {
        const [lease] = await tx.select({ id: gmailMailboxes.studentId }).from(gmailMailboxes).where(mailboxKey(event.studentId, event.leaseId)).for("update");
        if (!lease) throw new TrackerError("GMAIL_LEASE_LOST", "The mailbox synchronization lease expired.");
        const [student] = await tx.select({ role: users.role, disabled: accountAccess.disabled }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id)).where(eq(users.id, event.studentId));
        if (student?.role !== "student" || student.disabled) throw new TrackerError("FORBIDDEN_TRACKER_UPDATE", "Only the connected student can receive stage updates.");
        const [receipt] = await tx.select().from(gmailReceipts).where(and(eq(gmailReceipts.studentId, event.studentId), eq(gmailReceipts.messageId, event.messageId))).for("update");
        if(review&&!receipt)throw new TrackerError("GMAIL_REVIEW_NOT_FOUND","Only an existing flagged email can be reviewed.");
        if (receipt && (!review || receipt.outcome!=="needs_review")) return { outcome: receipt.outcome, applicationId: receipt.applicationId, notification: receipt.notification, duplicate: true };
        if(review&&receipt&&(receipt.threadId!==event.threadId||receipt.receivedAt.getTime()!==event.receivedAt.getTime()))throw new TrackerError("FORBIDDEN_TRACKER_UPDATE","The review is bound to the original email reference and time.");
        let result: TrackerResult = { outcome: event.review ? "needs_review" : "ignored", applicationId: null, notification: null, duplicate: false };
        if(event.review)result.notification=`${event.reviewReason?reviewExplanations[event.reviewReason]:"This email could not be matched confidently."} Open Gmail to review it and update the matching application manually. No stage was changed.`;
        const update = event.update;
        if (update) {
          result.outcome = "needs_review";
          const explain=(detail:string)=>`${update.role_title} at ${update.company_name}: email indicates ${stageLabels[update.new_stage]}. ${detail} No stage was changed.`;
          result.notification=explain("No saved role matches this email. Save the real company and role in your applications, then review the email.");
          const sameIdentity = (name: string, title: string) => normalize(name) === normalize(update.company_name) && normalize(title) === normalize(update.role_title);
          const threaded = await tx.select({ application: applications, job: jobs, company: companies }).from(applications).innerJoin(jobs, eq(applications.jobId, jobs.id)).innerJoin(companies, eq(jobs.companyId, companies.id)).where(and(eq(applications.studentId, event.studentId), eq(applications.gmailThreadId, event.threadId))).limit(2);
          if(threaded.length)result.notification=explain("The email does not uniquely match the company and role already linked to this conversation. Review your applications before changing a stage.");
          let job: typeof jobs.$inferSelect | undefined;
          let existing: typeof applications.$inferSelect | undefined;
          if(review) {
            const candidates=review.applicationId?await tx.select({application:applications,job:jobs,company:companies}).from(applications).innerJoin(jobs,eq(applications.jobId,jobs.id)).innerJoin(companies,eq(jobs.companyId,companies.id)).where(and(eq(applications.id,review.applicationId),eq(applications.studentId,event.studentId))).limit(1):[];
            const candidate=candidates[0];
            if(candidate&&sameIdentity(candidate.company.name,candidate.job.title)&&(!threaded.length||threaded.length===1&&threaded[0].application.id===candidate.application.id)){job=candidate.job;existing=candidate.application;}
          }
          else if (threaded.length === 1 && sameIdentity(threaded[0].company.name, threaded[0].job.title)) { job = threaded[0].job; existing = threaded[0].application; }
          else if (threaded.length === 0) {
            const publicJob = exists(tx.select({ id: jobSources.id }).from(jobSources).where(and(eq(jobSources.jobId, jobs.id), ne(jobSources.provider, "manual"))));
            const ownedJob = exists(tx.select({ id: applications.id }).from(applications).where(and(eq(applications.jobId, jobs.id), eq(applications.studentId, event.studentId))));
            const matches = await tx.select({ job: jobs }).from(jobs).innerJoin(companies, eq(jobs.companyId, companies.id)).where(and(sql`lower(trim(${companies.name})) = ${normalize(update.company_name)}`, sql`lower(trim(${jobs.title})) = ${normalize(update.role_title)}`, or(publicJob, ownedJob))).limit(2);
            if(matches.length>1)result.notification=explain("More than one role matches this email. Review your applications to choose the right one.");
            if (matches.length === 1) {
              const apps = await tx.select().from(applications).where(and(eq(applications.studentId, event.studentId), eq(applications.jobId, matches[0].job.id))).limit(2);
              // Recruiters and assessment platforms commonly start new threads.
              // Exact job identity and a unique student application remain required.
              if (apps.length <= 1) { job = matches[0].job; existing = apps[0]; }
              else result.notification=explain("More than one saved application matches this email. Review your applications to choose the right one.");
            }
          }
          if (job) {
            // Use the same lock as explicit student saves to prevent two writers
            // creating separate applications for the same student and role.
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace:application:${event.studentId}:${job.id}`}, 0))`);
            const current = await tx.select().from(applications).where(and(eq(applications.studentId, event.studentId), eq(applications.jobId, job.id))).limit(2).for("update");
            if(review&&(current.length!==1||current[0].id!==review.applicationId)){job=undefined;result.notification=explain("The selected saved application changed during review. Refresh your applications before trying again.");}
            else if (current.length > 1) {job = undefined;result.notification=explain("More than one saved application matches this email. Review your applications to choose the right one.");}
            else existing = current[0];
          }
          if (job) {
            const id = existing?.id ?? randomUUID();
            const canAdvance = !existing || ((!existing.updatedAt || event.receivedAt >= existing.updatedAt) && !["offer_received", "rejected"].includes(existing.stage ?? "") && stageRank[update.new_stage] > (stageRank[existing.stage ?? "saved"] ?? 0));
            result = { outcome: canAdvance ? "updated" : "unchanged", applicationId: id, notification: canAdvance ? `${job.title} at ${update.company_name}: ${stageLabels[update.new_stage]}.` : null, duplicate: false };
            if (!existing) {
              await tx.insert(applications).values({ id, studentId: event.studentId, jobId: job.id, appliedVia: job.channel === "on_campus_tpo" ? "college_tpo" : "direct_portal", stage: update.new_stage, gmailThreadId: event.threadId, lastStageUpdateReason: update.reason, updatedAt: event.receivedAt });
              await ensureApplicationWorkspace(tx, event.studentId, id, "application_saved", { source: "gmail", occurredAt: event.receivedAt, eventKey: `gmail:${event.messageId}` });
            } else {
              // Capture an honest baseline before a previously tracked application
              // changes, retaining its previous stage and the currently known JD.
              await ensureApplicationWorkspace(tx, event.studentId, id, "first_workspace_open");
              if (canAdvance) {
                await tx.update(applications).set({ stage: update.new_stage, gmailThreadId: event.threadId, lastStageUpdateReason: update.reason, updatedAt: event.receivedAt }).where(eq(applications.id, id));
                await appendStageEvent(tx, { applicationId: id, fromStage: existing.stage ?? "saved", toStage: update.new_stage, source: "gmail", reason: update.reason, occurredAt: event.receivedAt, eventKey: `gmail:${event.messageId}` });
              } else if (!existing.gmailThreadId && (!existing.updatedAt || event.receivedAt >= existing.updatedAt)) await tx.update(applications).set({ gmailThreadId: event.threadId }).where(eq(applications.id, id));
            }
          }
        }
        if(review) {
          result.notification=`AI review: ${event.update?result.notification??"The saved application stage was retained to protect newer or final decisions. No stage was changed.":aiReviewExplanations[review.reason]}`;
          await tx.update(gmailReceipts).set({outcome:result.outcome,applicationId:result.applicationId,notification:result.notification}).where(and(eq(gmailReceipts.studentId,event.studentId),eq(gmailReceipts.messageId,event.messageId)));
        }else await tx.insert(gmailReceipts).values({ studentId: event.studentId, messageId: event.messageId, threadId: event.threadId, receivedAt: event.receivedAt, outcome: result.outcome, applicationId: result.applicationId, notification: result.notification });
        return result;
      });
    },
  };
}
export type TrackerStore = ReturnType<typeof createTrackerStore>;
