import { boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uuid, vector } from "drizzle-orm/pg-core";
import { applicationSource, applicationStage, companyWorkPolicy, jobChannel, jobWorkPolicy, seniorityLevel, tpoStage, userRole } from "./enums";
import type { GithubRepository, StaticProfile, TailoredCv } from "./profile-types";

// Keep nullability/defaults literal to AGENTS.md Section 2. In particular, only
// users.id is specified to default to gen_random_uuid(); other IDs are supplied.
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  role: userRole("role"),
  fullName: text("full_name").notNull(),
  email: text("email").notNull().unique(),
  collegeName: text("college_name").notNull(),
  graduationYear: integer("graduation_year"),
  cgpa: numeric("cgpa", { precision: 4, scale: 2 }),
  githubUsername: text("github_username"),
  linkedinUrl: text("linkedin_url"),
  staticProfileJson: jsonb("static_profile_json").$type<StaticProfile>(),
  githubCachedReposJson: jsonb("github_cached_repos_json").$type<GithubRepository[]>(),
  // Ciphertext only; src/lib/gmail/crypto.ts binds AES-GCM tokens to the student.
  gmailOauthRefreshToken: text("gmail_oauth_refresh_token"),
  profileEmbedding: vector("profile_embedding", { dimensions: 1536 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("users_college_role_idx").on(table.collegeName, table.role),
  index("users_profile_embedding_idx").using("hnsw", table.profileEmbedding.op("vector_cosine_ops")),
]);

export const companies = pgTable("companies", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  domain: text("domain").unique(),
  headcountRange: text("headcount_range"),
  hqLocation: text("hq_location"),
  workPolicy: companyWorkPolicy("work_policy"),
  industryTags: text("industry_tags").array(),
  discoveredByUserId: uuid("discovered_by_user_id").references(() => users.id),
  lastEnrichedAt: timestamp("last_enriched_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("companies_scout_filters_idx").on(table.hqLocation, table.headcountRange, table.workPolicy),
  index("companies_industry_tags_idx").using("gin", table.industryTags),
  index("companies_discovered_by_idx").on(table.discoveredByUserId),
]);

export const contactsAndAlumni = pgTable("contacts_and_alumni", {
  id: uuid("id").primaryKey(),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  fullName: text("full_name").notNull(),
  jobTitle: text("job_title").notNull(),
  seniorityLevel: seniorityLevel("seniority_level"),
  email: text("email"),
  linkedinUrl: text("linkedin_url").notNull().unique(),
  location: text("location"),
  isAlumni: boolean("is_alumni").default(false),
  alumniCollegeName: text("alumni_college_name"),
  alumniGraduationYear: integer("alumni_graduation_year"),
  sourceQuery: text("source_query"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("contacts_company_idx").on(table.companyId),
  index("contacts_alumni_college_idx").on(table.alumniCollegeName),
  index("contacts_location_seniority_idx").on(table.location, table.seniorityLevel),
]);

export const jobs = pgTable("jobs", {
  id: uuid("id").primaryKey(),
  companyId: uuid("company_id").references(() => companies.id),
  title: text("title").notNull(),
  jdRawText: text("jd_raw_text").notNull(),
  extractedAtsKeywords: text("extracted_ats_keywords").array(),
  channel: jobChannel("channel"),
  location: text("location"),
  workPolicy: jobWorkPolicy("work_policy"),
  jdEmbedding: vector("jd_embedding", { dimensions: 1536 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("jobs_company_channel_idx").on(table.companyId, table.channel),
  index("jobs_jd_embedding_idx").using("hnsw", table.jdEmbedding.op("vector_cosine_ops")),
]);

export const applications = pgTable("applications", {
  id: uuid("id").primaryKey(),
  studentId: uuid("student_id").references(() => users.id),
  jobId: uuid("job_id").references(() => jobs.id),
  appliedVia: applicationSource("applied_via"),
  stage: applicationStage("stage"),
  tailoredCvJson: jsonb("tailored_cv_json").$type<TailoredCv>(),
  tailoredCvPdfUrl: text("tailored_cv_pdf_url"),
  gmailThreadId: text("gmail_thread_id"),
  lastStageUpdateReason: text("last_stage_update_reason"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("applications_student_stage_idx").on(table.studentId, table.stage),
  index("applications_job_stage_idx").on(table.jobId, table.stage),
  index("applications_gmail_thread_idx").on(table.gmailThreadId),
]);

// Capital O is intentional: SQL consumers must quote this table name.
export const collegeCompanyOutreach = pgTable("college_company_Outreach", {
  id: uuid("id").primaryKey(),
  collegeName: text("college_name").notNull(),
  companyId: uuid("company_id").references(() => companies.id),
  primaryContactId: uuid("primary_contact_id").references(() => contactsAndAlumni.id),
  tpoStage: tpoStage("tpo_stage"),
  notes: text("notes"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("outreach_college_stage_idx").on(table.collegeName, table.tpoStage),
  index("outreach_company_idx").on(table.companyId),
  index("outreach_primary_contact_idx").on(table.primaryContactId),
]);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Company = typeof companies.$inferSelect;
export type NewCompany = typeof companies.$inferInsert;
export type Contact = typeof contactsAndAlumni.$inferSelect;
export type NewContact = typeof contactsAndAlumni.$inferInsert;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type Application = typeof applications.$inferSelect;
export type NewApplication = typeof applications.$inferInsert;
export type CollegeCompanyOutreach = typeof collegeCompanyOutreach.$inferSelect;
export type NewCollegeCompanyOutreach = typeof collegeCompanyOutreach.$inferInsert;
