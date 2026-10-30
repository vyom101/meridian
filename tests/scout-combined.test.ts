import { describe, expect, it } from "vitest";
import { createCombinedScoutService } from "../src/lib/agents/scout/combined";
import type { ScoutCard, ScoutDiscoveryBatch, ScoutFilters } from "../src/lib/agents/scout/schemas";
import type { PublicJob } from "../src/lib/jobs/types";
import { noScoutFilters, scoutBatch, scoutSource, scoutUserId } from "./fixtures/scout";
import { ScoutError } from "../src/lib/agents/scout/errors";
import { createPlacementChatModel } from "../src/lib/ai/runtime";
import { createLangChainScoutModel } from "../src/lib/agents/scout/model";
import type { ScoutModel } from "../src/lib/agents/scout/service";

const query = "Find jobs at Startups in Mumbai with 10–20 people and hybrid work. Who do I contact? Published email or LinkedIn. Or check my alumni in Mumbai at VP+ level";
const companyId = "11000000-0000-4000-8000-000000000010";
const plan = {
  job_query: null, company_name: null, startup_only: true, contact_required: true,
  company_filters: { ...noScoutFilters, company_location: "Mumbai", headcount_range: "10-20", work_policy: "hybrid" },
  alumni_filters: { ...noScoutFilters, person_location: "Mumbai", seniority_level: "vp_plus", is_alumni: true, use_my_college: true, college_name: "A model cannot select another college" },
};
function fixture(options: { size?: string | null; discoveryError?: string; discoveryModel?: Pick<ScoutModel, "extractDiscoveries">; modelError?: string; modelFailAfterWrite?: boolean; writeFails?: boolean; jobWriteFails?: boolean; initial?: boolean; noEvidence?: boolean; intent?: unknown } = {}) {
  const events: string[] = [], filters: ScoutFilters[] = [], searches: string[] = [];
  let company: ScoutCard | undefined;
  let jobs: PublicJob[] = [];
  const publicSource = scoutSource();
  publicSource.content += " Acme 1 is a Startup.";
  const batch = scoutBatch() as ScoutDiscoveryBatch;
  batch.companies[0].industry_tags.push("Startup");
  batch.companies[0].headcount_range = options.size === undefined ? "10-20" : options.size;
  if (options.size) publicSource.content = publicSource.content.replace("10-20", options.size);
  for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = publicSource.content;
  function saveCompany() {
    company = { company_id: companyId, company_name: "Acme 1", company_domain: "acme1.example", headcount_range: batch.companies[0].headcount_range, work_policy: "hybrid", company_location: "Mumbai", industry_tags: ["SaaS", "Startup"], contact_id: "11000000-0000-4000-8000-000000000011", contact_name: "Priya 1", title: "VP of Engineering", seniority_level: "vp", person_location: "Mumbai", is_alumni: true, alumni_college_name: "Example College", action: { type: "linkedin", url: "https://www.linkedin.com/in/priya-1" }, company_provenance: options.noEvidence ? [] : [{ source_url: publicSource.url, quote: publicSource.content }], contact_provenance: options.noEvidence ? [] : [{ source_url: publicSource.url, quote: publicSource.content }] };
  }
  function saveJob() {
    jobs = [{ id: "11000000-0000-4000-8000-000000000012", companyId, companyName: "Acme 1", title: "Frontend Intern", description: "React internship", keywords: ["React"], location: "Mumbai", workPolicy: "hybrid", source: "Ashby", sourceUrl: "https://jobs.ashbyhq.com/acme/role", applyUrl: "https://jobs.ashbyhq.com/acme/role/application", lastVerifiedAt: "2026-10-21T00:00:00Z", isOpen: true }];
  }
  if (options.initial) { saveCompany(); saveJob(); }
  const store = {
    async readActor(id: string) { events.push("actor"); return { id, role: "student", collegeName: "Example College" }; },
    async queryLake(value: ScoutFilters) { events.push("read_lake"); filters.push(structuredClone(value)); return company && (!value.headcount_range || value.headcount_range === company.headcount_range) && (!value.college_name || value.college_name === company.alumni_college_name) ? [company] : []; },
    async upsertDiscoveries() { events.push("write_company_contact_evidence"); if (options.writeFails) throw Error("database unavailable"); saveCompany(); },
    async queryJobs() { events.push("read_jobs"); return structuredClone(jobs); },
  };
  const service = createCombinedScoutService({ store,
    model: { async parseCombinedIntent() { return structuredClone(options.intent ?? plan); }, async parseIntent() { throw Error("Bound intent must not be reparsed"); }, async invokeTool(_name, args, execute) { return execute(args); }, async extractDiscoveries(query, sources) { if (options.discoveryModel) return options.discoveryModel.extractDiscoveries(query, sources); if (options.modelError && (!options.modelFailAfterWrite || company)) throw new ScoutError(options.modelError, "Scout AI provider quota is unavailable."); return batch; } },
    discovery: { async search(text) { searches.push(text); events.push("search_public"); if (options.discoveryError) { const { ScoutError } = await import("../src/lib/agents/scout/errors"); throw new ScoutError(options.discoveryError, "Set FIRECRAWL_API_KEY to enable live Scout discovery."); } return [publicSource]; } },
    jobs: { async refresh() { events.push("fetch_jobs"); if (options.jobWriteFails) throw Error("database-save-failed"); saveJob(); events.push("write_jobs"); return { jobs: [{ ...jobs[0], title: "UNTRUSTED PROVIDER RETURN" }], errors: [], refreshedAt: "2026-10-21T00:00:00Z" }; } },
  });
  return { service, events, filters, searches };
}

describe("bounded combined Scout graph", () => {
  it("retrieves startup candidates without the independent alumni question or a restrictive headcount phrase", async () => {
    const state = fixture();
    await state.service.run(scoutUserId, query);
    expect(state.searches[0]).toMatch(/Mumbai.*hybrid.*startup.*careers/i);
    expect(state.searches[0]).not.toMatch(/alumni|college|10[–-]20|VP\+/i);
    expect(state.filters[0]).toMatchObject({ company_location: "Mumbai", work_policy: "hybrid", headcount_range: "10-20" });
    expect(state.searches.some((text) => /Example College/.test(text))).toBe(true);
  });
  it.each(["20", "12-18"])("matches published size %s inside the original 10–20 filter", async (size) => {
    const state = fixture({ size });
    const answer = await state.service.run(scoutUserId, query);
    expect(answer.jobs.map((entry) => entry.job.title)).toEqual(["Frontend Intern"]);
    expect(answer.contacts).toHaveLength(1);
    expect(answer.jobs[0].company.headcount_range).toBe(size);
    expect(state.filters[0].headcount_range).toBe("10-20");
  });
  it("keeps an unqualified alumni alternative separate from the startup employer criteria", async () => {
    const state = fixture();
    const answer = await state.service.run(scoutUserId, "Find jobs at hybrid startups in Mumbai and who to contact, or find alumni in Mumbai");
    expect(state.filters[0]).toMatchObject({ company_location: "Mumbai", work_policy: "hybrid", is_alumni: null, college_name: null, use_my_college: false });
    expect(answer.alumni.map((row) => row.alumni_college_name)).toEqual(["Example College"]);
    expect(answer.jobs.map((row) => row.job.title)).toEqual(["Frontend Intern"]);
  });
  it("removes an unrequested alumni branch and copied college from a startup job search", async () => {
    const state = fixture({ intent: { ...plan, company_filters: { ...plan.company_filters, is_alumni: true, college_name: "St. Francis Institute of Technology", use_my_college: true } } });
    const answer = await state.service.run(scoutUserId, "Find jobs at hybrid startups in Mumbai and who to contact");
    expect(answer.alumni).toEqual([]);
    expect(state.filters.every((filter) => filter.college_name === null && filter.is_alumni === null && filter.use_my_college === false)).toBe(true);
    expect(answer.jobs.map((entry) => entry.job.title)).toEqual(["Frontend Intern"]);
  });
  it("reads the lake first, runs job and contact discovery, and returns only final persisted records with sources", async () => {
    const state = fixture();
    const answer = await state.service.run(scoutUserId, query);
    expect(state.events.indexOf("read_lake")).toBeLessThan(state.events.indexOf("fetch_jobs"));
    expect(state.events.indexOf("read_jobs")).toBeLessThan(state.events.indexOf("search_public"));
    expect(state.events).toContain("write_jobs");
    expect(state.events).toContain("write_company_contact_evidence");
    expect(state.events.at(-1)).toBe("read_jobs");
    expect(answer.jobs.map((entry) => entry.job.title)).toEqual(["Frontend Intern"]);
    expect(answer.contacts[0].action).toEqual({ type: "linkedin", url: "https://www.linkedin.com/in/priya-1" });
    expect(answer.contacts[0].company_provenance?.[0].source_url).toBe("https://acme1.example/team");
    expect(answer.alumni[0]).toMatchObject({ is_alumni: true, alumni_college_name: "Example College", seniority_level: "vp" });
    expect(state.filters.some((filter) => filter.company_location === "Mumbai" && filter.headcount_range === "10-20" && filter.work_policy === "hybrid")).toBe(true);
    expect(state.filters.filter((filter) => filter.is_alumni).every((filter) => filter.college_name === "Example College" && filter.seniority_level === "vp_plus")).toBe(true);
    expect(state.events.filter((event) => event === "search_public").length).toBeLessThanOrEqual(4);
  });

  it.each([null, "11-50"])("never treats unproven size %s as an exact 10–20 match", async (size) => {
    const answer = await fixture({ size }).service.run(scoutUserId, query);
    expect(answer.jobs).toEqual([]);
    expect(answer.contacts).toEqual([]);
    expect(answer.uncertain.some((entry) => entry.reasons.some((reason) => /10-20|headcount|size/i.test(reason)))).toBe(true);
    expect(answer.reasons.join(" ")).toMatch(/10-20|size|headcount/i);
    expect(answer.alumni).toHaveLength(1);
  });
  it("restores explicitly stated company filters when a model broadens or changes them", async () => {
    const state = fixture({ intent: { ...plan, startup_only: false, company_filters: { ...plan.company_filters, company_location: "Delhi", headcount_range: "11-50", work_policy: "remote" } } });
    const answer = await state.service.run(scoutUserId, query);
    expect(answer.jobs).toHaveLength(1);
    expect(state.filters[0]).toMatchObject({ company_location: "Mumbai", headcount_range: "10-20", work_policy: "hybrid" });
  });

  it("rejects arbitrary identities or SQL in a combined plan before querying any records", async () => {
    const state = fixture({ intent: { ...plan, user_id: "other-user", sql: "select * from users" } });
    await expect(state.service.run(scoutUserId, query)).rejects.toMatchObject({ code: "SCOUT_INVALID_INTENT" });
    expect(state.events).toEqual(["actor"]);
  });

  it("does not elevate legacy company metadata without public provenance to an exact match", async () => {
    const answer = await fixture({ noEvidence: true }).service.run(scoutUserId, query);
    expect(answer.jobs).toEqual([]);
    expect(answer.uncertain.some((entry) => entry.reasons.join(" ").includes("evidence"))).toBe(true);
  });

  it("keeps saved results available with an explicit provider reason and a bounded search attempt when configuration is missing", async () => {
    const state = fixture({ initial: true, discoveryError: "SCOUT_MISSING_CONFIGURATION" });
    const answer = await state.service.run(scoutUserId, query);
    expect(answer.jobs[0].job.title).toBe("Frontend Intern");
    expect(answer.status).toBe("partial");
    expect(answer.reasons.join(" ")).toMatch(/FIRECRAWL_API_KEY/);
    expect(state.events.filter((event) => event === "search_public")).toHaveLength(1);
  });

  it.each([{ writeFails: true }, { jobWriteFails: true }])("stops a failed write before returning discovered results: %j", async (options) => {
    const state = fixture(options);
    await expect(state.service.run(scoutUserId, query)).rejects.toMatchObject({ code: "SCOUT_WRITE_FAILED" });
  });

  it.each([{ initial: true }, { modelFailAfterWrite: true }])("rereads committed company/alumni evidence after model availability fails during enrichment: %j", async (options) => {
    const state = fixture({ ...options, modelError: "SCOUT_MODEL_UNAVAILABLE" });
    const answer = await state.service.run(scoutUserId, query);
    expect(answer.status).toBe("partial");
    expect(answer.discovery_limited).toBe(true);
    expect(answer.jobs[0].job.title).toBe("Frontend Intern");
    expect(answer.alumni[0].contact_name).toBe("Priya 1");
    expect(answer.reasons.join(" ")).toMatch(/provider quota/);
    expect(state.events.at(-1)).toBe("read_jobs");
    expect(state.events.filter((event) => event === "search_public")).toHaveLength(options.initial ? 1 : 2);
    expect(state.events.includes("write_company_contact_evidence")).toBe(!options.initial);
  });

  it.each(["SCOUT_MODEL_INVALID", "SCOUT_MODEL_INCOMPLETE"])("shows retrieved pages when structured checks cannot finish: %s", async (modelError) => {
    const state = fixture({ initial: true, modelError });
    const result = await state.service.run(scoutUserId, query);
    expect(result.unverified_leads?.length).toBeGreaterThan(0);
    expect(result.status).toBe("partial");
    expect(state.events).not.toContain("write_company_contact_evidence");
    expect(state.searches).toHaveLength(1);
  });

  it.each([400, 429])("distinguishes provider-rejected JSON from a quota outage through the actual adapter (HTTP %i)", async (status) => {
    let calls = 0;
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "synthetic-key", model: "openai/gpt-oss-20b", fetch: async () => {
      calls++; return Response.json({ error: { code: status === 400 ? "json_validate_failed" : "rate_limit_exceeded", message: "private-provider-payload", failed_generation: "private-rejected-draft" } }, { status });
    } });
    const state = fixture({ initial: true, discoveryModel: createLangChainScoutModel(factory, "groq") });
    const operation = state.service.run(scoutUserId, query);
    const answer = await operation;
    if (status === 400) expect(answer.unverified_leads?.length).toBeGreaterThan(0);
      expect(answer.status).toBe("partial");
      expect(answer.alumni).toHaveLength(1);
      expect(JSON.stringify(answer)).not.toContain("private-");
    expect(calls).toBe(1);
    expect(state.events).not.toContain("write_company_contact_evidence");
  });
});
