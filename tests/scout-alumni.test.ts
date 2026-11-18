import { describe, expect, it } from "vitest";
import { createScoutService, type ScoutModel, type ScoutStore } from "../src/lib/agents/scout/service";
import { noScoutFilters, scoutUserId } from "./fixtures/scout";
import type { ScoutCard } from "../src/lib/agents/scout/schemas";
import { alumniSearchQuery, validateAlumniCandidates } from "../src/lib/agents/scout/alumni";
import { scoutContactItem } from "../src/lib/agents/scout/presentation";

const college = "St. Francis Institute of Technology";
const person = { url: "https://www.linkedin.com/in/priya-alumni", title: "Priya Rao - Vice President at Acme", content: `Priya Rao - Vice President at Acme. Education: ${college}. Location: Mumbai.` };
const company = { url: "https://acme.example/about", title: "About Acme", content: "Acme builds cloud software. Our official website is acme.example." };
const candidate = { full_name: "Priya Rao", job_title: "Vice President", company_name: "Acme", linkedin_url: person.url, college_name: college, location: "Mumbai", seniority_level: "vp", evidence: [{ source_url: person.url, quote: person.content }] };
const batch = {
  companies: [{ name: "Acme", domain: "acme.example", headcount_range: null, hq_location: null, work_policy: null, industry_tags: [], evidence: [{ source_url: company.url, quote: company.content }] }],
  contacts: [{ company_domain: "acme.example", full_name: candidate.full_name, job_title: candidate.job_title, seniority_level: "vp", email: null, linkedin_url: person.url, location: "Mumbai", is_alumni: true, alumni_college_name: college, alumni_graduation_year: null, evidence: candidate.evidence }],
};

describe("people-first alumni discovery", () => {
  const filters = { ...noScoutFilters, college_name: "sfit", is_alumni: true, seniority_level: "vp_plus" as const };
  it("does not bias a general alumni search towards college alumni associations or impose VP seniority", () => {
    const query = alumniSearchQuery({ ...filters, seniority_level: null, person_location: "Mumbai" });
    expect(query).toContain(college);
    expect(query).toContain("Mumbai");
    expect(query).not.toMatch(/\balumni\b|Vice President/i);
    expect(alumniSearchQuery(filters)).toContain('"Vice President"');
  });
  it("retrieves VP+ profiles titled VP, founder or chief and HR titles beyond 'recruiter'", () => {
    expect(alumniSearchQuery(filters)).toMatch(/\bVP\b.*\bfounder\b.*\bCTO\b/);
    expect(alumniSearchQuery({ ...filters, seniority_level: "recruiter" })).toContain('"talent acquisition"');
  });
  it("binds a person's city without also requiring their employer to be headquartered there", async () => {
    const card = { company_name: "Acme", company_location: "London", contact_id: "person", contact_name: candidate.full_name, seniority_level: "vp", person_location: "Mumbai", is_alumni: true, alumni_college_name: college, action: { type: "linkedin", url: person.url }, contact_provenance: candidate.evidence } as ScoutCard;
    const reads: unknown[] = [];
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake(value) { reads.push(value); return value.company_location ? [] : [card]; }, async upsertDiscoveries() { throw Error("No new public evidence"); } },
      model: { async parseIntent() { return { ...noScoutFilters, use_my_college: true, company_location: "Mumbai" }; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [] }; }, async extractDiscoveries() { throw Error("No sources"); } },
      discovery: { async search() { return []; } },
    });
    const result = await service.run(scoutUserId, "Find alumni from my college working in Mumbai");
    expect(result.filters).toMatchObject({ company_location: null, person_location: "Mumbai", seniority_level: null });
    expect(result.cards).toEqual([card]);
    expect(reads).toHaveLength(2);
  });
  it.each(["Find alumni from my college at organizations headquartered in Mumbai", "Find alumni from my college in Mumbai at organizations based in London"])("preserves an explicit employer location: %s", async (query) => {
    const intent = { ...noScoutFilters, use_my_college: true, company_location: query.includes("London") ? "London" : "Mumbai", person_location: query.includes("London") ? "Mumbai" : null };
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake() { return []; }, async upsertDiscoveries() { throw Error("No evidence"); } },
      model: { async parseIntent() { return intent; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [] }; }, async extractDiscoveries() { throw Error("No sources"); } },
      discovery: { async search() { return []; } },
    });
    expect((await service.run(scoutUserId, query)).filters).toMatchObject({ company_location: intent.company_location, person_location: intent.person_location });
  });
  it("refreshes public alumni even when five matches are saved, then returns the saved union", async () => {
    const saved = Array.from({ length: 5 }, (_, index) => ({ company_id: `company-${index}`, company_name: `Employer ${index}`, contact_id: `person-${index}`, is_alumni: true, alumni_college_name: college, seniority_level: "vp", action: { type: "linkedin", url: `https://www.linkedin.com/in/saved-${index}` }, contact_provenance: candidate.evidence } as ScoutCard));
    const added = { ...saved[0], contact_id: "new-person", company_name: "Acme", action: { type: "linkedin" as const, url: person.url } };
    let committed = false, searches = 0;
    const events: string[] = [];
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake() { events.push("read"); return committed ? [...saved, added] : saved; }, async upsertDiscoveries(_id, _query, value) { expect(value.contacts[0].linkedin_url).toBe(person.url); events.push("commit"); committed = true; } },
      model: { async parseIntent() { return { ...filters, use_my_college: true }; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [candidate] }; }, async extractDiscoveries() { return { ...batch, contacts: [] }; } },
      discovery: { async search() { events.push("search"); return ++searches === 1 ? [person] : [company]; } },
    });
    const result = await service.run(scoutUserId, "Find senior alumni from my college");
    expect(result.cards).toEqual([...saved, added]);
    expect(result).toMatchObject({ saved_match_count: 5, new_match_count: 1 });
    expect(result.used_external_search).toBe(true);
    expect(events).toEqual(["read", "search", "search", "commit", "read"]);
  });
  it("tries the broader public query after an empty first search", async () => {
    let searches = 0, committed = false;
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake() { return []; }, async upsertDiscoveries() { committed = true; } },
      model: { async parseIntent() { return filters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [candidate] }; }, async extractDiscoveries() { return { ...batch, contacts: [] }; } },
      discovery: { async search() { return ++searches === 1 ? [] : searches === 2 ? [person] : [company]; } },
    });
    await service.run(scoutUserId, "Find senior alumni from my college");
    expect(committed).toBe(true); expect(searches).toBe(3);
  });
  it("accepts published education and title evidence despite a saved college abbreviation", () => {
    expect(validateAlumniCandidates({ candidates: [candidate] }, [person], filters)).toEqual([candidate]);
  });
  it("recovers a missing name only from the same individual profile's published heading", () => {
    const quote = `Vice President at Acme. Education: ${college}. Location: Mumbai.`;
    const value = { ...candidate, evidence: [{ source_url: person.url, quote }] };
    expect(validateAlumniCandidates({ candidates: [value] }, [person], filters)[0].evidence[0].quote).toBe(person.content);
    const otherPerson = { ...person, content: `Another Person - ${quote} Colleague: Priya Rao.` };
    expect(validateAlumniCandidates({ candidates: [value] }, [otherPerson], filters)).toEqual([]);
  });
  it.each([
    { ...candidate, college_name: "St. Francis Institute of Management and Research" },
    { ...candidate, job_title: "Assistant Vice President" },
    { ...candidate, linkedin_url: "https://www.linkedin.com/in/another-person" },
    { ...candidate, evidence: [{ source_url: person.url, quote: "An invented alumni relationship" }] },
  ])("omits an unsupported alumni candidate: $college_name $job_title", (value) => {
    expect(validateAlumniCandidates({ candidates: [value] }, [person], filters)).toEqual([]);
  });
  it("keeps person location separate from employer HQ and gives a published LinkedIn action", () => {
    const item = scoutContactItem({ company_id: "company", company_name: "Acme", headcount_range: null, work_policy: null, company_location: "London", contact_id: "person", contact_name: candidate.full_name, title: candidate.job_title, is_alumni: true, alumni_college_name: college, person_location: "Mumbai", action: { type: "linkedin", url: person.url }, contact_provenance: candidate.evidence }, true);
    expect(item).toMatchObject({ recordKind: "alumni", href: person.url });
    expect(item.detail).toContain("Mumbai");
    expect(item.detail).not.toMatch(/London|Size unknown|Work policy unknown/);
  });
  it("does not shortlist a school vice-president even when the school itself is named as the employer", () => {
    const source = { ...person, content: `Priya Rao - Vice President | SFIT (2025–2026). Education: ${college}. Location: Mumbai.` };
    const value = { ...candidate, company_name: "SFIT (2025–2026)", evidence: [{ source_url: person.url, quote: source.content }] };
    expect(validateAlumniCandidates({ candidates: [value] }, [source], filters)).toEqual([]);
  });
  it("resolves the employer only after finding sourced alumni, commits, then returns a final lake read", async () => {
    const events: string[] = [], searches: string[] = [];
    let committed = false;
    const card: ScoutCard = { company_id: "company", company_name: "Acme", headcount_range: null, work_policy: null, company_location: null, contact_id: "person", contact_name: candidate.full_name, title: candidate.job_title, seniority_level: "vp", is_alumni: true, alumni_college_name: college, action: { type: "linkedin", url: person.url }, contact_provenance: candidate.evidence };
    const store: ScoutStore = {
      async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; },
      async queryLake(filters) { events.push("read"); expect(filters.college_name).toBe(college); return committed ? [card] : []; },
      async upsertDiscoveries(_user, _query, value) { events.push("commit"); expect(value.contacts[0].linkedin_url).toBe(person.url); committed = true; },
    };
    const model: ScoutModel & { extractAlumniCandidates(query: string, sources: unknown[]): Promise<unknown> } = {
      async parseIntent() { return { ...noScoutFilters, use_my_college: true, is_alumni: true }; },
      async invokeTool(_name, args, execute) { return execute(args); },
      async extractAlumniCandidates() { events.push("shortlist"); return { candidates: [candidate] }; },
      async extractDiscoveries(_query, sources) { events.push("verify"); expect(sources.map((source) => source.url)).toEqual([company.url]); return { ...batch, contacts: [] }; },
    };
    const service = createScoutService({ store, model, discovery: { async search(query) { events.push("search"); searches.push(query); return searches.length === 1 ? [person] : [company]; } } });
    const result = await service.run(scoutUserId, "Find senior alumni from my college");
    expect(result.cards).toEqual([card]);
    expect(events).toEqual(["read", "search", "search", "search", "verify", "commit", "read"]);
    expect(searches[0]).toContain(college);
    expect(searches[0]).not.toContain("Required filters:");
    expect(searches[2]).toContain("Acme");
    expect(searches[2]).toContain("official website");
  });
  it("does not return an unsaved alumnus when the transactional write fails", async () => {
    const events: string[] = [];
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake() { events.push("read"); return []; }, async upsertDiscoveries() { events.push("write"); throw Error("database unavailable"); } },
      model: { async parseIntent() { return filters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [candidate] }; }, async extractDiscoveries() { return { ...batch, contacts: [] }; } },
      discovery: { async search() { events.push("search"); return events.filter((event) => event === "search").length === 1 ? [person] : [company]; } },
    });
    await expect(service.run(scoutUserId, "Find senior alumni from my college")).rejects.toMatchObject({ code: "SCOUT_WRITE_FAILED" });
    expect(events).toEqual(["read", "search", "search", "search", "write"]);
  });
  it("never uses a company-only legacy hit as an alumni match or enriches beyond the shared search budget", async () => {
    let searches = 0, writes = 0;
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake() { return [{ company_name: "Acme", is_alumni: true } as ScoutCard]; }, async upsertDiscoveries() { writes++; } },
      model: { async parseIntent() { return filters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [candidate] }; }, async extractDiscoveries() { throw Error("No enrichment budget remains"); } },
      discovery: { async search() { searches++; return [person]; } },
    });
    const result = await service.runBound(scoutUserId, "Find senior alumni from my college", filters, { maxExternalCalls: 1 });
    expect(result).toMatchObject({ cards: [], discovery_limited: true });
    expect(searches).toBe(1); expect(writes).toBe(0);
  });
  it("tries one broader retrieval phrase without broadening the verified college, then saves before rereading", async () => {
    let searches = 0, shortlists = 0, committed = false;
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake() { return []; }, async upsertDiscoveries(_id, _query, value) { expect(value.contacts[0]).toMatchObject({ is_alumni: true, alumni_college_name: college }); committed = true; } },
      model: { async parseIntent() { return filters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates(query) { expect(query).toContain(college); return { candidates: ++shortlists === 1 ? [] : [candidate] }; }, async extractDiscoveries() { return { ...batch, contacts: [] }; } },
      discovery: { async search(query) { searches++; if (searches === 2) expect(query).toContain('"St. Francis Institute"'); return searches < 3 ? [person] : [company]; } },
    });
    await service.run(scoutUserId, "Find senior alumni from my college");
    expect(searches).toBe(3); expect(committed).toBe(true);
  });
});
