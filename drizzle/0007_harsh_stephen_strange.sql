CREATE TABLE "agent_runtime"."gmail_connection_guards" (
	"student_id" uuid PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "gmail_connection_version" CHECK ("agent_runtime"."gmail_connection_guards"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_mailboxes" ADD COLUMN "last_error_code" text;--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_connection_guards" ADD CONSTRAINT "gmail_connection_guards_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;