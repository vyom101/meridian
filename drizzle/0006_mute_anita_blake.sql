CREATE TABLE "app_runtime"."browser_capture_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"extension_origin" text NOT NULL,
	"installation_id" uuid NOT NULL,
	"label" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_capture_devices_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."browser_capture_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"capture_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"payload_hash" text NOT NULL,
	"application_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"source_url" text NOT NULL,
	"confirmation" text NOT NULL,
	"stage" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_capture_student_capture_unique" UNIQUE("student_id","capture_id"),
	CONSTRAINT "browser_capture_student_fingerprint_unique" UNIQUE("student_id","fingerprint"),
	CONSTRAINT "browser_capture_confirmation" CHECK ("app_runtime"."browser_capture_events"."confirmation" in ('detected', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."browser_capture_pairings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"extension_origin" text NOT NULL,
	"label" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_capture_pairings_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."campus_drives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"college_name" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"description_origin" text NOT NULL,
	"source_url" text,
	"source_note" text DEFAULT '' NOT NULL,
	"application_url" text,
	"application_instructions" text DEFAULT '' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"application_deadline" timestamp with time zone,
	"time_zone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"min_cgpa" numeric(4, 2),
	"graduation_years" integer[] DEFAULT '{}' NOT NULL,
	"eligibility_notes" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campus_drives_job_id_unique" UNIQUE("job_id"),
	CONSTRAINT "campus_drive_status" CHECK ("app_runtime"."campus_drives"."status" in ('draft','open','closed','completed','cancelled')),
	CONSTRAINT "campus_drive_description_origin" CHECK ("app_runtime"."campus_drives"."description_origin" in ('published','provided')),
	CONSTRAINT "campus_drive_published_source" CHECK ("app_runtime"."campus_drives"."description_origin" <> 'published' or "app_runtime"."campus_drives"."source_url" is not null),
	CONSTRAINT "campus_drive_cgpa" CHECK ("app_runtime"."campus_drives"."min_cgpa" is null or ("app_runtime"."campus_drives"."min_cgpa" >= 0 and "app_runtime"."campus_drives"."min_cgpa" <= 10)),
	CONSTRAINT "campus_drive_revision" CHECK ("app_runtime"."campus_drives"."revision" > 0),
	CONSTRAINT "campus_drive_dates" CHECK ("app_runtime"."campus_drives"."application_deadline" is null or "app_runtime"."campus_drives"."scheduled_at" is null or "app_runtime"."campus_drives"."application_deadline" <= "app_runtime"."campus_drives"."scheduled_at")
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."scout_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid,
	"source_url" text NOT NULL,
	"quote" text NOT NULL,
	"fingerprint" text NOT NULL,
	"discovered_by_user_id" uuid,
	"last_verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_mailboxes" ALTER COLUMN "watch_expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_mailboxes" ADD COLUMN "sync_mode" text DEFAULT 'push' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_mailboxes" ADD COLUMN "connected_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_mailboxes" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_mailboxes" ADD COLUMN "next_poll_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app_runtime"."browser_capture_devices" ADD CONSTRAINT "browser_capture_devices_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."browser_capture_events" ADD CONSTRAINT "browser_capture_events_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."browser_capture_events" ADD CONSTRAINT "browser_capture_events_device_id_browser_capture_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "app_runtime"."browser_capture_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."browser_capture_events" ADD CONSTRAINT "browser_capture_events_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."browser_capture_events" ADD CONSTRAINT "browser_capture_events_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."browser_capture_pairings" ADD CONSTRAINT "browser_capture_pairings_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."campus_drives" ADD CONSTRAINT "campus_drives_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."campus_drives" ADD CONSTRAINT "campus_drives_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."scout_evidence" ADD CONSTRAINT "scout_evidence_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."scout_evidence" ADD CONSTRAINT "scout_evidence_contact_id_contacts_and_alumni_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts_and_alumni"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."scout_evidence" ADD CONSTRAINT "scout_evidence_discovered_by_user_id_users_id_fk" FOREIGN KEY ("discovered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "browser_capture_device_student_idx" ON "app_runtime"."browser_capture_devices" USING btree ("student_id","created_at");--> statement-breakpoint
CREATE INDEX "browser_capture_event_student_date_idx" ON "app_runtime"."browser_capture_events" USING btree ("student_id","created_at");--> statement-breakpoint
CREATE INDEX "browser_capture_pairing_student_idx" ON "app_runtime"."browser_capture_pairings" USING btree ("student_id","created_at");--> statement-breakpoint
CREATE INDEX "campus_drives_college_status_idx" ON "app_runtime"."campus_drives" USING btree ("college_name","status");--> statement-breakpoint
CREATE UNIQUE INDEX "scout_evidence_fingerprint_idx" ON "app_runtime"."scout_evidence" USING btree ("fingerprint");--> statement-breakpoint
CREATE INDEX "scout_evidence_company_idx" ON "app_runtime"."scout_evidence" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "scout_evidence_contact_idx" ON "app_runtime"."scout_evidence" USING btree ("contact_id");--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_mailboxes" ADD CONSTRAINT "gmail_mailboxes_sync_mode" CHECK ("agent_runtime"."gmail_mailboxes"."sync_mode" in ('poll', 'push'));