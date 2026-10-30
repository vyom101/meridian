import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";
import { companyJobCreateRequestSchema, companyJobUpdateSchema } from "./schemas";
import type { CompanyJobsStore } from "./store";

export function createCompanyJobHandlers(dependencies: { requireSession(): Promise<WorkspaceActor>; store(): CompanyJobsStore }) {
  async function run(operation: (actor: WorkspaceActor) => Promise<unknown>) {
    try {
      const actor = await dependencies.requireSession();
      if (actor.role !== "company") throw new DashboardError("COMPANY_JOB_FORBIDDEN", "This action requires an assigned company account.", 403);
      return Response.json(await operation(actor), { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return workspaceErrorResponse(error); }
  }
  return {
    get: () => run(async (actor) => ({ jobs: await dependencies.store().list(actor) })),
    post: (request: Request) => run(async (actor) => dependencies.store().create(actor, companyJobCreateRequestSchema.parse(await readWorkspaceJson(request)))),
    patch: (request: Request, id: string) => run(async (actor) => {
      z.uuid().parse(id);
      return dependencies.store().update(actor, id, companyJobUpdateSchema.parse(await readWorkspaceJson(request)));
    }),
  };
}
