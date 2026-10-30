import "server-only";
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

/** Trusted server callers must supply the authenticated student/TPO ID. */
export async function runScout(userId: string, query: string, onProgress?: (message: string) => void) {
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
export async function runCombinedScout(userId: string, query: string, onProgress?: (message: string) => void) {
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
  }).run(userId, query);
}
