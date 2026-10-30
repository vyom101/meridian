import "server-only";
import { getDb } from "../../../db/client";
import { createPlacementChatModel, readAgentModelConfig } from "../../ai/runtime";
import { createGithubFetcher } from "../../github/client";
import { CvGenerationError } from "./errors";
import { createLangChainResumeModel } from "./model";
import { createAtsResumeService } from "./service";
import { createResumeStore } from "./store";
import { createCvKeywordCache, cvKeywordNamespace } from "./keyword-cache";

const keywordCache = createCvKeywordCache();

/** Call from trusted server code with the authenticated student's ID. */
export async function generateTailoredCv(studentId: string, input: unknown) {
  const settings = readAgentModelConfig("cv");
  const apiKey = settings.apiKey;
  if (!apiKey) throw new CvGenerationError("MISSING_CONFIGURATION", `Set ${settings.keyName} to enable the resume generator.`);
  const namespace = cvKeywordNamespace({ ...settings, apiKey });
  const service = createAtsResumeService({
    store: createResumeStore(getDb()),
    github: createGithubFetcher({ token: process.env.GITHUB_TOKEN }),
    model: createLangChainResumeModel(createPlacementChatModel({ ...settings, apiKey, userId: studentId })),
    keywordCache: { load: (id, target, extract) => keywordCache.load(namespace, id, target, extract) },
  });
  return service.generate(studentId, input);
}
