import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";
import type { CompanyPipelineStore } from "./store";

export function createCompanyPipelineHandlers(dependencies: { requireSession(): Promise<WorkspaceActor>; store(): CompanyPipelineStore }) {
  return {
    async patch(request: Request, id: string) {
      try {
        const actor = await dependencies.requireSession();
        if (actor.role !== "company") throw new DashboardError("COMPANY_PIPELINE_FORBIDDEN", "This action requires an assigned company account.", 403);
        z.uuid().parse(id);
        return Response.json(await dependencies.store().decide(actor, id, await readWorkspaceJson(request)), { headers: { "Cache-Control": "no-store" } });
      } catch (error) { return workspaceErrorResponse(error); }
    },
  };
}
