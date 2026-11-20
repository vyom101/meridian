import { describe, expect, it } from "vitest";
import { alumniSearchQuery, employerInSector, sectorTerms } from "../src/lib/agents/scout/alumni";

// Test-only fixtures: fictional employers.
const card = (company_name: string, industry_tags: string[] = [], headcount_range: string | null = null) => ({ company_name, industry_tags, headcount_range });
const filters = { company_name: null, company_location: null, headcount_range: null, work_policy: null, industry: null, seniority_level: null, is_alumni: true, college_name: "St. Francis Institute of Technology", person_location: null, use_my_college: true };

describe("alumni employer sector", () => {
  it("reads banks, startups and fintech as sectors", () => {
    expect(sectorTerms("banking")).toEqual(["bank"]);
    expect(sectorTerms("Banks")).toEqual(["bank"]);
    expect(sectorTerms("Startup")).toEqual(["startup"]);
    expect(sectorTerms("FinTech")).toEqual(["fintech"]);
  });
  it("keeps only alumni whose employer is in the requested sector", () => {
    expect(employerInSector(card("Example Bank Ltd"), "banking")).toBe(true);
    expect(employerInSector(card("Example Payments", ["Banking"]), "banking")).toBe(true);
    expect(employerInSector(card("Example Consulting", ["IT Services"]), "banking")).toBe(false);
    expect(employerInSector(card("Tiny Labs", ["Startup"]), "Startup")).toBe(true);
    expect(employerInSector(card("Small Co", [], "11-50"), "Startup")).toBe(true);
    expect(employerInSector(card("Huge Corp", [], "10000+"), "Startup")).toBe(false);
    expect(employerInSector(card("Unknown Size Co"), "Startup")).toBe(false);
  });
  it("searches profiles for the sector, or the named employer instead", () => {
    expect(alumniSearchQuery({ ...filters, industry: "Banking" })).toContain("(bank)");
    expect(alumniSearchQuery({ ...filters, industry: "Startup" })).toContain("startup");
    const named = alumniSearchQuery({ ...filters, company_name: "Example Corp", industry: "Banking" });
    expect(named).toContain('"Example Corp"');
    expect(named).not.toContain("(bank)");
  });
});

import { createScoutService } from "../src/lib/agents/scout/service";
import type { ScoutCard } from "../src/lib/agents/scout/schemas";
import { scoutUserId } from "./fixtures/scout";

describe("alumni at a kind of employer through the Scout workflow", () => {
  const alum = (id: string, company_name: string, industry_tags: string[], headcount_range: string | null = null): ScoutCard => ({
    company_id: `company-${id}`, company_name, company_domain: `${id}.example`, company_location: null, headcount_range, work_policy: null, industry_tags,
    contact_id: `contact-${id}`, contact_name: `Person ${id}`, title: "Analyst", seniority_level: "ic", person_location: "Mumbai", is_alumni: true, alumni_college_name: "St. Francis Institute of Technology",
    action: { type: "linkedin", url: `https://www.linkedin.com/in/person-${id}` }, contact_provenance: [{ source_url: `https://www.linkedin.com/in/person-${id}`, quote: "Analyst", source_query: "q", discovered_at: new Date().toISOString() }] as never,
  });
  const saved = [alum("bank", "Example Bank Ltd", []), alum("startup", "Tiny Labs", ["Startup"], "11-50"), alum("big", "Huge Consulting", ["IT Services"], "10000+")];
  async function run(query: string, industry: string | null) {
    const reads: unknown[] = [];
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "St. Francis Institute of Technology" }; }, async queryLake(value) { reads.push(value); return saved; }, async upsertDiscoveries() {} },
      model: { async parseIntent() { return { ...filters, industry }; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractDiscoveries() { return { companies: [], contacts: [] }; }, async extractAlumniCandidates() { return { candidates: [] }; } },
      discovery: { async search() { return []; } },
    });
    const result = await service.run(scoutUserId, query);
    return { names: result.cards.map((row) => row.company_name), reads, filters: result.filters };
  }
  it("returns only alumni at banks", async () => {
    const { names, reads } = await run("Find alumni from my college working at banks", "banking");
    expect(names).toEqual(["Example Bank Ltd"]);
    // The exact saved-tag filter would hide "Example Bank Ltd", so the sector is matched after reading.
    expect(reads.every((value) => (value as { industry: unknown }).industry === null)).toBe(true);
  });
  it("returns only alumni at startups, even when the AI leaves the sector out", async () => {
    const startups = await run("Find alumni from my college working at startups", null);
    expect(startups.filters).toMatchObject({ industry: "Startup" });
    expect(startups.names).toEqual(["Tiny Labs"]);
  });
  it("still returns every alumnus for a general request", async () => {
    expect((await run("Find alumni from my college", null)).names).toHaveLength(3);
  });
});

import { alumniLeadFits } from "../src/lib/agents/scout/alumni";
describe("unverified alumni leads", () => {
  // Titles shaped like real public results; names are fictional.
  const lead = (title: string, excerpt = "") => ({ title, excerpt });
  const none = { company_name: null, industry: null };
  it("leaves out current students and college staff", () => {
    expect(alumniLeadFits(lead("Asha Rao - Student at Example Institute of Technology"), none)).toBe(false);
    expect(alumniLeadFits(lead("Ravi Nair - Attending Example Institute of Technology"), none)).toBe(false);
    expect(alumniLeadFits(lead("Meera Shah - Head of I.T. Department at Example Institute"), none)).toBe(false);
    expect(alumniLeadFits(lead("Kiran Das - Attended Example Institute of Technology"), none)).toBe(true);
  });
  it("needs a mention of the requested sector or employer", () => {
    expect(alumniLeadFits(lead("Neha Iyer - Example Bank", "Analyst at Example Bank"), { company_name: null, industry: "banking" })).toBe(true);
    expect(alumniLeadFits(lead("Arjun Pai - Product Analyst @ Example Fintech"), { company_name: null, industry: "banking" })).toBe(false);
    expect(alumniLeadFits(lead("Rohan Mehta - Co-founder at Tiny Labs"), { company_name: null, industry: "Startup" })).toBe(true);
    expect(alumniLeadFits(lead("Sara Khan - Attended Example Institute"), { company_name: null, industry: "Startup" })).toBe(false);
    expect(alumniLeadFits(lead("Dev Patel - Engineer at Example Corp"), { company_name: "Example Corp", industry: null })).toBe(true);
  });
});
