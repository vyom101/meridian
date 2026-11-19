import { describe, expect, it } from "vitest";
import { promisingLeads, resolveLeadContacts } from "../src/lib/agents/scout/lead-contacts";
import { roleQuery, targetJobQuery } from "../src/lib/agents/scout/combined";
import type { ScoutDiscoveryBatch, ScoutSource } from "../src/lib/agents/scout/schemas";

// Test-only fixtures: fictional company and person, never shown in the app.
const lead: ScoutSource = { url: "https://jobs.board.example/brightlane/founders-office", title: "Founder's Office at Brightlane", content: "Founder's Office at Brightlane • Mumbai • Hybrid. Hiring contact: Asha Verma, Founder at Brightlane. Apply with your CV." };
const site: ScoutSource = { url: "https://brightlane.example/about", title: "About Brightlane", content: "Brightlane at brightlane.example is a startup in Mumbai building tools for small shops." };
const profile: ScoutSource = { url: "https://www.linkedin.com/in/asha-verma-brightlane", title: "Asha Verma - Founder - Brightlane | LinkedIn", content: "Asha Verma. Founder at Brightlane. Mumbai, Maharashtra." };
const company = { name: "Brightlane", domain: "brightlane.example", headcount_range: null, hq_location: "Mumbai", work_policy: null, industry_tags: [], evidence: [{ source_url: site.url, quote: site.content }] };

function run(options: { people?: unknown; profiles?: ScoutSource[]; companies?: unknown[] } = {}) {
  const saved: ScoutDiscoveryBatch[] = [], searches: string[] = [];
  const promise = resolveLeadContacts({
    leads: [lead],
    model: { async extractLeadPeople() { return options.people ?? { people: [{ company_name: "Brightlane", full_name: "Asha Verma", job_title: "Founder", quote: "Asha Verma, Founder at Brightlane" }] }; },
      async extractCompanyDetails() { return { companies: options.companies ?? [company], contacts: [] }; } },
    search: async (text) => { searches.push(text); return /LinkedIn/.test(text) ? options.profiles ?? [profile] : [site]; },
    save: async (batch) => { saved.push(batch); },
  });
  return { promise, saved, searches };
}

describe("named hiring contacts on startup job pages", () => {
  it("confirms the company's site, finds the person's LinkedIn and saves them", async () => {
    const state = run();
    expect(await state.promise).toEqual({ domains: ["brightlane.example"], saved: 1, namedOnly: [] });
    expect(state.searches).toEqual(['"Brightlane" official website', '"Asha Verma" Brightlane LinkedIn']);
    expect(state.saved[0].contacts[0]).toMatchObject({ full_name: "Asha Verma", job_title: "Founder", seniority_level: "cxo", linkedin_url: "https://www.linkedin.com/in/asha-verma-brightlane", email: null });
    expect(state.saved[0].companies[0]).toMatchObject({ domain: "brightlane.example", industry_tags: ["startup"] });
  });

  it("saves nothing when the person isn't really named on the page", async () => {
    const state = run({ people: { people: [{ company_name: "Brightlane", full_name: "Ravi Kumar", job_title: "HR", quote: "Ravi Kumar, HR at Brightlane" }] } });
    expect(await state.promise).toEqual({ domains: [], saved: 0, namedOnly: [] });
    expect(state.saved).toEqual([]);
  });

  it("saves nothing without a LinkedIn profile that names both the person and the company", async () => {
    const other = { ...profile, title: "Asha Verma - Designer - Otherco | LinkedIn", content: "Asha Verma. Designer at Otherco." };
    const state = run({ profiles: [other] });
    // Not saved, but still offered: the person really is named on the job page, which is the way in.
    expect(await state.promise).toEqual({ domains: [], saved: 0, namedOnly: [{ full_name: "Asha Verma", job_title: "Founder", company_name: "Brightlane", source_url: lead.url, source_title: lead.title, quote: "Asha Verma, Founder at Brightlane" }] });
    expect(state.saved).toEqual([]);
  });

  it("saves nothing when the company's own website isn't among the pages", async () => {
    const state = run({ companies: [{ ...company, domain: "brightlane-shop.example", evidence: [{ source_url: lead.url, quote: "Founder's Office at Brightlane" }] }] });
    expect((await state.promise).saved).toBe(0);
  });

  it("only spends lookups on pages that name a hiring person in the requested city", () => {
    const noPerson = { ...lead, url: "https://jobs.board.example/x", content: "Brightlane is hiring in Mumbai." };
    const elsewhere = { ...lead, url: "https://jobs.board.example/y", content: lead.content.replace("Mumbai", "Pune") };
    expect(promisingLeads([lead, noPerson, elsewhere, profile], "Mumbai").map((source) => source.url)).toEqual([lead.url]);
  });
});

describe("role-less startup requests search for what the student wants", () => {
  it("uses a saved target role, then the top skill, then falls back", () => {
    const plan = { job_query: null, startup_only: true };
    expect(targetJobQuery(plan, { preferences: { locations: [], workPolicies: [], roles: ["Data analyst"], avoidKeywords: [], avoidCompanies: [] }, skills: ["Python"] })).toBe("Data analyst");
    expect(targetJobQuery(plan, { preferences: null, skills: ["Python", "React"] })).toBe("Python developer");
    expect(targetJobQuery(plan, undefined)).toBe("startup");
    expect(targetJobQuery({ job_query: "frontend intern", startup_only: true }, undefined)).toBe("frontend intern");
  });
});

describe("job queries keep only the role", () => {
  it.each([["startup jobs in Mumbai", null], ["jobs", null], ["hybrid roles at startups with 10-20 people", null], ["frontend intern", "frontend intern"], ["Python developer jobs in Mumbai", "Python developer"], [null, null]] as const)("%j becomes %j", (value, expected) => {
    expect(roleQuery(value)).toBe(expected);
  });
});
