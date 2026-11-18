import "server-only";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/client";
import { accountAccess, users } from "../../db/schema";
import { githubEvidenceSchema, staticProfileSchema } from "../agents/cv-generator/schemas";
import { requireWorkspaceSession } from "../auth/server";
import { createJobsStore } from "../jobs/store";
import { JobsError } from "../jobs/types";
import { rankJobs } from "./engine";
import { createMatchingHandlers, matchingOptionsSchema } from "./http";
import type { MatchingJob, MatchingOptions, StudentMatchEvidence } from "./types";

async function readSavedEvidence(userId: string): Promise<StudentMatchEvidence> {
  z.uuid().parse(userId);
  const [row] = await getDb().select({ graduationYear: users.graduationYear, profile: users.staticProfileJson,
    repositories: users.githubCachedReposJson, githubUsername: users.githubUsername })
    .from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id))
    .where(and(eq(users.id, userId), eq(users.role, "student"), eq(accountAccess.disabled, false),
      isNotNull(accountAccess.googleSubject), isNull(accountAccess.companyId))).limit(1);
  if (!row) throw new JobsError("MATCHING_ACCOUNT_REQUIRED", "Your student account no longer has access. Sign in again.", 403);
  const profile = staticProfileSchema.safeParse(row.profile);
  const cached = z.array(githubEvidenceSchema).max(12).safeParse(row.repositories);
  const repositories = cached.success && row.githubUsername ? cached.data.filter((repo) => {
    try { return new URL(repo.html_url).pathname.split("/")[1]?.toLowerCase() === row.githubUsername!.toLowerCase(); }
    catch { return false; }
  }) : [];
  return { graduationYear: row.graduationYear, profile: profile.success ? profile.data : null, repositories };
}

export const matchingHandlers = createMatchingHandlers({
  requireSession: requireWorkspaceSession,
  readEvidence: readSavedEvidence,
  querySaved: (search) => createJobsStore(getDb()).querySaved(search, { includeStale: true }),
});

/** Trusted dashboard/agent integration; identity, role and access are rechecked. */
export async function personalizeJobsForAccount<T extends MatchingJob>(userId: string, jobs: T[], options: MatchingOptions = {}) {
  const account = await requireWorkspaceSession();
  if (account.userId !== userId || account.role !== "student") throw new JobsError("MATCHING_ACCOUNT_MISMATCH", "Open matches from your signed-in student workspace.", 403);
  const filters = matchingOptionsSchema.parse({ level: options.level, showIneligible: options.showIneligible });
  return rankJobs(jobs, await readSavedEvidence(account.userId), { ...filters, ...(options.query ? { query: options.query } : {}) });
}
