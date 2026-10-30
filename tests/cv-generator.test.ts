import { describe, expect, it } from "vitest";
import { createAtsResumeService, type ResumeTools } from "../src/lib/agents/cv-generator/service";
import { CvGenerationError } from "../src/lib/agents/cv-generator/errors";
import { profile, repositories, studentId, target, validModelResume } from "./fixtures/resume";

function setup(options: { mutate?: (resume: ReturnType<typeof validModelResume>) => void; missingStudent?: boolean; readFailure?: boolean; cacheFailure?: boolean; keywords?: string[]; repos?: typeof repositories; toolStudentId?: string; toolUsername?: string; skipTools?: boolean; cachedRepositories?: unknown; githubFailure?: Error } = {}) {
  let cached: unknown = null;
  let modelUsed = false;
  let githubReads = 0;
  const store = {
    async readStudent() {
      if (options.readFailure) throw new Error("Query failed with private connection details");
      return options.missingStudent ? null : { id: studentId, githubUsername: "student", staticProfile: profile, cachedRepositories: options.cachedRepositories };
    },
    async cacheGithubRepositories(_id: string, _username: string, evidence: unknown) {
      if (options.cacheFailure) throw new Error("Database unavailable");
      cached = evidence;
    },
  };
  const model = {
    async extractKeywords() { return { keywords: options.keywords ?? ["React", "TypeScript", "PostgreSQL", "Docker", "Python", "FastAPI", "Java", "Redis", "Kubernetes", "AWS"] }; },
    async generate(_input: unknown, _keywords: string[], tools: {
      read_user_static_profile: (args: unknown) => Promise<unknown>;
      fetch_github_repos: (args: unknown) => Promise<unknown>;
    }) {
      modelUsed = true;
      if (!options.skipTools) {
        await tools.read_user_static_profile({ user_id: options.toolStudentId ?? studentId });
        await tools.fetch_github_repos({ github_username: options.toolUsername ?? "student" });
      }
      const resume = validModelResume();
      options.mutate?.(resume);
      return resume;
    },
  };
  return { service: createAtsResumeService({ store, model, github: { async fetchGithubRepos() { githubReads++; if (options.githubFailure) throw options.githubFailure; return options.repos ?? repositories; } } }), cached: () => cached, modelUsed: () => modelUsed, githubReads: () => githubReads };
}

describe("Agent 1 resume service", () => {
  it.each([false, true])("allows one grounded correction without refetching GitHub (correction remains unsupported: %s)", async (stillUnsupported) => {
    let fetches = 0;
    let writes = 0;
    let repairs = 0;
    const unsupported = () => {
      const cv = validModelResume();
      cv.experience[0].bullets = ["Accomplished queue automation as measured by 20 students, by implementing Python."];
      return cv;
    };
    const model = {
      async extractKeywords() { return { keywords: ["React", "TypeScript", "PostgreSQL", "Docker", "Python"] }; },
      async generate(_input: unknown, _keywords: string[], tools: ResumeTools) {
        await tools.read_user_static_profile({ user_id: studentId });
        await tools.fetch_github_repos({ github_username: "student" });
        return unsupported();
      },
      async repair(_input: unknown, _keywords: string[], tools: ResumeTools) {
        repairs++;
        await tools.read_user_static_profile({ user_id: studentId });
        await tools.fetch_github_repos({ github_username: "student" });
        return stillUnsupported ? unsupported() : validModelResume();
      },
    };
    const service = createAtsResumeService({ model,
      store: { async readStudent() { return { id: studentId, githubUsername: "student", staticProfile: { ...profile, skills: [...profile.skills, "Python"] } }; }, async cacheGithubRepositories() { writes++; } },
      github: { async fetchGithubRepos() { fetches++; return repositories; } },
    });
    const generated = service.generate(studentId, target);
    if (stillUnsupported) {
      const safe=await generated;
      expect(safe.experience[0].bullets.join(" ")).not.toContain("Python");
      expect(safe.experience[0].company).toBe(profile.past_experience[0].company);
      expect(safe.selected_github_projects).toHaveLength(3);
    }
    else expect((await generated).experience).toEqual(validModelResume().experience);
    expect({ repairs, fetches, writes }).toEqual({ repairs: 1, fetches: 1, writes: 1 });
  });

  it("does not repair provider or evidence-tool failures", async () => {
    let repairs = 0;
    const service = createAtsResumeService({
      model: { async extractKeywords() { return { keywords: ["React"] }; }, async generate() { throw new CvGenerationError("MODEL_RATE_LIMITED", "Retry later."); }, async repair() { repairs++; return validModelResume(); } },
      store: { async readStudent() { return { id: studentId, githubUsername: "student", staticProfile: profile }; }, async cacheGithubRepositories() {} },
      github: { async fetchGithubRepos() { return repositories; } },
    });
    await expect(service.generate(studentId, target)).rejects.toMatchObject({ code: "MODEL_RATE_LIMITED" });
    expect(repairs).toBe(0);
  });
  it("returns validated grounded JSON and computes keyword coverage after caching evidence", async () => {
    const state = setup();
    const result = await state.service.generate(studentId, target);
    expect(result).toMatchObject({ target_role: "Full Stack Developer", ats_match_score: 40, matched_keywords: ["React", "TypeScript", "PostgreSQL", "Docker"] });
    expect(state.cached()).toEqual(repositories);
  });

  it("accepts ordinary UI wording for a sourced React project without treating it as an invented proper name", async () => {
    const state = setup({ mutate: (cv) => { cv.selected_github_projects[0].bullets = ["Accomplished queue UI as measured by 20 students, by implementing React."]; } });
    await expect(state.service.generate(studentId, target)).resolves.toMatchObject({ selected_github_projects: [{ name: "queue" }, { name: "api" }, { name: "insights" }] });
  });

  it("reuses recent, owned GitHub evidence across CV requests without calling GitHub", async () => {
    const recent = repositories.map((repo) => ({ ...repo, fetched_at: new Date().toISOString() }));
    const state = setup({ cachedRepositories: recent, githubFailure: new Error("GitHub quota exhausted") });
    await expect(state.service.generate(studentId, target)).resolves.toMatchObject({ target_role: target.target_role });
    await expect(state.service.generate(studentId, target)).resolves.toMatchObject({ target_role: target.target_role });
    expect(state.githubReads()).toBe(0);
    expect(state.cached()).toBeNull();
  });

  it.each([
    { name: "expired", evidence: () => repositories.map((repo) => ({ ...repo, fetched_at: new Date(Date.now() - 24 * 60 * 60_000 - 1000).toISOString() })) },
    { name: "future-dated", evidence: () => repositories.map((repo) => ({ ...repo, fetched_at: new Date(Date.now() + 60_000).toISOString() })) },
    { name: "a different saved GitHub account", evidence: () => repositories.map((repo) => ({ ...repo, fetched_at: new Date().toISOString(), html_url: repo.html_url.replace("/student/", "/someone-else/") })) },
    { name: "malformed", evidence: () => [{ name: "queue" }] },
    { name: "a non-repository URL", evidence: () => repositories.map((repo) => ({ ...repo, fetched_at: new Date().toISOString(), html_url: repo.html_url + "/issues" })) },
    { name: "credential-bearing URLs", evidence: () => repositories.map((repo) => ({ ...repo, fetched_at: new Date().toISOString(), html_url: repo.html_url.replace("https://", "https://private:secret@") })) },
  ])("refreshes $name cache instead of treating it as current GitHub evidence", async ({ evidence }) => {
    const state = setup({ cachedRepositories: evidence() });
    await state.service.generate(studentId, target);
    expect(state.githubReads()).toBe(1);
    expect(state.cached()).toEqual(repositories);
  });

  it("rejects invalid input and absent students before generation", async () => {
    const state = setup({ missingStudent: true });
    await expect(state.service.generate(studentId, target)).rejects.toMatchObject({ code: "STUDENT_NOT_FOUND" });
    await expect(state.service.generate("not-a-uuid", target)).rejects.toThrow();
    expect(state.modelUsed()).toBe(false);
  });

  it("does not expose database query details when reading a student fails", async () => {
    const state = setup({ readFailure: true });
    await expect(state.service.generate(studentId, target)).rejects.toMatchObject({
      code: "PROFILE_READ_FAILED",
      message: "The student profile could not be loaded. Check the database connection and retry.",
    });
    expect(state.modelUsed()).toBe(false);
  });

  it("accepts supported paraphrases at the start of each sentence", async () => {
    const summary = "Developing React applications with TypeScript. Building applications with PostgreSQL.";
    const state = setup({ mutate: (cv) => { cv.summary = summary; } });
    expect(await state.service.generate(studentId, target)).toMatchObject({ summary });
  });

  it("does not produce a successful result when write-back fails", async () => {
    await expect(setup({ cacheFailure: true }).service.generate(studentId, target)).rejects.toThrow();
  });

  it.each([
    { name: "fabricated employer", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.experience[0].company = "Invented Inc"; } },
    { name: "fabricated project", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.selected_github_projects[0].url = "https://github.com/another/secret"; } },
    { name: "unsupported project technology", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.selected_github_projects[0].technologies.push("Kubernetes"); } },
    { name: "unsupported skill", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.skills_categorized.tools.push("AWS"); } },
    { name: "invented performance metric", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.selected_github_projects[0].bullets = ["Accomplished faster responses as measured by 99% improvement, by implementing React."]; } },
    { name: "changed degree", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.education[0].degree = "Ph.D."; } },
    { name: "non-XYZ bullet", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.experience[0].bullets = ["Made an application."]; } },
    { name: "duplicate project", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.selected_github_projects[1] = cv.selected_github_projects[0]; } },
    { name: "invented summary employer", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.summary = "Former Principal Engineer at Fabricated Corp, building applications with React."; } },
    { name: "technology absent from the JD and source", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.experience[0].bullets = ["Accomplished queue automation as measured by 20 students, by implementing Rust and Solidity."]; } },
    { name: "lowercase unsupported technology", mutate: (cv: ReturnType<typeof validModelResume>) => { cv.selected_github_projects[0].bullets = ["Accomplished queue automation as measured by 20 students, by implementing rust."]; } },
  ])("rejects $name", async ({ mutate }) => {
    await expect(setup({ mutate }).service.generate(studentId, target)).rejects.toMatchObject({ code: "UNSUPPORTED_RESUME" });
  });

  it("rejects keywords absent from the actual JD", async () => {
    await expect(setup({ keywords: ["COBOL"] }).service.generate(studentId, target)).rejects.toMatchObject({ code: "INVALID_KEYWORDS" });
  });

  it("rejects empty keywords after trimming", async () => {
    await expect(setup({ keywords: ["React", " "] }).service.generate(studentId, target)).rejects.toMatchObject({ code: "INVALID_KEYWORDS" });
  });

  it("uses fewer projects when fewer repositories are actually available", async () => {
    const state = setup({ repos: repositories.slice(0, 1), mutate: (cv) => { cv.selected_github_projects = cv.selected_github_projects.slice(0, 1); } });
    const result = await state.service.generate(studentId, target);
    expect(result).toMatchObject({ selected_github_projects: [{ name: "queue" }] });
  });

  it.each([
    { toolStudentId: "10000000-0000-4000-8000-000000000002" },
    { toolUsername: "another-student" },
  ])("blocks model tool access to another account", async (options) => {
    const state = setup(options);
    await expect(state.service.generate(studentId, target)).rejects.toMatchObject({ code: "FORBIDDEN_TOOL_ACCESS" });
    expect(state.cached()).toBeNull();
  });

  it("rejects a model that skips evidence tools", async () => {
    await expect(setup({ skipTools: true }).service.generate(studentId, target)).rejects.toMatchObject({ code: "MISSING_TOOL_EVIDENCE" });
  });

  it("returns no invented projects for an empty GitHub account", async () => {
    const state = setup({ repos: [], mutate: (cv) => { cv.selected_github_projects = []; } });
    expect(await state.service.generate(studentId, target)).toMatchObject({ selected_github_projects: [] });
    expect(state.cached()).toEqual([]);
  });
});
