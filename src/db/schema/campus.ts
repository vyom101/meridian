import { sql } from "drizzle-orm";
import { check, index, integer, numeric, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { jobs, users } from "./tables";

const appRuntime = pgSchema("app_runtime");

// Scheduling and college eligibility are operational metadata. The public jobs
// and applications retain their assignment-specified columns and semantics.
export const campusDrives = appRuntime.table("campus_drives", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: uuid("job_id").notNull().unique().references(() => jobs.id, { onDelete: "cascade" }),
  collegeName: text("college_name").notNull(),
  createdByUserId: uuid("created_by_user_id").notNull().references(() => users.id),
  status: text("status").$type<"draft" | "open" | "closed" | "completed" | "cancelled">().notNull().default("draft"),
  descriptionOrigin: text("description_origin").$type<"published" | "provided">().notNull(),
  sourceUrl: text("source_url"),
  sourceNote: text("source_note").notNull().default(""),
  applicationUrl: text("application_url"),
  applicationInstructions: text("application_instructions").notNull().default(""),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  applicationDeadline: timestamp("application_deadline", { withTimezone: true }),
  timeZone: text("time_zone").notNull().default("Asia/Kolkata"),
  minCgpa: numeric("min_cgpa", { precision: 4, scale: 2 }),
  graduationYears: integer("graduation_years").array().notNull().default([]),
  eligibilityNotes: text("eligibility_notes").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("campus_drive_status", sql`${table.status} in ('draft','open','closed','completed','cancelled')`),
  check("campus_drive_description_origin", sql`${table.descriptionOrigin} in ('published','provided')`),
  check("campus_drive_published_source", sql`${table.descriptionOrigin} <> 'published' or ${table.sourceUrl} is not null`),
  check("campus_drive_cgpa", sql`${table.minCgpa} is null or (${table.minCgpa} >= 0 and ${table.minCgpa} <= 10)`),
  check("campus_drive_revision", sql`${table.revision} > 0`),
  check("campus_drive_dates", sql`${table.applicationDeadline} is null or ${table.scheduledAt} is null or ${table.applicationDeadline} <= ${table.scheduledAt}`),
  index("campus_drives_college_status_idx").on(table.collegeName, table.status),
]);

export type CampusDriveRecord = typeof campusDrives.$inferSelect;
