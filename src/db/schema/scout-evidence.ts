import { index, pgSchema, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies, contactsAndAlumni, users } from "./tables";

// Public-source provenance is operational metadata, separate from the six public entities.
export const scoutEvidence = pgSchema("app_runtime").table("scout_evidence", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contactsAndAlumni.id, { onDelete: "cascade" }),
  sourceUrl: text("source_url").notNull(), quote: text("quote").notNull(),
  fingerprint: text("fingerprint").notNull(),
  discoveredByUserId: uuid("discovered_by_user_id").references(() => users.id, { onDelete: "set null" }),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("scout_evidence_fingerprint_idx").on(table.fingerprint), index("scout_evidence_company_idx").on(table.companyId), index("scout_evidence_contact_idx").on(table.contactId)]);
