import { describe, expect, it } from "vitest";
import { CvGenerationError } from "../src/lib/agents/cv-generator/errors";
import { createLangChainResumeModel } from "../src/lib/agents/cv-generator/model";
import { CV_GENERATOR_SYSTEM_PROMPT } from "../src/lib/agents/cv-generator/prompt";
import type { ResumeTools } from "../src/lib/agents/cv-generator/service";
import { jsonMessage, response, scriptedChat } from "./fixtures/chat";
import { profile, repositories, studentId, target, validModelResume } from "./fixtures/resume";
import { resumeEvidencePacket } from "../src/lib/agents/cv-generator/evidence-packet";
import { githubEvidenceSchema } from "../src/lib/agents/cv-generator/schemas";

function boundTools(username = "student"): ResumeTools {
  return { studentId,
    async read_user_static_profile() { return { static_profile_json: profile, github_username: username }; },
    async fetch_github_repos() { return repositories; },
  };
}
const supportedKeywords = ["React", "TypeScript", "PostgreSQL", "Docker"];

describe("LangChain resume adapter", () => {
  it("bounds a sparse Jooble JD's matched keywords to the exact evidenced JD intersection", async () => {
    const input = { target_role: "Software Engineer II - Backend, Python", job_description: "Build software with Python, automated testing and secure coding standards." };
    const cv = { ...validModelResume(), target_role: input.target_role, matched_keywords: ["Python"] };
    const transport = scriptedChat([response([jsonMessage(cv)])]);
    await createLangChainResumeModel(transport.factory).generate(input, ["Python", "automated testing", "secure coding standards"], {
      ...boundTools(), async read_user_static_profile() { return { static_profile_json: { ...profile, skills: [...profile.skills, "Python", "Java", "AWS", "Kubernetes"] }, github_username: "student" }; },
    });
    const format = transport.requests[0].text as { format: { schema: { properties: { matched_keywords: { maxItems: number } } } } };
    expect(format.format.schema.properties.matched_keywords.maxItems).toBe(1);
    const messages = transport.requests[0].input as { role?: string; content?: string }[];
    const contract = messages.find((message) => message.role === "developer" && message.content?.startsWith("Final output checks"))!.content!;
    expect(contract).toContain('Allowed matched_keywords (the exact evidenced JD intersection): ["Python"]');
    expect(contract).toContain("at most 1");
  });
  it("preserves exact extracted JD casing and aliases when source labels support them", async () => {
    const cv = validModelResume();
    cv.matched_keywords = ["react", "pg"];
    const transport = scriptedChat([response([jsonMessage(cv)])]);
    const result = await createLangChainResumeModel(transport.factory).generate({ ...target, job_description: "Build applications with react and pg." }, ["react", "pg"], boundTools());
    expect(result).toMatchObject({ matched_keywords: ["react", "pg"] });
  });
  it.each(["too_few_projects", "non_xyz_bullet", "unsupported_matched_keyword"])("rejects %s against its source-bound generation contract", async (kind) => {
    const cv = validModelResume();
    if (kind === "too_few_projects") cv.selected_github_projects.pop();
    if (kind === "non_xyz_bullet") cv.experience[0].bullets = ["Built a React queue for 20 students."];
    if (kind === "unsupported_matched_keyword") cv.matched_keywords.push("Python");
    const transport = scriptedChat([response([jsonMessage(cv)])]);
    await expect(createLangChainResumeModel(transport.factory).generate(target, ["React", "TypeScript", "PostgreSQL", "Docker", "Python"], boundTools())).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(transport.requests).toHaveLength(1);
  });
  it("makes one conservative correction request with technologies scoped to each saved experience", async () => {
    const transport = scriptedChat([response([jsonMessage(validModelResume())])]);
    await createLangChainResumeModel(transport.factory).repair!(target, [...supportedKeywords, "Python"], boundTools());
    expect(transport.requests).toHaveLength(1);
    const messages = transport.requests[0].input as { role?: string; content?: string }[];
    expect(messages.some((message) => message.role === "developer" && message.content?.includes("previous draft was rejected"))).toBe(true);
    const limits = messages.find((message) => message.role === "developer" && message.content?.includes("Recognized technologies evidenced"))!.content!;
    expect(limits).toContain('"technologies":["React"]');
    expect(limits).not.toContain("Python");
    expect(messages.filter((message) => (message as { type?: string }).type === "function_call_output")).toHaveLength(2);
  });
  it("retains at least three repositories when valid metadata also needs compaction", () => {
    const heavy = Array.from({ length: 4 }, (_, index) => ({ ...repositories[0], name: `repo-${index}`, html_url: `https://github.com/student/repo-${index}`, languages: Array.from({ length: 10 }, (_, i) => `Language${i}${"a".repeat(88)}`), dependency_frameworks: Array.from({ length: 15 }, (_, i) => `Framework${i}${"b".repeat(85)}`), dependency_files: Array.from({ length: 4 }, (_, i) => `${"c".repeat(180)}/${i}/package.json`), manifests: Array.from({ length: 2 }, (_, i) => ({ path: `${"d".repeat(180)}/${i}/package.json`, content: "Python dependency evidence. ".repeat(150) })), readme_content: "Python API evidence. ".repeat(500) }));
    for (const repo of heavy) expect(githubEvidenceSchema.safeParse(repo).success).toBe(true);
    const packet = resumeEvidencePacket(heavy, ["Python"]);
    expect(packet.length).toBeGreaterThanOrEqual(3);
    expect(Buffer.byteLength(JSON.stringify(packet), "utf8")).toBeLessThanOrEqual(8000);
    expect(packet.every((repo) => heavy.some((source) => repo.html_url === source.html_url && repo.name === source.name))).toBe(true);
  });
  it("bounds large GitHub evidence for generation while retaining relevant projects and leaving source records intact", async () => {
    const cv = validModelResume();
    cv.matched_keywords = ["PostgreSQL"];
    const transport = scriptedChat([response([jsonMessage(cv)])]);
    const large = Array.from({ length: 6 }, (_, index) => ({ ...repositories[index % repositories.length], name: `repo-${index}`, html_url: `https://github.com/student/repo-${index}`, languages: index === 5 ? ["Python"] : ["JavaScript"], dependency_frameworks: index === 5 ? ["FastAPI", "PostgreSQL"] : ["React"], readme_content: "Unrelated setup documentation. ".repeat(350) + (index === 5 ? "Built a Python FastAPI service with PostgreSQL for 20 students." : "A React application."), manifests: [{ path: "requirements.txt", content: "# setup documentation\n".repeat(200) + (index === 5 ? "fastapi==1.0\npsycopg==3.0" : "requests==2.0") }] }));
    const before = structuredClone(large);
    await createLangChainResumeModel(transport.factory).generate(target, ["Python", "FastAPI", "PostgreSQL"], { ...boundTools(), async fetch_github_repos() { return large; } });
    const outputs = (transport.requests[0].input as { type: string; output?: string }[]).filter((item) => item.type === "function_call_output");
    expect(Buffer.byteLength(outputs[1].output!, "utf8")).toBeLessThanOrEqual(8000);
    expect(outputs[1].output).toContain("repo-5");
    expect(outputs[1].output).toContain("Built a Python FastAPI service with PostgreSQL for 20 students.");
    expect(outputs[1].output).toContain("fastapi==1.0");
    expect(large).toEqual(before);
  });
  it("extracts Zod-validated keywords through Structured Outputs", async () => {
    const transport = scriptedChat([response([jsonMessage({ keywords: ["React", "TypeScript"] })])]);
    const result = await createLangChainResumeModel(transport.factory).extractKeywords(target);
    expect(result).toEqual({ keywords: ["React", "TypeScript"] });
    expect(transport.requests[0]).toMatchObject({ store: false, max_output_tokens: 2048, text: { format: { type: "json_schema", name: "jd_keywords", strict: true } } });
  });

  it("executes both evidence tools in order and carries complete outputs into one final model request", async () => {
    const transport = scriptedChat([
      response([jsonMessage(validModelResume())]),
    ]);
    const effects: string[] = [];
    const tools = boundTools();
    const result = await createLangChainResumeModel(transport.factory).generate(target, supportedKeywords, {
      studentId,
      async read_user_static_profile(args) { effects.push("profile"); expect(args).toEqual({ user_id: studentId }); return tools.read_user_static_profile(args); },
      async fetch_github_repos(args) { effects.push("github"); expect(args).toEqual({ github_username: "student" }); return tools.fetch_github_repos(args); },
    });
    expect(result).toEqual(validModelResume());
    expect(effects).toEqual(["profile", "github"]);
    expect(transport.requests).toHaveLength(1);
    expect(transport.requests[0]).toMatchObject({ max_output_tokens: 6000, text: { format: { type: "json_schema", name: "tailored_ats_resume", strict: true } } });
    expect(transport.requests[0].tools).toBeUndefined();
    const firstInput = transport.requests[0].input as { role?: string; content?: unknown }[];
    expect(firstInput[0].content).toBe(CV_GENERATOR_SYSTEM_PROMPT);
    const finalInput = transport.requests[0].input as Record<string, unknown>[];
    expect(finalInput.filter((item) => item.type === "function_call_output")).toEqual([
      expect.objectContaining({ output: JSON.stringify({ static_profile_json: profile, github_username: "student" }) }),
      expect.objectContaining({ output: JSON.stringify(repositories) }),
    ]);
    const callIds = finalInput.filter((item) => item.type === "function_call").map((item) => item.call_id);
    expect(finalInput.filter((item) => item.type === "function_call_output").map((item) => item.call_id)).toEqual(callIds);
  });

  it("binds the GitHub call to the username returned by the actual profile tool", async () => {
    const transport = scriptedChat([
      response([jsonMessage(validModelResume())]),
    ]);
    let fetched: unknown;
    const tools = boundTools("saved-student");
    await createLangChainResumeModel(transport.factory).generate(target, supportedKeywords, {
      ...tools,
      async fetch_github_repos(args) { fetched = args; return repositories; },
    });
    expect(fetched).toEqual({ github_username: "saved-student" });
  });

  it.each([
    { kind: "incomplete", code: "MODEL_INCOMPLETE" },
    { kind: "refusal", code: "MODEL_REFUSED" },
    { kind: "malformed", code: "INVALID_MODEL_OUTPUT" },
    { kind: "oversized", code: "INVALID_MODEL_OUTPUT" },
  ])("maps $kind model results to safe domain errors", async ({ kind, code }) => {
    const output = kind === "refusal" ? [{ type: "message", id: "msg_refused", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "Cannot comply" }] }]
      : [jsonMessage(kind === "malformed" ? { wrong: true } : { keywords: kind === "oversized" ? ["x".repeat(300_001)] : ["React"] })];
    const transport = scriptedChat([response(output, kind === "incomplete" ? "incomplete" : "completed")]);
    await expect(createLangChainResumeModel(transport.factory).extractKeywords(target)).rejects.toMatchObject({ code });
    expect(transport.requests).toHaveLength(1);
  });

  it("does not retry or expose a provider's raw error", async () => {
    const transport = scriptedChat([new Error("private-api-key-and-connection-details")]);
    await expect(createLangChainResumeModel(transport.factory).extractKeywords(target)).rejects.toMatchObject({
      code: "MODEL_UNAVAILABLE",
      message: "The AI provider could not complete the request. Check the API key, model access, quota, and connection.",
    });
    expect(transport.requests).toHaveLength(1);
  });

  it("rejects an invalid bound student identity before dispatching tools or requesting a model", async () => {
    const transport = scriptedChat([]);
    let dispatched = false;
    await expect(createLangChainResumeModel(transport.factory).generate(target, ["React"], {
      ...boundTools(),
      studentId: "invalid-identity",
      async read_user_static_profile() { dispatched = true; return { static_profile_json: profile, github_username: "student" }; },
    })).rejects.toMatchObject({ code: "INVALID_TOOL_RESPONSE" });
    expect(dispatched).toBe(false);
    expect(transport.requests).toHaveLength(0);
  });

  it("rejects an invalid saved GitHub username before fetching or generating a resume", async () => {
    const transport = scriptedChat([]);
    let fetched = false;
    await expect(createLangChainResumeModel(transport.factory).generate(target, ["React"], {
      ...boundTools("invalid username!"),
      async fetch_github_repos() { fetched = true; return repositories; },
    })).rejects.toMatchObject({ code: "INVALID_TOOL_RESPONSE" });
    expect(fetched).toBe(false);
    expect(transport.requests).toHaveLength(0);
  });

  it("stops the graph and preserves a trusted evidence handler's domain failure", async () => {
    const transport = scriptedChat([]);
    const failure = new CvGenerationError("CACHE_WRITE_FAILED", "GitHub evidence could not be saved.");
    await expect(createLangChainResumeModel(transport.factory).generate(target, ["React"], {
      ...boundTools(),
      async fetch_github_repos() { throw failure; },
    })).rejects.toBe(failure);
    expect(transport.requests).toHaveLength(0);
  });
});
