import { z } from "zod";
import { atsResumeSchema } from "../agents/cv-generator/schemas";
import { DashboardError } from "../dashboard/read-model";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";
import { ResumePdfError } from "./pdf";
import type { ResumeIdentity } from "./types";
import type { TailoredCv } from "../../db/schema/profile-types";

/**
 * PDF of a CV the assistant just generated. The name and contact links always come
 * from the signed-in student's own account, never from the request body.
 */
export function createCvPdfHandler(dependencies: {
  requireSession(): Promise<WorkspaceActor>;
  readIdentity(userId: string): Promise<ResumeIdentity | null>;
  createPdf(resume: TailoredCv, identity: ResumeIdentity): Promise<Uint8Array>;
}) {
  return async (request: Request) => {
    try {
      const actor = await dependencies.requireSession();
      if (actor.role !== "student") throw new DashboardError("WORKSPACE_FORBIDDEN", "CV downloads require a student account.", 403);
      const { resume } = z.strictObject({ resume: atsResumeSchema }).parse(await readWorkspaceJson(request, { maxBytes: 200_000 }));
      const identity = await dependencies.readIdentity(actor.userId);
      if (!identity) throw new DashboardError("WORKSPACE_FORBIDDEN", "Your account could not be loaded. Sign in again.", 403);
      let pdf: Uint8Array;
      try { pdf = await dependencies.createPdf(resume as TailoredCv, identity); }
      catch (error) {
        if (error instanceof ResumePdfError) throw new DashboardError(`RESUME_PDF_${error.code}`, error.message, error.code === "FONT_UNAVAILABLE" ? 503 : 422);
        throw error;
      }
      const name = identity.fullName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "placement";
      return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}-cv.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    } catch (error) { return workspaceErrorResponse(error); }
  };
}
