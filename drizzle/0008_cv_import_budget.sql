CREATE TABLE "app_runtime"."profile_import_usage" (
	"student_id" uuid PRIMARY KEY NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"attempts" integer NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	CONSTRAINT "profile_import_attempts" CHECK ("app_runtime"."profile_import_usage"."attempts" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "app_runtime"."profile_import_usage" ADD CONSTRAINT "profile_import_usage_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;