CREATE SCHEMA "agent_runtime";
--> statement-breakpoint
CREATE TABLE "agent_runtime"."gmail_mailboxes" (
	"student_id" uuid PRIMARY KEY NOT NULL,
	"email_address" text NOT NULL,
	"history_id" text NOT NULL,
	"watch_expires_at" timestamp with time zone NOT NULL,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	"resync_required" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gmail_mailboxes_email_address_unique" UNIQUE("email_address")
);
--> statement-breakpoint
CREATE TABLE "agent_runtime"."gmail_receipts" (
	"student_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"thread_id" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"application_id" uuid,
	"notification" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gmail_receipts_student_id_message_id_pk" PRIMARY KEY("student_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_mailboxes" ADD CONSTRAINT "gmail_mailboxes_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_receipts" ADD CONSTRAINT "gmail_receipts_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runtime"."gmail_receipts" ADD CONSTRAINT "gmail_receipts_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gmail_receipts_student_date_idx" ON "agent_runtime"."gmail_receipts" USING btree ("student_id","created_at");