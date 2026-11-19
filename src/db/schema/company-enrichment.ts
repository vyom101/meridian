import { pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./tables";

/** When each company was last looked up by the background enrichment job, and what it found. */
export const companyEnrichment = pgSchema("app_runtime").table("company_enrichment", {
  companyId: uuid("company_id").primaryKey().references(() => companies.id, { onDelete: "cascade" }),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull().defaultNow(),
  /** enriched | nothing_new | no_sources | unconfirmed_identity | failed */
  outcome: text("outcome").notNull(),
  fields: text("fields").array().notNull().default([]),
});
