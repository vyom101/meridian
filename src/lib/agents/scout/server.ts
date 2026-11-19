import "server-only";
import type { ScoutProgress } from "./found";
import { createPlacementChatModel, readAgentModelConfig } from "../../ai/runtime";
import { getDb } from "../../../db/client";
import { createScoutDiscovery } from "./search";
import { ScoutError } from "./errors";
import { createLangChainScoutModel } from "./model";
import { createScoutService } from "./service";
import { createScoutStore } from "./store";
import { createCombinedScoutService } from "./combined";
import { requireWorkspaceSession } from "../../auth/server";
import { createJobsStore } from "../../jobs/store";
import { configuredSearchKeys, readJobFeeds, readJoobleCountry } from "../../jobs/config";
import { personalizeJobsForAccount } from "../../matching/server";
import { createWriteThroughScoutJobs } from "./jobs";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { staticProfileSchema } from "../cv-generator/schemas";
import { createPreferencesStore } from "../../preferences/store";
import type { StudentContext } from "./combined";

/** A student's saved preferences and declared skills; missing data simply means no context. */
async function studentContext(db: ReturnType<typeof getDb>, userId: string): Promise<StudentContext> {
  const [preferences, user] = await Promise.all([
    createPreferencesStore(db).read(userId).catch(() => null),
    db.select({ profile: schema.users.staticProfileJson }).from(schema.users).where(eq(schema.users.id, userId)).limit(1).then((rows) => rows[0]).catch(() => undefined),
  ]);
  const profile = staticProfileSchema.safeParse(user?.profile);
  return { preferences, skills: profile.success ? profile.data.skills.slice(0, 12) : [] };
}

/** Trusted server callers must supply the authenticated student/TPO ID. */
export async function runScout(userId: string, query: string, onProgress?: ScoutProgress) {
  const settings = readAgentModelConfig("scout");
  const apiKey = settings.apiKey;
  if (!apiKey) throw new ScoutError("SCOUT_MISSING_CONFIGURATION", `Set ${settings.keyName} to enable Scout.`);
  const model = createPlacementChatModel({ ...settings, apiKey, userId });
  return createScoutService({
    store: createScoutStore(getDb()),
    model: createLangChainScoutModel(model, settings.provider),
    discovery: createScoutDiscovery(),
    onProgress,
  }).run(userId, query);
}

/** Mixed discovery retains one saved identity and a bounded set of runtime providers. */
export async function runCombinedScout(userId: string, query: string, onProgress?: ScoutProgress) {
  const session = await requireWorkspaceSession();
  if (session.userId !== userId || !["student", "tpo"].includes(session.role)) throw new ScoutError("SCOUT_FORBIDDEN", "Run discovery from your signed-in student or placement officer workspace.");
  const settings = readAgentModelConfig("scout");
  const apiKey = settings.apiKey;
  if (!apiKey) throw new ScoutError("SCOUT_MISSING_CONFIGURATION", `Set ${settings.keyName} to enable Scout.`);
  const db = getDb();
  const jobsStore = createJobsStore(db);
  const jobs = createWriteThroughScoutJobs({ store: jobsStore, keys: configuredSearchKeys(), feeds: readJobFeeds().slice(0, 2), joobleCountry: readJoobleCountry() });
  const model = createPlacementChatModel({ ...settings, apiKey, userId });
  return createCombinedScoutService({
    store: {
      ...createScoutStore(db),
      async queryJobs(search) {
        const found = await jobsStore.querySaved(search);
        return session.role === "student" ? personalizeJobsForAccount(userId, found) : found;
      },
    },
    model: createLangChainScoutModel(model, settings.provider), discovery: createScoutDiscovery(), jobs, onProgress,
    ...(session.role === "student" ? { context: await studentContext(db, userId) } : {}),
  }).run(userId, query);
}
