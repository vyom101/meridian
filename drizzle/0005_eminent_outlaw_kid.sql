DROP INDEX "app_runtime"."application_stage_history_idx";--> statement-breakpoint
ALTER TABLE "app_runtime"."application_stage_events" ADD COLUMN "sequence" bigserial NOT NULL;--> statement-breakpoint
CREATE INDEX "application_stage_history_idx" ON "app_runtime"."application_stage_events" USING btree ("application_id","sequence");