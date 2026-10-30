import "server-only";
import { getDb } from "../../db/client";
import { createPlacementChatModel, readAgentModelConfig } from "../ai/runtime";
import { requireWorkspaceSession } from "../auth/server";
import { DashboardError } from "../dashboard/read-model";
import { createProfileImportHandler } from "./http";
import { createProfileImportModel } from "./model";
import { createProfileImportService } from "./service";
import { createProfileImportUsageStore } from "./store";

export const importProfile = createProfileImportHandler({ requireSession: requireWorkspaceSession, service: () => {
  // This feature uses the explicitly approved Groq destination. No paid fallback,
  // automatic retry, web search, OCR, document upload or response cache is used.
  const settings = readAgentModelConfig("import", { ...process.env, AI_PROVIDER: "groq", AI_IMPORT_PROVIDER: "groq" });
  if (!settings.apiKey) throw new DashboardError("IMPORT_CONFIGURATION", "CV import is not configured yet. You can enter your details manually.", 503);
  const usage = createProfileImportUsageStore(getDb());
  return createProfileImportService({ reserve: usage.reserve, model: createProfileImportModel(createPlacementChatModel({ ...settings, apiKey: settings.apiKey })) });
} });
