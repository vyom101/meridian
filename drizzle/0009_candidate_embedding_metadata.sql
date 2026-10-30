CREATE TABLE "app_runtime"."job_embedding_metadata" (
	"job_id" uuid PRIMARY KEY NOT NULL,
	"model_key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"native_dimensions" integer NOT NULL,
	"storage_dimensions" integer NOT NULL,
	"input_limited" boolean DEFAULT false NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."profile_embedding_metadata" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"model_key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"native_dimensions" integer NOT NULL,
	"storage_dimensions" integer NOT NULL,
	"input_limited" boolean DEFAULT false NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_runtime"."job_embedding_metadata" ADD CONSTRAINT "job_embedding_metadata_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."profile_embedding_metadata" ADD CONSTRAINT "profile_embedding_metadata_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;