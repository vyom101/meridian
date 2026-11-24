import { and, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { DashboardError, submittedApplicationStages } from "../dashboard/read-model";
import { companyJobScope } from "../jobs/company-scope";
import { appendStageEvent, ensureApplicationWorkspace } from "../application-workspace/history";
import type { WorkspaceActor } from "../workspace/schemas";
import { companyDecisionReason, companyDecisionStages } from "./decisions";

export { companyDecisionLabels, companyDecisionReason, companyDecisionStages, type CompanyDecisionStage } from "./decisions";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export const companyDecisionSchema = z.strictObject({
  stage: z.enum(companyDecisionStages),
  note: z.string().trim().max(300).optional().transform((value) => value || undefined),
});

const denied = () => new DashboardError("COMPANY_PIPELINE_FORBIDDEN", "This action requires an assigned company account.", 403);
const missing = () => new DashboardError("COMPANY_APPLICATION_NOT_FOUND", "This applicant is unavailable for your company.", 404);

export function createCompanyPipelineStore(db: Database) {
  return {
    async decide(actor: WorkspaceActor, applicationId: string, value: unknown) {
      if (actor.role !== "company") throw denied();
      z.uuid().parse(actor.userId); z.uuid().parse(applicationId);
      const input = companyDecisionSchema.parse(value);
      return db.transaction(async (tx) => {
        // The company grant is read from the database, not trusted from the session.
        const [account] = await tx.select({ companyId: schema.accountAccess.companyId, companyName: schema.companies.name, domain: schema.companies.domain }).from(schema.users)
          .innerJoin(schema.accountAccess, eq(schema.accountAccess.userId, schema.users.id))
          .innerJoin(schema.companies, eq(schema.companies.id, schema.accountAccess.companyId))
          .where(and(eq(schema.users.id, actor.userId), eq(schema.users.role, "company_rep"), eq(schema.accountAccess.disabled, false))).for("share");
        if (!account?.companyId) throw denied();
        // Only a submitted application to one of this company's own visible roles can be decided on.
        const [target] = await tx.select({ studentId: schema.applications.studentId, stage: schema.applications.stage }).from(schema.applications)
          .innerJoin(schema.jobs, eq(schema.jobs.id, schema.applications.jobId))
          .where(and(eq(schema.applications.id, applicationId), eq(schema.jobs.companyId, account.companyId), companyJobScope(tx, account.companyId, account.domain), inArray(schema.applications.stage, submittedApplicationStages)))
          .limit(1);
        if (!target?.studentId) throw missing();
        const { application } = await ensureApplicationWorkspace(tx, target.studentId, applicationId, "first_workspace_open");
        if (application.stage === input.stage) return { applicationId, stage: input.stage, changed: false };
        const reason = companyDecisionReason(account.companyName, input.stage, input.note);
        const occurredAt = new Date();
        await tx.update(schema.applications).set({ stage: input.stage, lastStageUpdateReason: reason, updatedAt: occurredAt }).where(eq(schema.applications.id, applicationId));
        await appendStageEvent(tx, { applicationId, fromStage: application.stage ?? "saved", toStage: input.stage, source: "company", reason, occurredAt });
        return { applicationId, stage: input.stage, changed: true };
      });
    },
  };
}
export type CompanyPipelineStore = ReturnType<typeof createCompanyPipelineStore>;
