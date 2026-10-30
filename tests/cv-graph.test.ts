import { describe, expect, it } from "vitest";
import { createPlacementChatModel } from "../src/lib/ai/runtime";
import { createLangChainResumeModel } from "../src/lib/agents/cv-generator/model";
import { createAtsResumeService } from "../src/lib/agents/cv-generator/service";
import { jsonMessage, response, scriptedChat } from "./fixtures/chat";
import { profile, repositories, studentId, target, validModelResume } from "./fixtures/resume";

const keywords = ["React", "TypeScript", "PostgreSQL", "Docker"];

describe("CV graph workflow", () => {
  it.each(["unsupported", "malformed"])("grounds a corrected %s draft with the original sources and only one extra generation call", async (kind) => {
    const invalid = validModelResume();
    invalid.experience[0].bullets = ["Accomplished queue automation as measured by 20 students, by implementing Python."];
    const transport = scriptedChat([
      response([jsonMessage({ keywords })]), response([jsonMessage(kind === "malformed" ? { invalid: true } : invalid)]), response([jsonMessage(validModelResume())]),
    ]);
    let fetches = 0;
    let writes = 0;
    const service = createAtsResumeService({
      store: {
        async readStudent() { return { id: studentId, githubUsername: "student", staticProfile: { ...profile, skills: [...profile.skills, "Python"] } }; },
        async cacheGithubRepositories() { writes++; },
      },
      github: { async fetchGithubRepos() { fetches++; return repositories; } },
      model: createLangChainResumeModel(transport.factory),
    });
    const result = await service.generate(studentId, target);
    expect(result.experience).toEqual(validModelResume().experience);
    expect({ fetches, writes }).toEqual({ fetches: 1, writes: 1 });
    expect(transport.requests).toHaveLength(3);
    const attempts = transport.requests.slice(1).map((request) => (request.input as { type?: string; output?: string }[]).filter((message) => message.type === "function_call_output").map((message) => message.output));
    expect(attempts[1]).toEqual(attempts[0]);
  });
  it("stops before requesting resume JSON when the GitHub cache write fails", async () => {
    const transport = scriptedChat([
      response([jsonMessage({ keywords })]),
    ]);
    const effects: string[] = [];
    const service = createAtsResumeService({
      store: {
        async readStudent() { effects.push("profile"); return { id: studentId, githubUsername: "student", staticProfile: profile }; },
        async cacheGithubRepositories() { effects.push("cache"); throw new Error("private-database-details"); },
      },
      github: { async fetchGithubRepos() { effects.push("github"); return repositories; } },
      model: createLangChainResumeModel(transport.factory),
    });
    await expect(service.generate(studentId, target)).rejects.toMatchObject({ code: "CACHE_WRITE_FAILED" });
    expect(effects).toEqual(["profile", "github", "cache"]);
    expect(transport.requests).toHaveLength(1);
    expect(transport.requests.some((request) => (request.text as { format?: { name?: string } } | undefined)?.format?.name === "tailored_ats_resume")).toBe(false);
  });

  it("recovers a source-based draft without a second correction when a malformed draft's replacement is unsupported", async () => {
    const unsupported = validModelResume();
    unsupported.experience[0].bullets = ["Accomplished queue automation as measured by 20 students, by implementing Python."];
    const transport = scriptedChat([
      response([jsonMessage({ keywords })]), response([jsonMessage({ invalid: true })]), response([jsonMessage(unsupported)]),
    ]);
    const service = createAtsResumeService({
      store: { async readStudent() { return { id: studentId, githubUsername: "student", staticProfile: profile }; }, async cacheGithubRepositories() {} },
      github: { async fetchGithubRepos() { return repositories; } }, model: createLangChainResumeModel(transport.factory),
    });
    const result=await service.generate(studentId,target);
    expect(result.experience[0].bullets.join(" ")).not.toContain("Python");
    expect(result.experience[0].company).toBe(profile.past_experience[0].company);
    expect(transport.requests).toHaveLength(3);
  });

  it("rejects unsupported JD keywords before invoking any evidence tools", async () => {
    const transport = scriptedChat([response([jsonMessage({ keywords: ["COBOL"] })])]);
    let evidenceUsed = false;
    const service = createAtsResumeService({
      store: {
        async readStudent() { return { id: studentId, githubUsername: "student", staticProfile: profile }; },
        async cacheGithubRepositories() { evidenceUsed = true; },
      },
      github: { async fetchGithubRepos() { evidenceUsed = true; return repositories; } },
      model: createLangChainResumeModel(transport.factory),
    });
    await expect(service.generate(studentId, target)).rejects.toMatchObject({ code: "INVALID_KEYWORDS" });
    expect(evidenceUsed).toBe(false);
    expect(transport.requests).toHaveLength(1);
  });

  it("keeps simultaneous student identities, histories and cache writes isolated on one shared model", async () => {
    const secondId = "10000000-0000-4000-8000-000000000002";
    const secondProfile = { ...profile, education: profile.education.map((education) => ({ ...education, institution: "Second College" })) };
    const secondRepos = repositories.map((repo) => ({ ...repo, html_url: repo.html_url.replace("/student/", "/second-student/") }));
    const secondResume = validModelResume();
    secondResume.education = secondProfile.education.map((education) => ({ ...education, cgpa: education.cgpa ?? null }));
    secondResume.selected_github_projects = secondResume.selected_github_projects.map((project) => ({ ...project, url: project.url.replace("/student/", "/second-student/") }));
    const requests: Record<string, unknown>[] = [];
    const factory = createPlacementChatModel({ apiKey: "test-only", model: "gpt-5.4-mini", fetch: async (_url, init) => {
      const request = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.push(request);
      const format = (request.text as { format?: { name?: string } } | undefined)?.format?.name;
      if (format === "jd_keywords") return Response.json(response([jsonMessage({ keywords })]));
      const input = request.input as { role?: string; content?: string }[];
      const user = input.find((item) => item.role === "user");
      const identity = JSON.parse(user?.content ?? "{}") as { trusted_student_id?: string };
      const id = identity.trusted_student_id;
      if (id !== studentId && id !== secondId) throw new Error("A model request lost its bound identity.");
      if (format === "tailored_ats_resume") return Response.json(response([jsonMessage(id === studentId ? validModelResume() : secondResume)]));
      throw new Error("Unexpected scripted model request.");
    } });
    let signalFirstCache!: () => void;
    let releaseFirstCache!: () => void;
    const firstCacheReached = new Promise<void>((resolve) => { signalFirstCache = resolve; });
    const firstCacheReleased = new Promise<void>((resolve) => { releaseFirstCache = resolve; });
    const caches = new Map<string, { username: string; urls: string[] }>();
    const service = createAtsResumeService({
      store: {
        async readStudent(id) { return id === studentId
          ? { id, githubUsername: "student", staticProfile: profile }
          : { id, githubUsername: "second-student", staticProfile: secondProfile }; },
        async cacheGithubRepositories(id, username, repos) {
          if (id === studentId) { signalFirstCache(); await firstCacheReleased; }
          caches.set(id, { username, urls: repos.map((repo) => repo.html_url) });
        },
      },
      github: { async fetchGithubRepos(username) { return username === "student" ? repositories : secondRepos; } },
      model: createLangChainResumeModel(factory),
    });
    let firstFinished = false;
    const firstPromise = service.generate(studentId, target).then((resume) => { firstFinished = true; return resume; });
    await firstCacheReached;
    try {
      const second = await service.generate(secondId, target);
      expect(firstFinished).toBe(false);
      expect(second.education[0].institution).toBe("Second College");
      expect(second.selected_github_projects.map((project) => project.url)).toEqual([
        "https://github.com/second-student/queue", "https://github.com/second-student/api", "https://github.com/second-student/insights",
      ]);
      expect(caches.has(studentId)).toBe(false);
      expect(caches.get(secondId)).toEqual({ username: "second-student", urls: [
        "https://github.com/second-student/queue", "https://github.com/second-student/api", "https://github.com/second-student/insights",
      ] });
    } finally { releaseFirstCache(); }
    const first = await firstPromise;
    expect(first.education[0].institution).toBe("Example College");
    expect(first.selected_github_projects.map((project) => project.url)).toEqual([
      "https://github.com/student/queue", "https://github.com/student/api", "https://github.com/student/insights",
    ]);
    expect(caches.get(studentId)?.username).toBe("student");
    const finalRequests = requests.filter((request) => (request.text as { format?: { name?: string } } | undefined)?.format?.name === "tailored_ats_resume");
    expect(finalRequests).toHaveLength(2);
    for (const request of finalRequests) {
      const input = request.input as { role?: string; content?: string; type?: string; output?: string }[];
      const identity = JSON.parse(input.find((item) => item.role === "user")?.content ?? "{}") as { trusted_student_id: string };
      const outputs = input.filter((item) => item.type === "function_call_output").map((item) => JSON.parse(item.output ?? "null"));
      const expectedUsername = identity.trusted_student_id === studentId ? "student" : "second-student";
      expect(outputs[0].github_username).toBe(expectedUsername);
      expect(outputs[1].map((repo: { html_url: string }) => repo.html_url)).toEqual([
        `https://github.com/${expectedUsername}/queue`, `https://github.com/${expectedUsername}/api`, `https://github.com/${expectedUsername}/insights`,
      ]);
    }
  });
});
