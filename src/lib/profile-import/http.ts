import { DashboardError } from "../dashboard/read-model";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";
import { importRequestSchema } from "./schemas";
import type { createProfileImportService } from "./service";
export function createProfileImportHandler(dependencies: { requireSession(): Promise<WorkspaceActor>; service(): ReturnType<typeof createProfileImportService> }) {
  return async (request: Request): Promise<Response> => {
    try {
      const actor = await dependencies.requireSession();
      if (actor.role !== "student") throw new DashboardError("IMPORT_FORBIDDEN", "Only a signed-in student can import their CV.", 403);
      const input = importRequestSchema.parse(await readWorkspaceJson(request));
      const result = await dependencies.service().import(actor, input);
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return workspaceErrorResponse(error); }
  };
}
