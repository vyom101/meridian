CREATE TABLE "agent_runtime"."cv_drafts" (
	"student_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"draft" jsonb,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cv_drafts_student_id_job_id_pk" PRIMARY KEY("student_id","job_id")
);
--> statement-breakpoint
ALTER TABLE "agent_runtime"."cv_drafts" ADD CONSTRAINT "cv_drafts_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runtime"."cv_drafts" ADD CONSTRAINT "cv_drafts_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;