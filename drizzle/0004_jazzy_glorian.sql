CREATE TABLE "app_runtime"."application_resume_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"resume" jsonb NOT NULL,
	"identity" jsonb NOT NULL,
	"review" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_resume_version_unique" UNIQUE("application_id","version"),
	CONSTRAINT "application_resume_content_unique" UNIQUE("application_id","content_hash"),
	CONSTRAINT "application_resume_version_positive" CHECK ("app_runtime"."application_resume_versions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."application_stage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"from_stage" text,
	"to_stage" text NOT NULL,
	"source" text NOT NULL,
	"reason" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event_key" text,
	CONSTRAINT "application_stage_event_key_unique" UNIQUE("application_id","event_key")
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."application_workspaces" (
	"application_id" uuid PRIMARY KEY NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"deadline_at" timestamp with time zone,
	"interview_at" timestamp with time zone,
	"interview_time_zone" text,
	"interview_url" text,
	"interview_location" text,
	"contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"job_snapshot" jsonb NOT NULL,
	"used_resume_version_id" uuid,
	CONSTRAINT "application_workspace_revision_positive" CHECK ("app_runtime"."application_workspaces"."revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "app_runtime"."application_resume_versions" ADD CONSTRAINT "application_resume_versions_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."application_stage_events" ADD CONSTRAINT "application_stage_events_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."application_workspaces" ADD CONSTRAINT "application_workspaces_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_stage_history_idx" ON "app_runtime"."application_stage_events" USING btree ("application_id","occurred_at");