import { describe, expect, it } from "vitest";
import { createDashboardCommandService, type DashboardCommandModel } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import type { DashboardSnapshot } from "../src/lib/dashboard/types";
import { fallbackSearchPlan, providerQuery, workPolicyFit } from "../src/lib/jobs/search-plan";
import { locationAlternatives } from "../src/lib/jobs/query-terms";
import { rankJobs, relevanceScore } from "../src/lib/matching/engine";
import type { JobMatch } from "../src/lib/matching/types";
import type { JobsResponse } from "../src/lib/jobs/types";

const blankIntent = { action: "job_search", jobQuery: "frontend", stage: null, outreachStage: null, channel: null, location: null, workPolicy: null, terms: [], companyName: null, headcountRange: null, alumniOnly: false, myCollegeOnly: false, seniority: null, minCgpa: null, verifiedCodeOnly: false };
const match = (patch: Partial<JobMatch> = {}): JobMatch => ({ level: "internship", fitScore: 60, eligibility: "needs_review", checks: [], matchedSkills: [{ skill: "React", sources: [] }], missingSkills: [], warnings: [], ...patch });
let n = 0;
const listing = (title: string, patch: Record<string, unknown> = {}) => ({ id: `40000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, companyId: null, title, companyName: "Employer", description: "Build user interfaces.", keywords: [], location: "Bengaluru", workPolicy: null, applyUrl: "https://jobs.example/apply", sourceUrl: "https://jobs.example/apply", source: "Jooble", isOpen: true, match: match(), ...patch }) as unknown as JobsResponse["jobs"][number];

describe("the assistant fetches the jobs a student asks for", () => {
  const snapshot = (): DashboardSnapshot => ({ ...demoSnapshot("student"), mode: "live", jobs: [], preferences: { locations: ["Bengaluru"], workPolicies: [], roles: [], avoidKeywords: ["sales"], avoidCompanies: [] } });

  it("runs every planned search, merges them and ranks what suits the request first", async () => {
    const searches: unknown[] = [];
    const model: DashboardCommandModel = {
      parseIntent: async () => blankIntent,
      planJobSearch: async (text, context) => { expect(context.preferences?.locations).toEqual(["Bengaluru"]); return { queries: ["React frontend", "frontend developer"], location: "Bengaluru", work_policy: "remote", level: "internship", must_have_skills: ["React"] }; },
    };
    const results: Record<string, JobsResponse["jobs"]> = {
      "React frontend intern": [listing("React Frontend Intern", { workPolicy: "remote" }), listing("Sales Intern"), listing("UI Intern", { workPolicy: "onsite" })],
      "frontend developer intern": [listing("Frontend Developer Intern", { match: match({ matchedSkills: [] , missingSkills: ["Vue"] }) }), listing("Web Intern"), listing("Junior Frontend Intern", { location: "Remote, India" }), listing("Frontend Trainee")],
    };
    const service = createDashboardCommandService({ load: async () => snapshot(), model,
      searchJobs: async (_userId, search) => { searches.push(search); return { jobs: results[search.query!] ?? [], errors: [], refreshedAt: new Date().toISOString() }; } });
    const result = await service.run({ role: "student", text: "find me remote React frontend internships" });
    expect(searches).toEqual([{ query: "React frontend intern", location: "Bengaluru" }, { query: "frontend developer intern", location: "Bengaluru" }]);
    expect(result.items[0].title).toBe("React Frontend Intern");
    expect(result.items.map((item) => item.title)).not.toContain("Sales Intern");
    expect(result.items.map((item) => item.title)).not.toContain("UI Intern");
    expect(result.items.find((item) => item.title === "Web Intern")?.detail).toContain("Work style not stated (you asked for remote)");
    expect(result.message).toContain("1 role set aside by your dealbreakers.");
    expect(result.message).toContain("1 role hidden because it states a work style other than remote.");
  });

  it("broadens once when a city is too narrow, and says so", async () => {
    const searches: { location?: string }[] = [];
    const service = createDashboardCommandService({ load: async () => snapshot(),
      model: { parseIntent: async () => blankIntent, planJobSearch: async () => ({ queries: ["data analyst"], location: "Nagpur", work_policy: null, level: "any", must_have_skills: [] }) },
      searchJobs: async (_userId, search) => { searches.push(search); return { jobs: search.location ? [] : [listing("Data Analyst", { location: "Pune" })], errors: [], refreshedAt: new Date().toISOString() }; } });
    const result = await service.run({ role: "student", text: "data analyst jobs in Nagpur" });
    expect(searches.map((search) => search.location)).toEqual(["Nagpur", undefined]);
    expect(result.message).toContain("Few matched in Nagpur, so I also searched without a city.");
    expect(result.items.map((item) => item.title)).toEqual(["Data Analyst"]);
  });

  it("falls back to the parsed request when the planner returns something invalid", async () => {
    const searches: unknown[] = [];
    const service = createDashboardCommandService({ load: async () => snapshot(),
      model: { parseIntent: async () => ({ ...blankIntent, jobQuery: "backend" }), planJobSearch: async () => ({ queries: [] }) },
      searchJobs: async (_userId, search) => { searches.push(search); return { jobs: [listing("Backend Intern")], errors: [], refreshedAt: new Date().toISOString() }; } });
    await service.run({ role: "student", text: "backend internships" });
    expect(searches[0]).toEqual({ query: "backend intern" });
  });
});

describe("search plan helpers", () => {
  it("adds the level word providers understand, once", () => {
    expect(providerQuery("frontend developer", "internship")).toBe("frontend developer intern");
    expect(providerQuery("frontend internship", "internship")).toBe("frontend internship");
    expect(providerQuery("data analyst", "entry_level")).toBe("data analyst fresher");
    expect(providerQuery("data analyst", "any")).toBe("data analyst");
  });
  it("reads the level from the request when no model is available", () => {
    expect(fallbackSearchPlan({ jobQuery: "react", location: "Pune", workPolicy: null }, "react internships in pune")).toMatchObject({ queries: ["react"], location: "Pune", level: "internship" });
  });
  it("keeps listings that don't state a work style, and only hides a clearly different one", () => {
    expect(workPolicyFit({ title: "Developer", location: "Pune", workPolicy: null }, "remote")).toBe("unknown");
    expect(workPolicyFit({ title: "Developer (Remote)", location: null, workPolicy: null }, "remote")).toBe("kept");
    expect(workPolicyFit({ title: "Developer", location: "Pune (On-site)", workPolicy: null }, "remote")).toBe("mismatch");
    expect(workPolicyFit({ title: "Developer", location: null, workPolicy: "hybrid" }, "remote")).toBe("mismatch");
  });
  it("knows a city's other spellings", () => {
    expect(locationAlternatives("Bengaluru")).toEqual(["bengaluru", "bangalore"]);
    expect(locationAlternatives("Kochi")).toEqual(["kochi", "cochin"]);
    expect(locationAlternatives("Nagpur")).toEqual(["nagpur"]);
  });
});

describe("relevance order", () => {
  const evidence = { graduationYear: 2027, profile: { skills: ["React", "TypeScript", "Node.js", "PostgreSQL"], past_experience: [] }, repositories: [] };
  it("prefers a role using much of the student's evidence over one naming a single known skill", () => {
    const ranked = rankJobs([
      { title: "Support Engineer", description: "Some React." },
      { title: "Full Stack Intern", description: "React, TypeScript, Node.js and PostgreSQL. Docker is a plus." },
    ], evidence, { level: "all" });
    expect(ranked.map((job) => job.title)).toEqual(["Full Stack Intern", "Support Engineer"]);
  });
  it("rewards titles that match the search", () => {
    const base = match({ level: "unknown" });
    expect(relevanceScore({ title: "React Developer", description: "" }, base, { query: "react developer" })).toBeGreaterThan(relevanceScore({ title: "Platform Engineer", description: "react" }, base, { query: "react developer" }));
  });
});
