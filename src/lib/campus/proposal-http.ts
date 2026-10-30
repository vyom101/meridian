import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";

export function createCampusProposalHandler(dependencies: { requireSession(): Promise<WorkspaceActor>; confirm(actor: WorkspaceActor, token: string): Promise<unknown> }) {
  return async (request: Request) => {
    try {
      const actor = await dependencies.requireSession();
      if (actor.role !== "tpo" && actor.role !== "company") throw new DashboardError("CAMPUS_FORBIDDEN", "This campus action is unavailable for your account.", 403);
      const { token } = z.strictObject({ token: z.string().min(1).max(500_000) }).parse(await readWorkspaceJson(request, { maxBytes: 600_000 }));
      return Response.json(await dependencies.confirm(actor, token), { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return workspaceErrorResponse(error); }
  };
}
