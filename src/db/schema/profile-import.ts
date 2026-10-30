import { sql } from "drizzle-orm";
import { check, integer, pgSchema, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./tables";

const appRuntime = pgSchema("app_runtime");
// Counts only: no uploaded file, extracted CV text, or model response is retained.
export const profileImportUsage = appRuntime.table("profile_import_usage", {
  studentId: uuid("student_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull(),
  attempts: integer("attempts").notNull(),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull(),
}, (table) => [check("profile_import_attempts", sql`${table.attempts} between 1 and 5`)]);
