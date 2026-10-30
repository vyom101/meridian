import { sql } from "drizzle-orm";
import { check, index, pgSchema, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { applications, jobs, users } from "./tables";

const appRuntime = pgSchema("app_runtime");

export const browserCapturePairings = appRuntime.table("browser_capture_pairings", {
  id: uuid("id").primaryKey().defaultRandom(),
  studentId: uuid("student_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull().unique(), extensionOrigin: text("extension_origin").notNull(), label: text("label").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(), consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("browser_capture_pairing_student_idx").on(table.studentId, table.createdAt)]);

export const browserCaptureDevices = appRuntime.table("browser_capture_devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  studentId: uuid("student_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(), extensionOrigin: text("extension_origin").notNull(),
  installationId: uuid("installation_id").notNull(), label: text("label").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(), revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("browser_capture_device_student_idx").on(table.studentId, table.createdAt)]);

export const browserCaptureEvents = appRuntime.table("browser_capture_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  studentId: uuid("student_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  deviceId: uuid("device_id").notNull().references(() => browserCaptureDevices.id, { onDelete: "cascade" }),
  captureId: uuid("capture_id").notNull(), fingerprint: text("fingerprint").notNull(), payloadHash: text("payload_hash").notNull(),
  applicationId: uuid("application_id").notNull().references(() => applications.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").notNull().references(() => jobs.id), sourceUrl: text("source_url").notNull(),
  confirmation: text("confirmation").$type<"detected" | "manual">().notNull(), stage: text("stage").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("browser_capture_student_capture_unique").on(table.studentId, table.captureId),
  unique("browser_capture_student_fingerprint_unique").on(table.studentId, table.fingerprint),
  index("browser_capture_event_student_date_idx").on(table.studentId, table.createdAt),
  check("browser_capture_confirmation", sql`${table.confirmation} in ('detected', 'manual')`),
]);
