import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgSchema, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { applications, users } from "./tables";

// Operational sync state is isolated from the six public placement entities.
export const agentRuntime = pgSchema("agent_runtime");
// Consent generations fence callbacks that started before a disconnect or a
// newer connection attempt. No raw OAuth code/token is persisted here.
export const gmailConnectionGuards = agentRuntime.table("gmail_connection_guards", {
  studentId: uuid("student_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
}, (table) => [check("gmail_connection_version", sql`${table.version} > 0`)]);
export const gmailMailboxes = agentRuntime.table("gmail_mailboxes", {
  studentId: uuid("student_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  emailAddress: text("email_address").notNull().unique(),
  historyId: text("history_id").notNull(),
  watchExpiresAt: timestamp("watch_expires_at", { withTimezone: true }),
  syncMode: text("sync_mode").$type<"poll" | "push">().notNull().default("push"),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  nextPollAt: timestamp("next_poll_at", { withTimezone: true }),
  lastErrorCode: text("last_error_code"),
  leaseId: uuid("lease_id"), leaseUntil: timestamp("lease_until", { withTimezone: true }),
  resyncRequired: boolean("resync_required").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [check("gmail_mailboxes_sync_mode", sql`${table.syncMode} in ('poll', 'push')`)]);
export const gmailReceipts = agentRuntime.table("gmail_receipts", {
  studentId: uuid("student_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  messageId: text("message_id").notNull(), threadId: text("thread_id").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  outcome: text("outcome").notNull(),
  applicationId: uuid("application_id").references(() => applications.id, { onDelete: "set null" }),
  notification: text("notification"), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.studentId, table.messageId] }), index("gmail_receipts_student_date_idx").on(table.studentId, table.createdAt)]);
