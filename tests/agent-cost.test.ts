import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createLangChainResumeModel } from "../src/lib/agents/cv-generator/model";
import { createAtsResumeService } from "../src/lib/agents/cv-generator/service";
import { createLangChainScoutModel } from "../src/lib/agents/scout/model";
import { createScoutService } from "../src/lib/agents/scout/service";
import { createLangChainTrackerModel } from "../src/lib/agents/tracker/model";
import { createTrackerService } from "../src/lib/agents/tracker/service";
import { createLangChainDashboardCommandModel } from "../src/lib/dashboard/command-model";
import { createDashboardCommandService, dashboardIntentSchema, parseDemoDashboardIntent, queryDashboardSnapshot } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { jsonMessage, response, scriptedChat } from "./fixtures/chat";
import { profile, repositories, studentId, target, validModelResume } from "./fixtures/resume";
import { noScoutFilters, scoutBatch, scoutSource, scoutUserId } from "./fixtures/scout";
import type { ScoutCard } from "../src/lib/agents/scout/schemas";
import { createCvKeywordCache } from "../src/lib/agents/cv-generator/keyword-cache";

describe("agent provider request budgets without reducing evidence or capabilities", () => {
  it.each([
    ["student", "Show my application stages"], ["tpo", "Show our placement funnel"],
    ["tpo", "Show students at the assessment stage"], ["company", "Find applicants with React skills"],
    ["company", "Show interview stages"], ["company", "Show campus relationships"],
  ] as const)("executes the exact built-in %s shortcut without model inference: %s", async (role, text) => {
    const snapshot = { ...demoSnapshot(role), mode: "live" as const };
    const transport = scriptedChat([]);
    const service = createDashboardCommandService({ load: async () => snapshot, model: createLangChainDashboardCommandModel(transport.factory) });
    const expected = parseDemoDashboardIntent(text, snapshot);
    if (text === "Show campus relationships") expected.action = "outreach";
    expect(await service.run({ role, text })).toEqual(queryDashboardSnapshot(snapshot, expected));
    expect(transport.requests).toHaveLength(0);
  });
  it("retains model interpretation when a shortcut has additional free-form filters", async () => {
    const snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const intent = { ...parseDemoDashboardIntent("Show my application stages", snapshot), companyName: "Acme" };
    const transport = scriptedChat([response([jsonMessage(intent)])]);
    const service = createDashboardCommandService({ load: async () => snapshot, model: createLangChainDashboardCommandModel(transport.factory) });
    expect(await service.run({ role: "student", text: "Show my application stages at Acme" })).toEqual(queryDashboardSnapshot(snapshot, intent));
    expect(transport.requests).toHaveLength(1);
  });
  it.each(["constructor", "__proto__", "Show our placement funnel"])("does not mistake inherited keys or another role's shortcut for a student command: %s", async (text) => {
    const snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const intent = { ...parseDemoDashboardIntent("", snapshot), action: "help" as const };
    const transport = scriptedChat([response([jsonMessage(intent)])]);
    const service = createDashboardCommandService({ load: async () => snapshot, model: createLangChainDashboardCommandModel(transport.factory) });
    expect((await service.run({ role: "student", text })).kind).toBe("help");
    expect(transport.requests).toHaveLength(1);
  });
  it("reuses only JD keywords for a repeat CV while rereading profile and running both full generations", async () => {
    const transport = scriptedChat([response([jsonMessage({ keywords: ["React", "TypeScript", "PostgreSQL", "Docker"] })]),
      response([jsonMessage(validModelResume())]), response([jsonMessage(validModelResume())])]);
    const cache = createCvKeywordCache(); const effects: string[] = []; let allowed = true;
    const service = createAtsResumeService({
      store: { async readStudent() { effects.push("profile"); return allowed ? { id: studentId, githubUsername: "student", staticProfile: profile } : null; },
        async cacheGithubRepositories() { effects.push("cache"); } },
      github: { async fetchGithubRepos() { effects.push("github"); return repositories; } },
      model: createLangChainResumeModel(transport.factory),
      keywordCache: { load: (id, input, extract) => cache.load("model-a", id, input, extract) },
    });
    await service.generate(studentId, target);
    expect(await service.generate(studentId, target)).toMatchObject({ selected_github_projects: validModelResume().selected_github_projects });
    expect(transport.requests).toHaveLength(3);
    expect(effects).toEqual(["profile", "github", "cache", "profile", "github", "cache"]);
    allowed = false;
    await expect(service.generate(studentId, target)).rejects.toMatchObject({ code: "STUDENT_NOT_FOUND" });
    expect(transport.requests).toHaveLength(3);
  });
  it("generates a grounded CV with two model requests while reading, fetching and caching all evidence", async () => {
    const transport = scriptedChat([
      response([jsonMessage({ keywords: ["React", "TypeScript", "PostgreSQL", "Docker"] })]),
      response([jsonMessage(validModelResume())]),
    ]);
    const effects: string[] = [];
    const service = createAtsResumeService({
      store: {
        async readStudent() { effects.push("profile"); return { id: studentId, githubUsername: "student", staticProfile: profile }; },
        async cacheGithubRepositories(id, username, repos) {
          effects.push("cache");
          expect({ id, username, repos }).toEqual({ id: studentId, username: "student", repos: repositories });
        },
      },
      github: { async fetchGithubRepos(username) { effects.push("github"); expect(username).toBe("student"); return repositories; } },
      model: createLangChainResumeModel(transport.factory),
    });
    expect(await service.generate(studentId, target)).toMatchObject({ selected_github_projects: validModelResume().selected_github_projects });
    expect(effects).toEqual(["profile", "github", "cache"]);
    expect(transport.requests).toHaveLength(2);
    const final = transport.requests[1];
    expect(final.max_output_tokens).toBe(6000);
    const outputs = (final.input as { type: string; output?: string }[]).filter((item) => item.type === "function_call_output");
    expect(outputs.map((item) => JSON.parse(item.output!))).toEqual([
      { static_profile_json: profile, github_username: "student" }, repositories,
    ]);
  });

  it("keeps explicit Scout contact search, extraction, enrichment and write-back within two model requests", async () => {
    const transport = scriptedChat([response([jsonMessage(noScoutFilters)]), response([jsonMessage(scoutBatch())])]);
    const effects: string[] = [];
    const service = createScoutService({
      model: createLangChainScoutModel(transport.factory),
      store: {
        async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; },
        async queryLake() { effects.push("read"); return []; },
        async upsertDiscoveries(id, query, batch) {
          effects.push("write");
          expect({ id, query, batch }).toEqual({ id: scoutUserId, query: "Find companies and contacts", batch: scoutBatch() });
        },
      },
      discovery: { async search(query) { effects.push("search"); return query.includes("site:linkedin.com/in") ? [] : [scoutSource()]; } },
    });
    expect(await service.run(scoutUserId, "Find companies and contacts")).toMatchObject({ used_external_search: true });
    expect(effects).toEqual(["read", "search", "write", "search", "read"]);
    expect(transport.requests).toHaveLength(2);
    expect(JSON.stringify(transport.requests[1].input)).toContain(scoutSource().content);
    expect(transport.requests[1].max_output_tokens).toBe(8000);
  });
  it("resolves four explicit company headings without shortlist model calls within five model and search requests", async () => {
    const indices = [1, 2, 3, 4];
    const transport = scriptedChat([response([jsonMessage(noScoutFilters)]), ...indices.map((index) => response([jsonMessage({ companies: scoutBatch(index).companies })]))]);
    const saved: ScoutCard[] = [];
    let searches = 0;
    const service = createScoutService({ model: createLangChainScoutModel(transport.factory),
      store: {
        async readActor() { return { id: scoutUserId, role: "student", collegeName: "Any College" }; },
        async queryLake() { return saved; },
        async upsertDiscoveries(_id, _query, batch) { for (const company of batch.companies) saved.push({ company_id: company.domain, company_name: company.name, company_domain: company.domain, company_location: company.hq_location, work_policy: company.work_policy, headcount_range: company.headcount_range, industry_tags: company.industry_tags, contact_id: null, contact_name: null, title: null, is_alumni: null, alumni_college_name: null, action: null, company_provenance: company.evidence }); },
      },
      discovery: { async search(query) { searches++; const index = query.match(/"Acme (\d+)"/)?.[1]; return index ? [scoutSource(Number(index))] : indices.map((index) => ({ ...scoutSource(index), url: `https://wellfound.com/company/acme-${index}/jobs`, title: `Jobs at Acme ${index}: Explore current Opportunities` })); } },
    });
    expect((await service.run(scoutUserId, "Find companies")).cards.map((card) => card.company_name)).toEqual(["Acme 1", "Acme 2", "Acme 3", "Acme 4"]);
    expect(searches).toBe(5);
    expect(transport.requests).toHaveLength(5);
  });

  it("classifies and persists an inbox assessment in one model request", async () => {
    const transport = scriptedChat([response([jsonMessage({
      is_recruitment_related: true, company_name: "Acme", role_title: "Developer", new_stage: "oa_received",
      company_evidence: "Acme", role_evidence: "Developer", stage_evidence: "HackerRank assessment",
    })])]);
    const writes: unknown[] = [];
    const service = createTrackerService({ model: createLangChainTrackerModel(transport.factory), store: {
      async apply(event) { writes.push(event); return { outcome: "updated", applicationId: "50000000-0000-4000-8000-000000000001", notification: "Assessment received.", duplicate: false }; },
    } });
    expect(await service.processMessage(studentId, "40000000-0000-4000-8000-000000000001", {
      id: "mail-1", threadId: "thread-1", receivedAt: new Date("2026-10-19T10:00:00Z"),
      subject: "Acme Developer assessment", from: "hr@acme.example",
      body: "Complete the HackerRank assessment for the Developer role at Acme.", labels: ["INBOX"],
    })).toMatchObject({ outcome: "updated" });
    expect(writes).toEqual([expect.objectContaining({ studentId, update: expect.objectContaining({ student_id: studentId, new_stage: "oa_received", gmail_thread_id: "thread-1" }) })]);
    expect(transport.requests).toHaveLength(1);
  });

  it("interprets and executes a dashboard query in one model request", async () => {
    const intent = parseDemoDashboardIntent("Show my interviews", demoSnapshot("student"));
    const transport = scriptedChat([response([jsonMessage(intent)])]);
    const model = createLangChainDashboardCommandModel(transport.factory);
    const parsed = dashboardIntentSchema.parse(await model.parseIntent("Show my interviews", "student"));
    expect(parsed).toEqual(intent);
    let queries = 0;
    expect(await model.invokeQuery!(parsed, async () => { queries++; return { count: 3 }; })).toEqual({ count: 3 });
    expect(queries).toBe(1);
    expect(transport.requests).toHaveLength(1);
  });
});
