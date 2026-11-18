import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { configuredSearchKeys, readJobFeeds, readJoobleCountry } from "./config";
import { createJobsHandlers } from "./http";
import { createJobsService } from "./service";
import { createJobsStore } from "./store";
import { JobsError, type JobSearch } from "./types";
import { personalizeJobsForAccount } from "../matching/server";

function configuredService(refresh: boolean) {
  return createJobsService({ store: createJobsStore(getDb()), feeds: refresh ? readJobFeeds() : [], keys: refresh ? configuredSearchKeys() : {}, joobleCountry: refresh ? readJoobleCountry() : undefined });
}

export const jobsHandlers = createJobsHandlers({
  requireSession: requireWorkspaceSession,
  service: configuredService,
});

/** Entry point for trusted server agents; the active account still owns the request. */
export async function refreshJobsForAccount(userId: string, search: JobSearch) {
  const account = await requireWorkspaceSession();
  if (account.userId !== userId) throw new JobsError("JOB_ACCOUNT_MISMATCH", "Search jobs from your signed-in workspace.", 403);
  const found = await configuredService(true).refresh(account.userId, search);
  return account.role === "student" ? { ...found, jobs: await personalizeJobsForAccount(account.userId, found.jobs, { query: search.query }) } : found;
}

/** Daily scheduled refresh: re-checks employer boards so closed roles leave the catalog. */
export async function refreshEmployerBoardsOnSchedule() {
  return createJobsService({ store: createJobsStore(getDb()), feeds: readJobFeeds(), keys: {} }).refreshEmployerBoards();
}
