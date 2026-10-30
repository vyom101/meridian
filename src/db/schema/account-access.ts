import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies, users } from "./tables";

const appRuntime = pgSchema("app_runtime");

export const accountAccess = appRuntime.table("account_access", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  googleSubject: text("google_subject").unique(),
  companyId: uuid("company_id").references(() => companies.id),
  disabled: boolean("disabled").notNull().default(false),
  sessionVersion: integer("session_version").notNull().default(1),
  profileComplete: boolean("profile_complete").notNull().default(false),
  collegeSharing: boolean("college_sharing").notNull().default(false),
}, (table) => [
  check("account_access_version_positive", sql`${table.sessionVersion} > 0`),
  index("account_access_company_idx").on(table.companyId),
]);

export const accountInvitations = appRuntime.table("account_invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull().unique(),
  email: text("email").notNull(),
  role: text("role").$type<"tpo" | "company">().notNull(),
  collegeName: text("college_name").notNull(),
  companyId: uuid("company_id").references(() => companies.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("account_invitation_role", sql`${table.role} in ('tpo', 'company')`),
  check("account_invitation_company", sql`(${table.role} = 'company' and ${table.companyId} is not null) or (${table.role} = 'tpo' and ${table.companyId} is null)`),
  index("account_invitations_email_idx").on(table.email),
]);
