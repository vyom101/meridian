import { jsonb, pgSchema, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./tables";
import type { CareerPreferences } from "../../lib/preferences/schema";

/** One row per student: what they want next and their dealbreakers. Private to the student. */
export const careerPreferences = pgSchema("app_runtime").table("career_preferences", {
  studentId: uuid("student_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  preferences: jsonb("preferences").$type<CareerPreferences>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
