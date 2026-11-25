import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";
import { driveCreateSchema, drivePatchSchema, driveRequestSchema, outreachCreateSchema, outreachPatchSchema } from "./schemas";
import type { CampusStore } from "./store";

export function createCampusHandlers(dependencies: { requireSession(): Promise<WorkspaceActor>; store(): CampusStore }) {
  async function run(roles: WorkspaceActor["role"][], operation: (actor: WorkspaceActor) => Promise<unknown>) {
    try {
      const actor = await dependencies.requireSession();
      if (!roles.includes(actor.role)) throw new DashboardError("CAMPUS_FORBIDDEN", "This campus action is unavailable for your account.", 403);
      return Response.json(await operation(actor), { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return workspaceErrorResponse(error); }
  }
  return {
    getWorkspace: () => run(["student", "tpo", "company"], (actor) => dependencies.store().readWorkspace(actor)),
    postDrive: (request: Request) => run(["tpo"], async (actor) => {
      const input = driveCreateSchema.parse(await readWorkspaceJson(request));
      return dependencies.store().createDrive(actor, input);
    }),
    patchDrive: (request: Request, id: string) => run(["tpo"], async (actor) => {
      z.uuid().parse(id);
      return dependencies.store().updateDrive(actor, id, drivePatchSchema.parse(await readWorkspaceJson(request)));
    }),
    postDriveRequest: (request: Request) => run(["company"], async (actor) => dependencies.store().requestDrive(actor, driveRequestSchema.parse(await readWorkspaceJson(request)))),
    postOutreach: (request: Request) => run(["tpo"], async (actor) => {
      const input = outreachCreateSchema.parse(await readWorkspaceJson(request));
      return dependencies.store().createOutreach(actor, input);
    }),
    patchOutreach: (request: Request, id: string) => run(["tpo", "company"], async (actor) => {
      z.uuid().parse(id);
      return dependencies.store().updateOutreach(actor, id, outreachPatchSchema.parse(await readWorkspaceJson(request)));
    }),
  };
}
