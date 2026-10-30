CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TYPE "public"."application_source" AS ENUM('college_tpo', 'direct_portal', 'cold_outreach');--> statement-breakpoint
CREATE TYPE "public"."application_stage" AS ENUM('saved', 'applied', 'oa_received', 'interview_scheduled', 'offer_received', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."company_work_policy" AS ENUM('remote', 'hybrid', 'onsite', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."job_channel" AS ENUM('on_campus_tpo', 'direct_off_campus');--> statement-breakpoint
CREATE TYPE "public"."job_work_policy" AS ENUM('remote', 'hybrid', 'onsite');--> statement-breakpoint
CREATE TYPE "public"."seniority_level" AS ENUM('cxo', 'vp', 'director', 'manager', 'recruiter', 'ic');--> statement-breakpoint
CREATE TYPE "public"."tpo_stage" AS ENUM('lead_discovered_in_datalake', 'contacted', 'jd_shared', 'dates_finalized', 'drive_completed');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('student', 'tpo', 'company_rep');--> statement-breakpoint
CREATE TABLE "applications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"student_id" uuid,
	"job_id" uuid,
	"applied_via" "application_source",
	"stage" "application_stage",
	"tailored_cv_json" jsonb,
	"tailored_cv_pdf_url" text,
	"gmail_thread_id" text,
	"last_stage_update_reason" text,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "college_company_Outreach" (
	"id" uuid PRIMARY KEY NOT NULL,
	"college_name" text NOT NULL,
	"company_id" uuid,
	"primary_contact_id" uuid,
	"tpo_stage" "tpo_stage",
	"notes" text,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"headcount_range" text,
	"hq_location" text,
	"work_policy" "company_work_policy",
	"industry_tags" text[],
	"discovered_by_user_id" uuid,
	"last_enriched_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "companies_domain_unique" UNIQUE("domain")
);
--> statement-breakpoint
CREATE TABLE "contacts_and_alumni" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid,
	"full_name" text NOT NULL,
	"job_title" text NOT NULL,
	"seniority_level" "seniority_level",
	"email" text,
	"linkedin_url" text NOT NULL,
	"location" text,
	"is_alumni" boolean DEFAULT false,
	"alumni_college_name" text,
	"alumni_graduation_year" integer,
	"source_query" text,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "contacts_and_alumni_linkedin_url_unique" UNIQUE("linkedin_url")
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid,
	"title" text NOT NULL,
	"jd_raw_text" text NOT NULL,
	"extracted_ats_keywords" text[],
	"channel" "job_channel",
	"location" text,
	"work_policy" "job_work_policy",
	"jd_embedding" vector(1536),
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" "user_role",
	"full_name" text NOT NULL,
	"email" text NOT NULL,
	"college_name" text NOT NULL,
	"graduation_year" integer,
	"cgpa" numeric(3, 2),
	"github_username" text,
	"linkedin_url" text,
	"static_profile_json" jsonb,
	"github_cached_repos_json" jsonb,
	"gmail_oauth_refresh_token" text,
	"profile_embedding" vector(1536),
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "college_company_Outreach" ADD CONSTRAINT "college_company_Outreach_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "college_company_Outreach" ADD CONSTRAINT "college_company_Outreach_primary_contact_id_contacts_and_alumni_id_fk" FOREIGN KEY ("primary_contact_id") REFERENCES "public"."contacts_and_alumni"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_discovered_by_user_id_users_id_fk" FOREIGN KEY ("discovered_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts_and_alumni" ADD CONSTRAINT "contacts_and_alumni_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "applications_student_stage_idx" ON "applications" USING btree ("student_id","stage");--> statement-breakpoint
CREATE INDEX "applications_job_stage_idx" ON "applications" USING btree ("job_id","stage");--> statement-breakpoint
CREATE INDEX "applications_gmail_thread_idx" ON "applications" USING btree ("gmail_thread_id");--> statement-breakpoint
CREATE INDEX "outreach_college_stage_idx" ON "college_company_Outreach" USING btree ("college_name","tpo_stage");--> statement-breakpoint
CREATE INDEX "outreach_company_idx" ON "college_company_Outreach" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "outreach_primary_contact_idx" ON "college_company_Outreach" USING btree ("primary_contact_id");--> statement-breakpoint
CREATE INDEX "companies_scout_filters_idx" ON "companies" USING btree ("hq_location","headcount_range","work_policy");--> statement-breakpoint
CREATE INDEX "companies_industry_tags_idx" ON "companies" USING gin ("industry_tags");--> statement-breakpoint
CREATE INDEX "companies_discovered_by_idx" ON "companies" USING btree ("discovered_by_user_id");--> statement-breakpoint
CREATE INDEX "contacts_company_idx" ON "contacts_and_alumni" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "contacts_alumni_college_idx" ON "contacts_and_alumni" USING btree ("alumni_college_name");--> statement-breakpoint
CREATE INDEX "contacts_location_seniority_idx" ON "contacts_and_alumni" USING btree ("location","seniority_level");--> statement-breakpoint
CREATE INDEX "jobs_company_channel_idx" ON "jobs" USING btree ("company_id","channel");--> statement-breakpoint
CREATE INDEX "jobs_jd_embedding_idx" ON "jobs" USING hnsw ("jd_embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "users_college_role_idx" ON "users" USING btree ("college_name","role");--> statement-breakpoint
CREATE INDEX "users_profile_embedding_idx" ON "users" USING hnsw ("profile_embedding" vector_cosine_ops);
