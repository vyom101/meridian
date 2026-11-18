import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { isSameAppOrigin } from "../http/origin";
import { jobSearchSchema } from "./config";
import type { createJobsService } from "./service";
import { JobsError } from "./types";

type JobService = Pick<ReturnType<typeof createJobsService>, "list" | "refresh">;
const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };

async function readSearchBody(request: Request) {
  try { new URL(request.headers.get("origin") ?? ""); }
  catch { throw new JobsError("JOB_ORIGIN_REQUIRED", "Refresh this page before searching again.", 403); }
  if (!isSameAppOrigin(request)) throw new JobsError("JOB_ORIGIN_INVALID", "Start searches from this app.", 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new JobsError("JOB_JSON_REQUIRED", "Submit a JSON search request.", 415);
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > 4096)) throw new JobsError("JOB_BODY_TOO_LARGE", "Shorten the search and try again.", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new JobsError("JOB_JSON_REQUIRED", "Submit a JSON search request.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 4096) { await reader.cancel(); throw new JobsError("JOB_BODY_TOO_LARGE", "Shorten the search and try again.", 413); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new JobsError("JOB_JSON_INVALID", "The search request is not valid JSON."); }
}

function errorResponse(error: unknown) {
  const known = error instanceof JobsError || error instanceof DashboardError ? error
    : error instanceof z.ZodError ? new JobsError("JOB_SEARCH_INVALID", "Check the search fields and try again.")
    : new JobsError("JOBS_UNAVAILABLE", "Jobs could not be loaded. Check the database connection and retry.", 503);
  return Response.json({ jobs: [], errors: [known.message], refreshedAt: new Date().toISOString(), error: { code: known.code, message: known.message } }, { status: known.status, headers });
}

export function createJobsHandlers(dependencies: { requireSession(): Promise<{ userId: string }>; service(refresh: boolean): JobService }) {
  return {
    async get(request: Request) {
      try {
        await dependencies.requireSession();
        const params = new URL(request.url).searchParams;
        if (["q", "location", "page"].some((name) => params.getAll(name).length > 1)) throw new JobsError("JOB_SEARCH_INVALID", "Use one value for each search field.");
        const search = jobSearchSchema.parse({ query: params.get("q") ?? undefined, location: params.get("location") ?? undefined, page: params.has("page") ? Number(params.get("page")) : 1 });
        return Response.json(await dependencies.service(false).list(search), { headers });
      } catch (error) { return errorResponse(error); }
    },
    async post(request: Request) {
      try {
        const actor = await dependencies.requireSession();
        const search = jobSearchSchema.omit({ page: true }).parse(await readSearchBody(request));
        return Response.json(await dependencies.service(true).refresh(actor.userId, search), { headers });
      } catch (error) { return errorResponse(error); }
    },
  };
}
