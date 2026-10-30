CREATE TABLE "app_runtime"."job_discovery_usage" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"minute_started_at" timestamp with time zone NOT NULL,
	"minute_count" integer DEFAULT 0 NOT NULL,
	"day_started_at" timestamp with time zone NOT NULL,
	"day_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."job_feed_boards" (
	"provider" text NOT NULL,
	"board" text NOT NULL,
	"last_attempted_at" timestamp with time zone,
	"last_succeeded_at" timestamp with time zone,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	CONSTRAINT "job_feed_boards_provider_board_pk" PRIMARY KEY("provider","board")
);
--> statement-breakpoint
CREATE TABLE "app_runtime"."job_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"board" text NOT NULL,
	"external_id" text NOT NULL,
	"source_url" text NOT NULL,
	"apply_url" text NOT NULL,
	"canonical_apply_url" text,
	"company_domain" text,
	"last_verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_open" boolean DEFAULT true NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_runtime"."job_discovery_usage" ADD CONSTRAINT "job_discovery_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_runtime"."job_sources" ADD CONSTRAINT "job_sources_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_sources_provider_board_external_idx" ON "app_runtime"."job_sources" USING btree ("provider","board","external_id");--> statement-breakpoint
CREATE INDEX "job_sources_job_idx" ON "app_runtime"."job_sources" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "job_sources_apply_idx" ON "app_runtime"."job_sources" USING btree ("canonical_apply_url");--> statement-breakpoint
CREATE INDEX "job_sources_open_verified_idx" ON "app_runtime"."job_sources" USING btree ("is_open","last_verified_at");