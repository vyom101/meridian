import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../../../db/schema";
import { CvGenerationError } from "./errors";
import { githubEvidenceSchema, githubUsernameSchema } from "./schemas";
import { z } from "zod";
import type { ResumeStore } from "./service";

export type ResumeDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;
export function createResumeStore(db: ResumeDatabase): ResumeStore {
  return {
    async readStudent(studentId) {
      z.uuid().parse(studentId);
      const [row] = await db.select({ id: schema.users.id, githubUsername: schema.users.githubUsername, staticProfile: schema.users.staticProfileJson, cachedRepositories: schema.users.githubCachedReposJson })
        .from(schema.users).where(and(eq(schema.users.id, studentId), eq(schema.users.role, "student"))).limit(1);
      return row ?? null;
    },
    async cacheGithubRepositories(studentId, username, repos) {
      z.uuid().parse(studentId);
      githubUsernameSchema.parse(username);
      const evidence = z.array(githubEvidenceSchema).max(12).parse(repos);
      const updated = await db.update(schema.users).set({ githubCachedReposJson: evidence })
        .where(and(eq(schema.users.id, studentId), eq(schema.users.role, "student"), eq(schema.users.githubUsername, username)))
        .returning({ id: schema.users.id });
      if (updated.length !== 1) throw new CvGenerationError("PROFILE_CHANGED", "The student account or GitHub username changed while collecting evidence. Start again.");
    },
  };
}
