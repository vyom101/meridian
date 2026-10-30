import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { isSameAppOrigin } from "../http/origin";
import { applicationCreateSchema, applicationCvSchema, applicationPatchSchema, profileWriteSchema, type WorkspaceActor } from "./schemas";
import type { WorkspaceStore } from "./store";

const maxBodyBytes = 256 * 1024;

export async function readWorkspaceJson(request: Request, options: { maxBytes?: number } = {}): Promise<unknown> {
  const bodyLimit = options.maxBytes ?? maxBodyBytes;
  try { new URL(request.headers.get("origin") ?? ""); }
  catch { throw new DashboardError("WORKSPACE_ORIGIN", "Refresh this page before saving changes.", 403); }
  if (!isSameAppOrigin(request)) {
    throw new DashboardError("WORKSPACE_ORIGIN", "Changes must be submitted from this app.", 403);
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new DashboardError("WORKSPACE_CONTENT_TYPE", "Submit changes as JSON.", 415);
  }
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > bodyLimit)) {
    throw new DashboardError("WORKSPACE_TOO_LARGE", "This submission is too large. Shorten it and retry.", 413);
  }
  const reader = request.body?.getReader();
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  if (reader) {
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > bodyLimit) {
          await reader.cancel();
          throw new DashboardError("WORKSPACE_TOO_LARGE", "This submission is too large. Shorten it and retry.", 413);
        }
        chunks.push(part.value);
      }
    } finally { reader.releaseLock(); }
  }
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); }
  catch { throw new DashboardError("WORKSPACE_INVALID_JSON", "The submitted data is not valid JSON.", 400); }
}

export function workspaceErrorResponse(error: unknown) {
  const known = error instanceof DashboardError ? error
    : error instanceof z.ZodError ? new DashboardError("WORKSPACE_INVALID", "Check the submitted fields and try again.", 400)
    : new DashboardError("WORKSPACE_UNAVAILABLE", "Your records could not be saved or loaded. Retry after checking the database connection.", 503);
  return Response.json({ error: { code: known.code, message: known.message } }, { status: known.status, headers: { "Cache-Control": "no-store" } });
}

export function createWorkspaceHandlers(dependencies: { requireSession(): Promise<WorkspaceActor>; store(): WorkspaceStore }) {
  async function run(operation: (actor: WorkspaceActor) => Promise<unknown>) {
    try {
      const actor = await dependencies.requireSession();
      if (actor.role !== "student") throw new DashboardError("WORKSPACE_FORBIDDEN", "This action requires a student account.", 403);
      return Response.json(await operation(actor), { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return workspaceErrorResponse(error); }
  }
  return {
    getProfile: () => run(async (actor) => dependencies.store().readProfile(actor)),
    putProfile: (request: Request) => run(async (actor) => {
      const input = profileWriteSchema.parse(await readWorkspaceJson(request));
      return dependencies.store().writeProfile(actor, input);
    }),
    postApplication: (request: Request) => run(async (actor) => {
      const input = applicationCreateSchema.parse(await readWorkspaceJson(request));
      return dependencies.store().createApplication(actor, input);
    }),
    patchApplication: (request: Request, id: string) => run(async (actor) => {
      z.uuid().parse(id);
      const input = applicationPatchSchema.parse(await readWorkspaceJson(request));
      return dependencies.store().updateApplication(actor, id, input);
    }),
    postApplicationCv: (request: Request, id: string) => run(async (actor) => {
      z.uuid().parse(id);
      const input = applicationCvSchema.parse(await readWorkspaceJson(request));
      return dependencies.store().saveApplicationCv(actor, id, input);
    }),
  };
}
