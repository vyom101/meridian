import { jsonb, pgSchema, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import { jobs, users } from "./tables";

export const cvDrafts = pgSchema("agent_runtime").table("cv_drafts", {
  studentId: uuid("student_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
  draft: jsonb("draft").$type<unknown>(),
  leaseId: uuid("lease_id"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.studentId, table.jobId] })]);
