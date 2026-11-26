import { and, desc, eq, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { TrackerError } from "../agents/tracker/errors";
import type { GmailConnectionStatus, GmailConnectionStore } from "./connection";
import { historyIdSchema } from "./push";
import { describeGmailIssue, gmailReconnectCodes, isGmailReconnectRequired } from "./readiness";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
const { users, gmailMailboxes, gmailReceipts, gmailConnectionGuards, accountAccess } = schema;
const safeErrors = new Set(["GMAIL_WATCH_UNAVAILABLE", "GMAIL_UNAVAILABLE", "GMAIL_ACCOUNT_CHANGED", "GMAIL_RESYNC_REQUIRED", "GMAIL_HISTORY_EXPIRED", "GMAIL_HISTORY_LIMIT", "GMAIL_HISTORY_PENDING", "GMAIL_BATCH_PENDING", "GMAIL_BUSY", "GMAIL_TOKEN_INVALID", "GMAIL_NOT_CONNECTED", "GMAIL_API_DISABLED", "GMAIL_SCOPE_REQUIRED", "GMAIL_AUTH_EXPIRED", "GMAIL_RATE_LIMITED", "TRACKER_RATE_LIMITED", "TRACKER_AUTH_FAILED", "TRACKER_INPUT_TOO_LARGE", "TRACKER_INVALID_OUTPUT", "TRACKER_MODEL_FAILED", "TRACKER_MODEL_INCOMPLETE", "TRACKER_MODEL_REFUSED", "UNSUPPORTED_CLASSIFICATION", "INVALID_TRACKER_CLASSIFICATION"]);
export function createGmailConnectionStore(db: Database): GmailConnectionStore & { due(limit?: number): Promise<string[]> } {
  return {
    async prepareConsent(studentId) {
      z.uuid().parse(studentId);
      return db.transaction(async (tx) => {
        const [student] = await tx.select({ role: users.role }).from(users).where(eq(users.id, studentId)).for("update");
        const [access] = await tx.select({ disabled: accountAccess.disabled }).from(accountAccess).where(eq(accountAccess.userId, studentId));
        if (student?.role !== "student" || !access || access.disabled) throw new TrackerError("GMAIL_FORBIDDEN", "An active signed-in student is required.");
        const [guard] = await tx.insert(gmailConnectionGuards).values({ studentId, version: 1 }).onConflictDoUpdate({ target: gmailConnectionGuards.studentId, set: { version: sql`${gmailConnectionGuards.version} + 1` } }).returning({ version: gmailConnectionGuards.version });
        return guard.version;
      });
    },
    async connect(value) {
      const input = z.strictObject({ studentId: z.uuid(), emailAddress: z.email().transform((s) => s.toLowerCase()), historyId: historyIdSchema, encryptedRefreshToken: z.string().min(1).max(12_000), connectionVersion: z.number().int().positive() }).parse(value);
      await db.transaction(async (tx) => {
        const [student] = await tx.select({ role: users.role, email: users.email }).from(users).where(eq(users.id, input.studentId)).for("update");
        if (student?.role !== "student" || student.email.toLowerCase() !== input.emailAddress) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "The mailbox does not belong to this student.");
        const [access] = await tx.select({ disabled: accountAccess.disabled }).from(accountAccess).where(eq(accountAccess.userId, input.studentId));
        if (!access || access.disabled) throw new TrackerError("GMAIL_FORBIDDEN", "The student account is unavailable.");
        const [guard] = await tx.select().from(gmailConnectionGuards).where(eq(gmailConnectionGuards.studentId, input.studentId)).for("update");
        if (!guard || guard.version !== input.connectionVersion) throw new TrackerError("GMAIL_OAUTH_STATE", "This Gmail consent was superseded or disconnected. Start again.");
        const [existing] = await tx.select().from(gmailMailboxes).where(eq(gmailMailboxes.studentId, input.studentId)).for("update");
        if (existing?.leaseUntil && existing.leaseUntil > new Date()) throw new TrackerError("GMAIL_BUSY", "Gmail is being checked. Wait briefly and reconnect.");
        if (existing?.resyncRequired) throw new TrackerError("GMAIL_RESYNC_REQUIRED", "Disconnect Gmail before starting a new future-only connection. Older unprocessed emails will not be scanned.");
        await tx.update(users).set({ gmailOauthRefreshToken: input.encryptedRefreshToken }).where(eq(users.id, input.studentId));
        const row = { studentId: input.studentId, emailAddress: input.emailAddress, historyId: existing?.historyId ?? input.historyId, watchExpiresAt: null, syncMode: "poll" as const, connectedAt: existing?.connectedAt ?? new Date(), nextPollAt: null, lastErrorCode: null, leaseId: null, leaseUntil: null, resyncRequired: false, updatedAt: new Date() };
        await tx.insert(gmailMailboxes).values(row).onConflictDoUpdate({ target: gmailMailboxes.studentId, set: row });
        await tx.update(gmailConnectionGuards).set({ version: sql`${gmailConnectionGuards.version} + 1` }).where(eq(gmailConnectionGuards.studentId, input.studentId));
      });
    },
    async disconnect(studentId) {
      z.uuid().parse(studentId);
      await db.transaction(async (tx) => {
        await tx.select({ id: users.id }).from(users).where(eq(users.id, studentId)).for("update");
        await tx.insert(gmailConnectionGuards).values({ studentId, version: 1 }).onConflictDoUpdate({ target: gmailConnectionGuards.studentId, set: { version: sql`${gmailConnectionGuards.version} + 1` } });
        // Removing the leased row invalidates in-flight workers before they can
        // commit another receipt/stage update. Existing audit history stays intact.
        await tx.delete(gmailMailboxes).where(eq(gmailMailboxes.studentId, studentId));
        await tx.update(users).set({ gmailOauthRefreshToken: null }).where(and(eq(users.id, studentId), eq(users.role, "student")));
      });
    },
    async status(studentId): Promise<GmailConnectionStatus> {
      const [row] = await db.select({ mailbox: gmailMailboxes, hasToken: sql<boolean>`${users.gmailOauthRefreshToken} is not null` }).from(users).leftJoin(gmailMailboxes, eq(gmailMailboxes.studentId, users.id)).where(eq(users.id, studentId)).limit(1);
      const events = await db.select({ messageId: gmailReceipts.messageId, threadId: gmailReceipts.threadId, outcome: gmailReceipts.outcome, notification: gmailReceipts.notification, applicationId: gmailReceipts.applicationId, createdAt: gmailReceipts.createdAt }).from(gmailReceipts).where(and(eq(gmailReceipts.studentId, studentId), or(eq(gmailReceipts.outcome, "updated"), eq(gmailReceipts.outcome, "needs_review"),eq(gmailReceipts.outcome,"resolved"),sql`${gmailReceipts.notification} like 'AI review:%'`))).orderBy(desc(gmailReceipts.createdAt)).limit(8);
      const flagged = await db.select({ messageId: gmailReceipts.messageId }).from(gmailReceipts).where(and(eq(gmailReceipts.studentId, studentId), eq(gmailReceipts.outcome, "needs_review"))).orderBy(desc(gmailReceipts.receivedAt)).limit(30);
      const mailbox = row?.mailbox;
      const connected = !!(row?.hasToken && mailbox);
      return { connected, emailAddress: mailbox?.emailAddress ?? null, mode: mailbox?.syncMode ?? null, watchRegistered: connected && !mailbox?.resyncRequired && mailbox?.syncMode === "push" && !!mailbox.watchExpiresAt && mailbox.watchExpiresAt > new Date(), resyncRequired: mailbox?.resyncRequired ?? false, connectedAt: mailbox?.connectedAt.toISOString() ?? null, lastCheckedAt: mailbox?.lastCheckedAt?.toISOString() ?? null, watchExpiresAt: mailbox?.watchExpiresAt?.toISOString() ?? null, lastErrorCode: mailbox?.lastErrorCode ?? null, flaggedMessageIds: flagged.map((row) => row.messageId), recentEvents: events.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })) };
    },
    async credentials(studentId) {
      const [row] = await db.select({ token: users.gmailOauthRefreshToken, email: gmailMailboxes.emailAddress, resync: gmailMailboxes.resyncRequired, lastErrorCode: gmailMailboxes.lastErrorCode, disabled: accountAccess.disabled }).from(users).innerJoin(gmailMailboxes, eq(gmailMailboxes.studentId, users.id)).leftJoin(accountAccess, eq(accountAccess.userId, users.id)).where(and(eq(users.id, studentId), eq(users.role, "student"))).limit(1);
      if (!row?.token || row.disabled) throw new TrackerError("GMAIL_NOT_CONNECTED", "Connect Gmail before checking new email.");
      if (row.resync) throw new TrackerError("GMAIL_RESYNC_REQUIRED", "Gmail history expired. Disconnect and reconnect to start from now.");
      if (isGmailReconnectRequired(row.lastErrorCode)) throw new TrackerError(row.lastErrorCode!, describeGmailIssue(row.lastErrorCode!));
      return { encryptedRefreshToken: row.token, emailAddress: row.email };
    },
    async reservePoll(studentId) {
      const rows = await db.update(gmailMailboxes).set({ nextPollAt: new Date(Date.now() + 55_000) }).where(and(eq(gmailMailboxes.studentId, studentId), or(isNull(gmailMailboxes.nextPollAt), lte(gmailMailboxes.nextPollAt, new Date())))).returning({ id: gmailMailboxes.studentId });
      return rows.length === 1;
    },
    async checked(studentId) {
      await db.update(gmailMailboxes).set({ lastCheckedAt: new Date(), lastErrorCode: null }).where(eq(gmailMailboxes.studentId, studentId));
    },
    async failed(studentId, code) {
      // A batch that stopped early still read some mail, so the check time moves with it; otherwise
      // a long catch-up looks frozen at the last fully finished check.
      await db.update(gmailMailboxes).set({ lastErrorCode: safeErrors.has(code) ? code : "GMAIL_UNAVAILABLE", ...(code === "GMAIL_BATCH_PENDING" ? { lastCheckedAt: new Date() } : {}) }).where(eq(gmailMailboxes.studentId, studentId));
    },
    async due(limit = 5) {
      z.number().int().min(1).max(20).parse(limit);
      const rows = await db.select({ id: gmailMailboxes.studentId }).from(gmailMailboxes).innerJoin(users, eq(users.id, gmailMailboxes.studentId)).innerJoin(accountAccess, eq(accountAccess.userId, users.id)).where(and(eq(users.role, "student"), eq(accountAccess.disabled, false), eq(gmailMailboxes.resyncRequired, false), or(isNull(gmailMailboxes.lastErrorCode), notInArray(gmailMailboxes.lastErrorCode, [...gmailReconnectCodes])), sql`${users.gmailOauthRefreshToken} is not null`, or(isNull(gmailMailboxes.nextPollAt), lte(gmailMailboxes.nextPollAt, new Date())))).orderBy(sql`${gmailMailboxes.nextPollAt} asc nulls first`).limit(limit);
      return rows.map((row) => row.id);
    },
  };
}
