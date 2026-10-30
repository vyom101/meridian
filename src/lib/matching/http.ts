import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { jobSearchSchema } from "../jobs/config";
import { JobsError } from "../jobs/types";
import type { JobSearch, PublicJob } from "../jobs/types";
import { rankJobs } from "./engine";
import type { StudentMatchEvidence } from "./types";

export const matchingOptionsSchema = z.strictObject({
  level: z.enum(["student", "internship", "entry_level", "all"]).default("student"),
  showIneligible: z.boolean().default(false),
});
const searchSchema = jobSearchSchema.omit({ page: true }).extend(matchingOptionsSchema.shape).strict();
const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };

export function createMatchingHandlers(dependencies: {
  requireSession(): Promise<{ userId: string; role: string }>;
  readEvidence(userId: string): Promise<StudentMatchEvidence>;
  querySaved(search: JobSearch): Promise<PublicJob[]>;
}) {
  return {
    async get(request: Request) {
      try {
        const account = await dependencies.requireSession();
        if (account.role !== "student") throw new JobsError("MATCHING_STUDENT_REQUIRED", "Sign in as a student to view personal matches.", 403);
        const params = new URL(request.url).searchParams;
        for (const key of params.keys()) {
          if (!["q", "location", "level", "showIneligible"].includes(key) || params.getAll(key).length !== 1) throw new JobsError("MATCHING_FILTER_INVALID", "Use one supported value for each matching filter.");
        }
        const boolean = params.get("showIneligible");
        if (boolean !== null && boolean !== "true" && boolean !== "false") throw new JobsError("MATCHING_FILTER_INVALID", "Choose whether to include unmet criteria.");
        const search = searchSchema.parse({ query: params.get("q") ?? undefined, location: params.get("location") ?? undefined,
          level: params.get("level") ?? undefined, showIneligible: boolean === "true" });
        const evidence = await dependencies.readEvidence(account.userId);
        const candidates = new Map<string, PublicJob>();
        let scanned = 0, limited = false;
        for (let page = 1; page <= 4; page++) {
          const saved = (await dependencies.querySaved({ query: search.query, location: search.location, page })).slice(0, 25);
          scanned += saved.length;
          for (const job of saved) if (job.isOpen || job.needsRecheck) candidates.set(job.id, job);
          if (saved.length < 25) break;
          if (page === 4) limited = true;
        }
        return Response.json({ jobs: rankJobs([...candidates.values()], evidence, search), scanned, limited }, { headers });
      } catch (error) {
        const known = error instanceof JobsError || error instanceof DashboardError ? error
          : error instanceof z.ZodError ? new JobsError("MATCHING_FILTER_INVALID", "Check the matching filters and try again.")
          : new JobsError("MATCHING_UNAVAILABLE", "Personal matches could not be loaded. Try again shortly.", 503);
        return Response.json({ jobs: [], scanned: 0, limited: false, error: { code: known.code, message: known.message } }, { status: known.status, headers });
      }
    },
  };
}
