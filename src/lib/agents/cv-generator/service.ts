import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { GithubFetcher } from "../../github/client";
import { CvGenerationError } from "./errors";
import { validateGroundedResume, validateKeywords } from "./grounding";
import { generationInputSchema, githubEvidenceSchema, githubToolSchema, githubUsernameSchema, profileToolSchema, staticProfileSchema, type AtsResume, type GenerationInput, type GithubEvidence, type StaticProfile } from "./schemas";
import { createEvidenceResume } from "./recovery";
import { logGroundingOutcome, type GroundingOutcome } from "./telemetry";
import type { GroundingReason } from "./errors";
import { GithubApiError } from "./errors";

/** A saved username, or null when the student has none (or saved something that isn't a username). */
export const optionalGithubUsername = (value: unknown) => { const parsed = githubUsernameSchema.safeParse(value); return parsed.success ? parsed.data : null; };
/** GitHub has no such user (or none of their repositories could be read): build the CV from the profile alone. */
export const isMissingGithubAccount = (error: unknown) => error instanceof GithubApiError && error.code === "GITHUB_NOT_FOUND";

export type ResumeStore = {
  readStudent(studentId: string): Promise<{ id: string; githubUsername: string | null; staticProfile: unknown; cachedRepositories?: unknown } | null>;
  cacheGithubRepositories(studentId: string, username: string, repos: GithubEvidence[]): Promise<void>;
};
export type ResumeTools = {
  studentId: string;
  read_user_static_profile(args: unknown): Promise<{ static_profile_json: StaticProfile; github_username: string | null }>;
  fetch_github_repos(args: unknown): Promise<GithubEvidence[]>;
};
export type ResumeModel = {
  extractKeywords(input: GenerationInput): Promise<unknown>;
  generate(input: GenerationInput, keywords: string[], tools: ResumeTools): Promise<unknown>;
  repair?(input: GenerationInput, keywords: string[], tools: ResumeTools): Promise<unknown>;
};

const githubCacheTtlMs = 24 * 60 * 60_000;
export function ownsRepository(repo: GithubEvidence, username: string) {
  const url = new URL(repo.html_url);
  return url.origin === "https://github.com" && !url.username && !url.password && !url.search && !url.hash
    && url.pathname.toLowerCase() === `/${username}/${repo.name}`.toLowerCase();
}
export function reusableRepositories(value: unknown, username: string): GithubEvidence[] | undefined {
  const parsed = z.array(githubEvidenceSchema).min(1).max(12).safeParse(value);
  const now = Date.now();
  if (!parsed.success || parsed.data.some((repo) => {
    const age = now - Date.parse(repo.fetched_at);
    return !ownsRepository(repo, username) || age < 0 || age >= githubCacheTtlMs;
  })) return undefined;
  return parsed.data;
}

export function createAtsResumeService({ store, github, model, keywordCache,onRecovery,onGrounding=logGroundingOutcome }: { store: ResumeStore; github: GithubFetcher; model: ResumeModel;onRecovery?:()=>void;onGrounding?:(outcome:GroundingOutcome)=>void;
  keywordCache?: { load(studentId: string, input: GenerationInput, extract: () => Promise<string[]>): Promise<string[]> } }) {
  return {
    async generate(studentId: string, value: unknown) {
      const State = Annotation.Root({
        studentId: Annotation<string>(),
        value: Annotation<unknown>(),
        input: Annotation<GenerationInput>(),
        profile: Annotation<StaticProfile>(),
        username: Annotation<string | null>(),
        cachedRepositories: Annotation<GithubEvidence[] | undefined>(),
        keywords: Annotation<string[]>(),
        generated: Annotation<unknown>(),
        repositories: Annotation<GithubEvidence[]>(),
        tools: Annotation<ResumeTools>(),
        repairUsed: Annotation<boolean>(),
        result: Annotation<AtsResume>(),
      });
      const graph = new StateGraph(State)
        .addNode("validate_request", (state) => {
          z.uuid().parse(state.studentId);
          return { input: generationInputSchema.parse(state.value) };
        })
        .addNode("load_profile", async (state) => {
          let student: Awaited<ReturnType<ResumeStore["readStudent"]>>;
          try { student = await store.readStudent(state.studentId); }
          catch { throw new CvGenerationError("PROFILE_READ_FAILED", "The student profile could not be loaded. Check the database connection and retry."); }
          if (!student || student.id !== state.studentId) throw new CvGenerationError("STUDENT_NOT_FOUND", "No student profile is available for this account.");
          const parsedProfile = staticProfileSchema.safeParse(student.staticProfile);
          if (!parsedProfile.success) throw new CvGenerationError("INVALID_PROFILE", "Add valid education, experience, certificates, and skills before generating a CV.");
          // GitHub is optional: without it the CV is built from the saved profile alone.
          const username = optionalGithubUsername(student.githubUsername);
          return { profile: parsedProfile.data, username, cachedRepositories: username ? reusableRepositories(student.cachedRepositories, username) : [] };
        })
        .addNode("extract_keywords", async (state) => {
          const extract = async () => validateKeywords(await model.extractKeywords(state.input), state.input);
          const keywords = keywordCache ? await keywordCache.load(state.studentId, state.input, extract) : await extract();
          return { keywords: validateKeywords({ keywords }, state.input) };
        })
        .addNode("generate_with_evidence", async (state) => {
          // These guards belong to this invocation, including when a custom
          // model implementation uses the public callback interface directly.
          let profileRead = false;
          let repoEvidence: GithubEvidence[] | undefined;
          const tools: ResumeTools = {
            studentId: state.studentId,
            async read_user_static_profile(args) {
              if (profileToolSchema.parse(args).user_id !== state.studentId) throw new CvGenerationError("FORBIDDEN_TOOL_ACCESS", "The profile tool is bound to the current student.");
              profileRead = true;
              return { static_profile_json: state.profile, github_username: state.username };
            },
            async fetch_github_repos(args) {
              if (!profileRead) throw new CvGenerationError("INVALID_TOOL_ORDER", "Read the student profile before fetching GitHub evidence.");
              if (repoEvidence) return repoEvidence;
              const username = state.username;
              if (!username) { repoEvidence = []; return repoEvidence; }
              if (githubToolSchema.parse(args).github_username.toLowerCase() !== username.toLowerCase()) throw new CvGenerationError("FORBIDDEN_TOOL_ACCESS", "The GitHub tool is bound to the saved student account.");
              if (state.cachedRepositories) {
                repoEvidence = state.cachedRepositories;
                return repoEvidence;
              }
              let fetched: unknown;
              try { fetched = await github.fetchGithubRepos(username, `${state.input.target_role}\n${state.keywords.join(" ")}`); }
              catch (error) { if (!isMissingGithubAccount(error)) throw error; repoEvidence = []; return repoEvidence; }
              const repos = z.array(githubEvidenceSchema).max(12).parse(fetched);
              if (repos.some((repo) => !ownsRepository(repo, username))) {
                throw new CvGenerationError("INVALID_GITHUB_EVIDENCE", "Repository evidence did not belong to the saved account.");
              }
              try { await store.cacheGithubRepositories(state.studentId, username, repos); }
              catch { throw new CvGenerationError("CACHE_WRITE_FAILED", "GitHub evidence could not be saved. Retry after checking the profile and database connection."); }
              repoEvidence = repos;
              return repos;
            },
          };
          let generated: unknown;
          let repairUsed = false;
          try { generated = await model.generate(state.input, state.keywords, tools); }
          catch (error) {
            if (!(error instanceof CvGenerationError) || error.code !== "INVALID_MODEL_OUTPUT" || !model.repair || !profileRead || !repoEvidence) throw error;
            repairUsed = true;
            generated = await model.repair(state.input, state.keywords, tools);
          }
          if (!profileRead || !repoEvidence) throw new CvGenerationError("MISSING_TOOL_EVIDENCE", "The agent did not complete both required evidence tools.");
          return { generated, repositories: repoEvidence, tools, repairUsed };
        })
        .addNode("ground_resume", async (state) => {
          const reasons:GroundingReason[]=[];
          const report=(outcome:GroundingOutcome["outcome"])=>{ try { onGrounding({outcome,reasons}); } catch { /* Telemetry never blocks a CV. */ } };
          const note=(error:CvGenerationError)=>{ if(error.reason)reasons.push(error.reason); };
          const recover=()=>{
            const result=createEvidenceResume(state.input,state.keywords,state.profile,state.repositories);
            onRecovery?.();
            report("source_only");
            return {result};
          };
          try {
            const result = validateGroundedResume(state.generated, state.input, state.keywords, state.profile, state.repositories);
            report(state.repairUsed?"repaired":"accepted");
            return { result };
          } catch (error) {
            if (!(error instanceof CvGenerationError) || error.code !== "UNSUPPORTED_RESUME" || !model.repair) throw error;
            note(error);
            if(state.repairUsed)return recover();
            // One correction, using this invocation's memoized source tools.
            // The second candidate must pass exactly the same grounding checks.
            const corrected = await model.repair(state.input, state.keywords, state.tools);
            try{const result=validateGroundedResume(corrected, state.input, state.keywords, state.profile, state.repositories);report("repaired");return { result };}
            catch(rejected){
              if(!(rejected instanceof CvGenerationError)||rejected.code!=="UNSUPPORTED_RESUME")throw rejected;
              note(rejected);
              return recover();
            }
          }
        })
        .addEdge(START, "validate_request")
        .addEdge("validate_request", "load_profile")
        .addEdge("load_profile", "extract_keywords")
        .addEdge("extract_keywords", "generate_with_evidence")
        .addEdge("generate_with_evidence", "ground_resume")
        .addEdge("ground_resume", END)
        .compile();
      const state = await graph.invoke({ studentId, value }, { recursionLimit: 7 });
      return state.result;
    },
  };
}
