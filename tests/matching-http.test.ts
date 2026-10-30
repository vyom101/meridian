import { describe, expect, it } from "vitest";
import { createMatchingHandlers } from "../src/lib/matching/http";
import { DashboardError } from "../src/lib/dashboard/read-model";
import type { PublicJob } from "../src/lib/jobs/types";
import { profile, repositories } from "./fixtures/resume";

const userId = "10000000-0000-4000-8000-000000000001";
const evidence = { graduationYear: 2027, profile, repositories };
const job = (id: number): PublicJob => ({ id: String(id), title: "Engineering Intern", companyName: "Employer", companyId: "company", description: "Build React applications.", location: "Mumbai", workPolicy: "hybrid", keywords: ["React"], applyUrl: "https://employer.com/apply", sourceUrl: "https://employer.com/job", source: "Ashby", lastVerifiedAt: "2026-10-21T00:00:00Z", isOpen: true });
const request = (search = "") => new Request(`https://placement.example.org/api/jobs/matches${search}`);

describe("private matching HTTP boundary", () => {
  it("denies absent and non-student sessions before reading private evidence or catalog", async () => {
    let reads = 0;
    const dependencies = { readEvidence: async () => { reads++; return evidence; }, querySaved: async () => { reads++; return []; } };
    const anonymous = createMatchingHandlers({ ...dependencies, requireSession: async () => { throw new DashboardError("ACCOUNT_REQUIRED", "Sign in.", 401); } });
    const officer = createMatchingHandlers({ ...dependencies, requireSession: async () => ({ userId, role: "tpo" }) });
    expect((await anonymous.get(request())).status).toBe(401);
    expect((await officer.get(request())).status).toBe(403);
    expect(reads).toBe(0);
  });
  it("rejects untrusted identity, evidence, duplicate filters and invalid bounds", async () => {
    let reads = 0;
    const api = createMatchingHandlers({ requireSession: async () => ({ userId, role: "student" }), readEvidence: async () => { reads++; return evidence; }, querySaved: async () => [] });
    for (const query of ["?userId=other", "?evidence=x", "?q=a&q=b", "?level=senior", "?showIneligible=1", "?location=" + "a".repeat(121), "?q=" + "a".repeat(201), "?page=9"]) {
      expect((await api.get(request(query))).status).toBe(400);
    }
    expect(reads).toBe(0);
  });
  it("uses trusted saved evidence and no more than four 25-row public catalog pages", async () => {
    const searches: unknown[] = [], owners: string[] = [];
    const api = createMatchingHandlers({ requireSession: async () => ({ userId, role: "student" }), readEvidence: async (owner) => { owners.push(owner); return evidence; }, querySaved: async (search) => { searches.push(search); return Array.from({ length: 25 }, (_, index) => job((search.page! - 1) * 25 + index)); } });
    const response = await api.get(request("?q=%20React%20&location=Mumbai&level=internship&showIneligible=false"));
    const result = await response.json();
    expect(result).toMatchObject({ scanned: 100, limited: true });
    expect(result.jobs).toHaveLength(100);
    expect(result.jobs[0].match.matchedSkills[0].skill).toBe("React");
    expect(owners).toEqual([userId]);
    expect(searches).toEqual([1, 2, 3, 4].map((page) => ({ query: "React", location: "Mumbai", page })));
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
  });
  it("stops at the last partial page and filters against saved student criteria", async () => {
    let pages = 0;
    const api = createMatchingHandlers({ requireSession: async () => ({ userId, role: "student" }), readEvidence: async () => evidence, querySaved: async () => { pages++; return [{ ...job(1), description: "2026 graduates only." }, job(2)]; } });
    const result = await (await api.get(request())).json();
    expect(result).toMatchObject({ scanned: 2, limited: false });
    expect(result.jobs.map((entry: PublicJob) => entry.id)).toEqual(["2"]);
    expect(pages).toBe(1);
    const all = await (await api.get(request("?showIneligible=true"))).json();
    expect(all.jobs).toHaveLength(2);
  });
  it("redacts failures and makes error responses private too", async () => {
    const api = createMatchingHandlers({ requireSession: async () => ({ userId, role: "student" }), readEvidence: async () => { throw new Error("database password secret"); }, querySaved: async () => [] });
    const response = await api.get(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("secret");
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
  it("retains marked stale catalog jobs in matches while excluding confirmed closures", async () => {
    const api = createMatchingHandlers({ requireSession: async () => ({ userId, role: "student" }), readEvidence: async () => evidence,
      querySaved: async () => [{ ...job(1), isOpen: false, needsRecheck: true }, { ...job(2), isOpen: false }, job(3)] });
    const result = await (await api.get(request())).json();
    expect(result.jobs.map((entry: PublicJob) => entry.id).sort()).toEqual(["1", "3"]);
    expect(result.jobs.find((entry: PublicJob) => entry.id === "1")).toMatchObject({ isOpen: false, needsRecheck: true });
  });
});
