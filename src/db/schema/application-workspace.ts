import { sql } from "drizzle-orm";
import { bigserial, check, index, integer, jsonb, pgSchema, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { applications } from "./tables";
import type { JobSnapshot, PrivateContact } from "../../lib/application-workspace/schemas";
import type { ResumeIdentity, ResumeReview } from "../../lib/resumes/types";
import type { TailoredCv } from "./profile-types";

const appRuntime = pgSchema("app_runtime");
export const applicationWorkspaces = appRuntime.table("application_workspaces", {
  applicationId: uuid("application_id").primaryKey().references(() => applications.id, { onDelete: "cascade" }),
  notes: text("notes").notNull().default(""),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }),
  interviewAt: timestamp("interview_at", { withTimezone: true }),
  interviewTimeZone: text("interview_time_zone"), interviewUrl: text("interview_url"), interviewLocation: text("interview_location"),
  contacts: jsonb("contacts").$type<PrivateContact[]>().notNull().default([]),
  revision: integer("revision").notNull().default(1),
  jobSnapshot: jsonb("job_snapshot").$type<JobSnapshot>().notNull(),
  usedResumeVersionId: uuid("used_resume_version_id"),
}, (table) => [check("application_workspace_revision_positive", sql`${table.revision} > 0`)]);

export const applicationStageEvents = appRuntime.table("application_stage_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  sequence: bigserial("sequence", { mode: "number" }).notNull(),
  applicationId: uuid("application_id").notNull().references(() => applications.id, { onDelete: "cascade" }),
  fromStage: text("from_stage"), toStage: text("to_stage").notNull(), source: text("source").notNull(), reason: text("reason").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(), recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  eventKey: text("event_key"),
}, (table) => [unique("application_stage_event_key_unique").on(table.applicationId, table.eventKey), index("application_stage_history_idx").on(table.applicationId, table.sequence)]);

export const applicationResumeVersions = appRuntime.table("application_resume_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  applicationId: uuid("application_id").notNull().references(() => applications.id, { onDelete: "cascade" }),
  version: integer("version").notNull(), contentHash: text("content_hash").notNull(),
  resume: jsonb("resume").$type<TailoredCv>().notNull(), identity: jsonb("identity").$type<ResumeIdentity>().notNull(),
  review: jsonb("review").$type<ResumeReview>().notNull(), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique("application_resume_version_unique").on(table.applicationId, table.version), unique("application_resume_content_unique").on(table.applicationId, table.contentHash), check("application_resume_version_positive", sql`${table.version} > 0`)]);
