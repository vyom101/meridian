CREATE SCHEMA IF NOT EXISTS "app_runtime";
--> statement-breakpoint
CREATE TABLE "app_runtime"."account_access" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"google_subject" text,
	"company_id" uuid,
	"disabled" boolean DEFAULT false NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	"profile_complete" boolean DEFAULT false NOT NULL,
	"college_sharing" boolean DEFAULT false NOT NULL,
	CONSTRAINT "account_access_google_subject_unique" UNIQUE("google_subject"),
	CONSTRAINT "account_access_version_positive" CHECK ("app_runtime"."account_access"."session_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."account_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"college_name" text NOT NULL,
	"company_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_invitations_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "account_invitation_role" CHECK ("app_runtime"."account_invitations"."role" in ('tpo', 'company')),
	CONSTRAINT "account_invitation_company" CHECK (("app_runtime"."account_invitations"."role" = 'company' and "app_runtime"."account_invitations"."company_id" is not null) or ("app_runtime"."account_invitations"."role" = 'tpo' and "app_runtime"."account_invitations"."company_id" is null))
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "cgpa" SET DATA TYPE numeric(4, 2);--> statement-breakpoint
ALTER TABLE "app_runtime"."account_access" ADD CONSTRAINT "account_access_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."account_access" ADD CONSTRAINT "account_access_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."account_invitations" ADD CONSTRAINT "account_invitations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_access_company_idx" ON "app_runtime"."account_access" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "account_invitations_email_idx" ON "app_runtime"."account_invitations" USING btree ("email");
