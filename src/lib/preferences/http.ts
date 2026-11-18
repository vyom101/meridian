import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";
import { careerPreferencesSchema } from "./schema";
import type { PreferencesStore } from "./store";

export function createPreferencesHandlers(dependencies: { requireSession(): Promise<WorkspaceActor>; store(): Pick<PreferencesStore, "read" | "write"> }) {
  async function run(operation: (actor: WorkspaceActor) => Promise<unknown>) {
    try {
      const actor = await dependencies.requireSession();
      if (actor.role !== "student") throw new DashboardError("WORKSPACE_FORBIDDEN", "Preferences belong to a student account.", 403);
      return Response.json({ preferences: await operation(actor) }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return workspaceErrorResponse(error); }
  }
  return {
    get: () => run((actor) => dependencies.store().read(actor.userId)),
    put: (request: Request) => run(async (actor) => {
      const input = z.strictObject({ preferences: careerPreferencesSchema }).parse(await readWorkspaceJson(request, { maxBytes: 16 * 1024 }));
      return dependencies.store().write(actor.userId, input.preferences);
    }),
  };
}
