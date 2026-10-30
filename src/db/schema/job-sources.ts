import { boolean, index, integer, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { jobs, users } from "./tables";

const appRuntime = pgSchema("app_runtime");

// A posting can have multiple public sources; private manual provenance is never merged.
export const jobSources = appRuntime.table("job_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  board: text("board").notNull(),
  externalId: text("external_id").notNull(),
  sourceUrl: text("source_url").notNull(),
  applyUrl: text("apply_url").notNull(),
  canonicalApplyUrl: text("canonical_apply_url"),
  companyDomain: text("company_domain"),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }).notNull().defaultNow(),
  isOpen: boolean("is_open").notNull().default(true),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("job_sources_provider_board_external_idx").on(table.provider, table.board, table.externalId),
  index("job_sources_job_idx").on(table.jobId),
  index("job_sources_apply_idx").on(table.canonicalApplyUrl),
  index("job_sources_open_verified_idx").on(table.isOpen, table.lastVerifiedAt),
]);

// Also used for bounded search pages, keyed by a hash of query/location (never credentials).
export const jobFeedBoards = appRuntime.table("job_feed_boards", {
  provider: text("provider").notNull(),
  board: text("board").notNull(),
  lastAttemptedAt: timestamp("last_attempted_at", { withTimezone: true }),
  lastSucceededAt: timestamp("last_succeeded_at", { withTimezone: true }),
  leaseId: uuid("lease_id"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
}, (table) => [primaryKey({ columns: [table.provider, table.board] })]);

// Locked per user before each paid request, including fallback and failed requests.
export const jobDiscoveryUsage = appRuntime.table("job_discovery_usage", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  minuteStartedAt: timestamp("minute_started_at", { withTimezone: true }).notNull(),
  minuteCount: integer("minute_count").notNull().default(0),
  dayStartedAt: timestamp("day_started_at", { withTimezone: true }).notNull(),
  dayCount: integer("day_count").notNull().default(0),
});
