import "server-only";
import { getDb } from "../../../db/client";
import { createPlacementChatModel, readAgentModelConfig } from "../../ai/runtime";
import { createGithubFetcher } from "../../github/client";
import { CvGenerationError } from "./errors";
import { createLangChainResumeModel } from "./model";
import { createAtsResumeService } from "./service";
import { createResumeStore } from "./store";
import { createCvKeywordCache, cvKeywordNamespace } from "./keyword-cache";
import { createCvDraftService } from "./draft-service";
import { createCvDraftStore } from "./draft-store";
import { cvDraftFingerprint } from "./draft-key";
import { CV_EVIDENCE_RULES, CV_GENERATOR_SYSTEM_PROMPT } from "./prompt";

const keywordCache = createCvKeywordCache();

export async function generateReusableTailoredCv(studentId:string,jobId:string,input:unknown,options:{forceNew?:boolean}={}) {
  const settings=readAgentModelConfig("cv");
  if(!settings.apiKey)throw new CvGenerationError("MISSING_CONFIGURATION",`Set ${settings.keyName} to enable the resume generator.`);
  const configured={...settings,apiKey:settings.apiKey};
  const keywordNamespace=cvKeywordNamespace(configured);
  // Bump the contract version after changes to evidence projections or grounding.
  const namespace=cvDraftFingerprint(["cv-draft-v2-evidence-recovery",keywordNamespace,CV_GENERATOR_SYSTEM_PROMPT,CV_EVIDENCE_RULES]);
  const db=getDb();
  return createCvDraftService({store:createResumeStore(db),cache:createCvDraftStore(db),github:createGithubFetcher({token:process.env.GITHUB_TOKEN}),model:createLangChainResumeModel(createPlacementChatModel({...configured,userId:studentId})),namespace,keywordCache:{load:(id,target,extract)=>keywordCache.load(keywordNamespace,id,target,extract)}}).generate(studentId,jobId,input,options);
}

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
