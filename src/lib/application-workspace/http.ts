import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import type { ResumeIdentity } from "../resumes/types";
import { ResumePdfError } from "../resumes/pdf";
import type { TailoredCv } from "../../db/schema/profile-types";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";
import { resumeReviewInputSchema, resumeSaveInputSchema, resumeUsedInputSchema, workspaceDetailPatchSchema } from "./schemas";
import type { ApplicationWorkspaceStore } from "./store";

export function createApplicationWorkspaceHandlers(dependencies: { requireSession(): Promise<WorkspaceActor>; store(): ApplicationWorkspaceStore; createPdf(resume: TailoredCv, identity: ResumeIdentity): Promise<Uint8Array> }) {
  async function run(id: string, work: (actor: WorkspaceActor) => Promise<unknown>) {
    try {
      const actor = await dependencies.requireSession();
      if (actor.role !== "student") throw new DashboardError("WORKSPACE_FORBIDDEN", "This action requires a student account.", 403);
      z.uuid().parse(id);
      const result = await work(actor);
      return result instanceof Response ? result : Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) { return workspaceErrorResponse(error); }
  }
  return {
    getWorkspace: (id: string) => run(id, (actor) => dependencies.store().read(actor, id)),
    patchWorkspace: (request: Request, id: string) => run(id, async (actor) => dependencies.store().patch(actor, id, workspaceDetailPatchSchema.parse(await readWorkspaceJson(request)))),
    postReview: (request: Request, id: string) => run(id, async (actor) => dependencies.store().reviewResume(actor, id, resumeReviewInputSchema.parse(await readWorkspaceJson(request)))),
    postResume: (request: Request, id: string) => run(id, async (actor) => dependencies.store().saveResume(actor, id, resumeSaveInputSchema.parse(await readWorkspaceJson(request)))),
    postUsed: (request: Request, id: string) => run(id, async (actor) => dependencies.store().useResume(actor, id, resumeUsedInputSchema.parse(await readWorkspaceJson(request)))),
    getPdf: (id: string, versionId: string) => run(id, async (actor) => {
      z.uuid().parse(versionId);
      const version = await dependencies.store().readResumeVersion(actor, id, versionId);
      let pdf: Uint8Array;
      try { pdf = await dependencies.createPdf(version.resume, version.identity); }
      catch (error) {
        if (error instanceof ResumePdfError) throw new DashboardError(`RESUME_PDF_${error.code}`, error.message, error.code === "FONT_UNAVAILABLE" ? 503 : 422);
        throw error;
      }
      return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="resume-${id}-v${version.version ?? 1}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }),
  };
}
