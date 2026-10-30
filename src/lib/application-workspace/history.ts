import { and, asc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../../db/schema";
import { applicationStageEvents, applicationWorkspaces } from "../../db/schema/application-workspace";
import { jobSources } from "../../db/schema/job-sources";
import { DashboardError } from "../dashboard/read-model";
import type { JobSnapshot } from "./schemas";

export type WorkspaceDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;
export type WorkspaceTransaction = Parameters<Parameters<WorkspaceDatabase["transaction"]>[0]>[0];
export type ApplicationStage = NonNullable<typeof schema.applications.$inferSelect.stage>;
export async function appendStageEvent(tx: WorkspaceTransaction, event: { applicationId: string; fromStage: ApplicationStage | null; toStage: ApplicationStage; source: string; reason: string; occurredAt: Date; eventKey?: string }) {
  if (event.fromStage === event.toStage) return;
  await tx.insert(applicationStageEvents).values(event).onConflictDoNothing({ target: [applicationStageEvents.applicationId, applicationStageEvents.eventKey] });
}

// Caller owns the transaction. Locking the application serializes its private
// versions, detail edits and stage writes without modifying public job data.
export async function ensureApplicationWorkspace(tx: WorkspaceTransaction, studentId: string, applicationId: string, captureReason: JobSnapshot["captureReason"], initialEvent?: { source: string; occurredAt: Date; eventKey?: string }) {
  const [owned] = await tx.select({ application: schema.applications, job: schema.jobs, company: schema.companies })
    .from(schema.applications).innerJoin(schema.jobs, eq(schema.applications.jobId, schema.jobs.id)).leftJoin(schema.companies, eq(schema.jobs.companyId, schema.companies.id))
    .where(and(eq(schema.applications.id, applicationId), eq(schema.applications.studentId, studentId))).for("update", { of: schema.applications });
  if (!owned) throw new DashboardError("APPLICATION_NOT_FOUND", "This application is unavailable for your account.", 404);
  const [existing] = await tx.select().from(applicationWorkspaces).where(eq(applicationWorkspaces.applicationId, applicationId));
  if (existing) return { ...owned, workspace: existing };
  const [source] = await tx.select().from(jobSources).where(eq(jobSources.jobId, owned.job.id)).orderBy(asc(jobSources.importedAt), asc(jobSources.id)).limit(1);
  const now = new Date();
  const snapshot: JobSnapshot = { title: owned.job.title, description: owned.job.jdRawText, companyName: owned.company?.name ?? "Unknown employer", location: owned.job.location,
    workPolicy: owned.job.workPolicy, sourceUrl: source?.sourceUrl ?? null, applyUrl: source?.applyUrl ?? null, capturedAt: now.toISOString(), captureReason };
  const [workspace] = await tx.insert(applicationWorkspaces).values({ applicationId, jobSnapshot: snapshot }).returning();
  await appendStageEvent(tx, { applicationId, fromStage: null, toStage: owned.application.stage ?? "saved", source: captureReason === "application_saved" ? initialEvent?.source ?? "student" : "legacy_baseline",
    reason: captureReason === "application_saved" ? owned.application.lastStageUpdateReason ?? "Application saved." : "Baseline recorded when this workspace was first opened; earlier stage history is unavailable.",
    occurredAt: captureReason === "application_saved" ? initialEvent?.occurredAt ?? owned.application.updatedAt ?? now : now, eventKey: captureReason === "application_saved" ? initialEvent?.eventKey ?? "workspace_baseline" : "workspace_baseline" });
  return { ...owned, workspace };
}
