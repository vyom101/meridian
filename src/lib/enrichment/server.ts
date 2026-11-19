import "server-only";
import { getDb } from "../../db/client";
import { createPlacementChatModel, readAgentModelConfig } from "../ai/runtime";
import { createLangChainScoutModel } from "../agents/scout/model";
import { createScoutDiscovery } from "../agents/scout/search";
import { ScoutError } from "../agents/scout/errors";
import { createEnrichmentStore } from "./store";
import { createCompanyEnrichment } from "./service";

/** Scheduled entry point: a few companies per run, inside the function's time limit. No user identity is involved.
 * Background enrichment searches through DeepSeek by default so Serper's limited credits go to students' contact searches. */
export async function enrichCompaniesOnSchedule() {
  const settings = readAgentModelConfig("scout");
  if (!settings.apiKey) throw new ScoutError("SCOUT_MISSING_CONFIGURATION", `Set ${settings.keyName} to enable company enrichment.`);
  const model = createLangChainScoutModel(createPlacementChatModel({ ...settings, apiKey: settings.apiKey }), settings.provider);
  const report = await createCompanyEnrichment({ store: createEnrichmentStore(getDb()), model: { extractCompanyDetails: model.extractCompanyDetails! }, discovery: createScoutDiscovery({ ...process.env, SCOUT_SEARCH_PROVIDER: process.env.ENRICHMENT_SEARCH_PROVIDER?.trim() || "deepseek" }) }).run();
  // Company names are public; this summary is safe to log and return.
  console.log(JSON.stringify({ event: "company_enrichment", ...report }));
  return report;
}
