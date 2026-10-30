import { describe, expect, it } from "vitest";
import { createScoutService } from "../src/lib/agents/scout/service";
import { createLangChainScoutModel } from "../src/lib/agents/scout/model";
import { noScoutFilters, scoutUserId } from "./fixtures/scout";
import { jsonMessage, response, scriptedChat } from "./fixtures/chat";
import type { ScoutCard, ScoutDiscoveryBatch, ScoutSource } from "../src/lib/agents/scout/schemas";

const school = "Example College";
const company = { url: "https://acme.example/about", title: "Acme", content: "Acme official website acme.example." };
const identity = { name: "Acme", domain: "acme.example", evidence: [{ source_url: company.url, quote: company.content }] };
function store(cards: ScoutCard[], events: string[]) {
  return { async readActor() { return { id: scoutUserId, role: "student", collegeName: school }; }, async queryLake() { events.push("read"); return [...cards]; }, async upsertDiscoveries(_id: string, _query: string, batch: ScoutDiscoveryBatch) {
    events.push("write");
    for (const person of batch.contacts) cards.push({ company_id: person.company_domain, company_name: batch.companies[0].name, headcount_range: null, work_policy: null, company_location: null, contact_id: person.linkedin_url, contact_name: person.full_name, title: person.job_title, is_alumni: true, alumni_college_name: school, person_location: person.location, action: { type: "linkedin", url: person.linkedin_url }, contact_provenance: person.evidence });
  } };
}
describe("alumni API request savings with complete write-back", () => {
  it("saves six same-employer alumni with one model request and one employer lookup", async () => {
    const profiles: ScoutSource[] = Array.from({ length: 6 }, (_, i) => ({ url: `https://www.linkedin.com/in/person-${i}`, title: `Person ${i} - Software Engineer at Acme`, content: `Person ${i} - Software Engineer at Acme\nEducation: ${school}\nLocation: Mumbai, Maharashtra, India` }));
    const transport = scriptedChat(Array.from({ length: 6 }, () => response([jsonMessage({ companies: [identity] })])));
    const events: string[] = [], cards: ScoutCard[] = []; let employerSearches = 0;
    const service = createScoutService({ store: store(cards, events), model: createLangChainScoutModel(transport.factory, "deepseek"), discovery: { async search(query) { if (query.includes("official website")) { employerSearches++; return [company]; } return profiles; } } });
    const result = await service.run(scoutUserId, "Find alumni at Acme in Mumbai");
    expect(result.cards).toHaveLength(6); expect(result.new_match_count).toBe(6);
    expect(employerSearches).toBe(1); expect(transport.requests).toHaveLength(1);
    expect(events).toEqual(["read", ...Array.from({ length: 6 }, () => "write"), "read"]);
  });
  it("analyzes unchanged public profile evidence once across retrieval lenses", async () => {
    const profile = { url: "https://www.linkedin.com/in/asha-rao", title: "Asha Rao - Software Engineer | Acme", content: "Asha Rao - Software Engineer | Acme\nAsha Rao is an alumnus of Example College.\nLocation: Mumbai" };
    const person = { full_name: "Asha Rao", job_title: "Software Engineer", company_name: "Acme", linkedin_url: profile.url, college_name: school, location: "Mumbai", seniority_level: "ic", evidence: [{ source_url: profile.url, quote: profile.content }] };
    let extractions = 0; const cards: ScoutCard[] = [];
    const service = createScoutService({ store: store(cards, []),
      model: { async parseIntent() { return noScoutFilters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { extractions++; return { candidates: [person] }; }, async extractDiscoveries() { return { companies: [{ ...identity, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [] }], contacts: [] }; } },
      discovery: { async search(query) { return query.includes("official website") ? [company] : [profile]; } },
    });
    expect((await service.run(scoutUserId, "Find alumni from my college in Mumbai")).cards).toHaveLength(1);
    expect(extractions).toBe(1);
  });
  it("reanalyzes a profile when a later retrieval adds new evidence", async () => {
    const initial = { url: "https://www.linkedin.com/in/asha-rao", title: "Asha Rao - Software Engineer | Acme", content: "Asha Rao - Software Engineer | Acme\nEducation: Example College" };
    const complete = { ...initial, content: initial.content + "\nAsha Rao is an alumnus of Example College.\nLocation: Mumbai" };
    let extractions = 0, searches = 0; const cards: ScoutCard[] = [];
    const service = createScoutService({ store: store(cards, []),
      model: { async parseIntent() { return noScoutFilters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates(_query, sources) { extractions++; return { candidates: sources[0].content.includes("Location:") ? [{ full_name: "Asha Rao", job_title: "Software Engineer", company_name: "Acme", linkedin_url: complete.url, college_name: school, location: "Mumbai", seniority_level: "ic", evidence: [{ source_url: complete.url, quote: complete.content }] }] : [] }; }, async extractDiscoveries() { return { companies: [{ ...identity, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [] }], contacts: [] }; } },
      discovery: { async search(query) { return query.includes("official website") ? [company] : [++searches === 1 ? initial : complete]; } },
    });
    expect((await service.run(scoutUserId, "Find alumni in Mumbai")).cards).toHaveLength(1);
    expect(extractions).toBe(2);
  });
  it("retains an unchanged employment document when new education evidence joins its batch", async () => {
    const profile = { url: "https://www.linkedin.com/in/asha-rao", title: "Asha Rao - Software Engineer at Acme", content: "Asha Rao - Software Engineer at Acme\nEducation details are available separately.\nLocation: Mumbai" };
    const directory = { url: "https://college.example/graduates", title: "Example College graduates", content: "Asha Rao is an alumnus of Example College. https://www.linkedin.com/in/asha-rao" };
    const cards: ScoutCard[] = []; let searches = 0, extractions = 0;
    const service = createScoutService({ store: store(cards, []),
      model: { async parseIntent() { return noScoutFilters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates(_query, sources) { extractions++; return { candidates: sources.length === 2 ? [{ full_name: "Asha Rao", job_title: "Software Engineer", company_name: "Acme", linkedin_url: profile.url, college_name: school, location: "Mumbai", seniority_level: "ic", evidence: [profile, directory].map((source) => ({ source_url: source.url, quote: source.content })) }] : [] }; }, async extractDiscoveries() { return { companies: [{ ...identity, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [] }], contacts: [] }; } },
      discovery: { async search(query) { return query.includes("official website") ? [company] : ++searches === 1 ? [profile] : [profile, directory]; } },
    });
    expect((await service.run(scoutUserId, "Find alumni in Mumbai")).cards).toHaveLength(1);
    expect(extractions).toBe(2);
  });
  it("still checks each person's published email when employer sources are shared", async () => {
    const profiles = Array.from({ length: 2 }, (_, i) => ({ url: `https://www.linkedin.com/in/person-${i}`, title: `Person ${i} - Software Engineer at Acme`, content: `Person ${i} - Software Engineer at Acme\nEducation: Example College\nLocation: Mumbai` }));
    const employer = { ...company, content: company.content + "\n" + profiles.map((p, i) => `Person ${i} is Software Engineer at Acme. Contact Person ${i}: person${i}@acme.example ${p.url}`).join("\n") };
    let resolutions = 0, lookups = 0; const emails: (string | null)[] = [], cards: ScoutCard[] = [];
    const base = store(cards, []);
    const service = createScoutService({ store: { ...base, async upsertDiscoveries(id, query, batch) { emails.push(...batch.contacts.map((p) => p.email)); await base.upsertDiscoveries(id, query, batch); } },
      model: { async parseIntent() { return noScoutFilters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { throw Error("Labelled fields need no inference"); }, async extractDiscoveries(query) { resolutions++; const i = query.includes("Person 0") ? 0 : 1; return { companies: [{ ...identity, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [] }], contacts: [{ company_domain: "acme.example", full_name: `Person ${i}`, job_title: "Software Engineer", seniority_level: "ic", email: `person${i}@acme.example`, linkedin_url: profiles[i].url, location: null, is_alumni: null, alumni_college_name: null, alumni_graduation_year: null, evidence: [{ source_url: employer.url, quote: employer.content }] }] }; } },
      discovery: { async search(query) { if (query.includes("official website")) { lookups++; return [employer]; } return profiles; } },
    });
    expect((await service.run(scoutUserId, "Find alumni at Acme in Mumbai")).cards).toHaveLength(2);
    expect(lookups).toBe(1); expect(resolutions).toBe(2);
    expect(emails).toEqual(["person0@acme.example", "person1@acme.example"]);
  });
  it("finds a non-engineering alumnus from a public directory when profile-site retrieval is empty", async () => {
    const directory = { url: "https://acme.example/college-graduates", title: "College graduates at Acme", content: "Asha Rao is Designer at Acme. Asha Rao is an alumnus of Example College. Location: Mumbai. Profile: https://www.linkedin.com/in/asha-rao" };
    const cards: ScoutCard[] = [], searches: string[] = [];
    const service = createScoutService({ store: store(cards, []),
      model: { async parseIntent() { throw Error("Simple intent"); }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [{ full_name: "Asha Rao", job_title: "Designer", company_name: "Acme", linkedin_url: "https://www.linkedin.com/in/asha-rao", college_name: school, location: "Mumbai", seniority_level: "ic", evidence: [{ source_url: directory.url, quote: directory.content }] }] }; }, async extractDiscoveries() { return { companies: [{ ...identity, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [] }], contacts: [] }; } },
      discovery: { async search(query) { searches.push(query); return query.includes("official website") ? [company] : query.includes("site:linkedin.com/in/") ? [] : [directory]; } },
    });
    expect((await service.run(scoutUserId, "Find alumni at Acme in Mumbai")).cards.map((card) => card.contact_name)).toEqual(["Asha Rao"]);
    expect(searches.every((query) => query.includes("Acme"))).toBe(true);
  });
  it.each(["Delhi", "Hyderabad"])("checks public directories and saves verified alumni in %s when profile-only search is empty", async (city) => {
    const directory = { url: "https://college.example/alumni", title: "Example College alumni", content: `Asha Rao is Designer at Acme. Asha Rao is an alumnus of Example College. Location: ${city}. Profile: https://www.linkedin.com/in/asha-rao` };
    const cards: ScoutCard[] = [], events: string[] = [], searches: string[] = [];
    const service = createScoutService({ store: store(cards, events),
      model: { async parseIntent() { throw Error("Simple city intent"); }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [{ full_name: "Asha Rao", job_title: "Designer", company_name: "Acme", linkedin_url: "https://www.linkedin.com/in/asha-rao", college_name: school, location: city, seniority_level: "ic", evidence: [{ source_url: directory.url, quote: directory.content }] }] }; }, async extractDiscoveries() { return { companies: [{ ...identity, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [] }], contacts: [] }; } },
      discovery: { async search(query) { searches.push(query); return query.includes("official website") ? [company] : query.includes("site:linkedin.com/in/") ? [] : [directory]; } },
    });
    const result = await service.run(scoutUserId, `Find alumnis from my college in ${city}`);
    expect(result.cards.map((card) => card.contact_name)).toEqual(["Asha Rao"]);
    expect(result.filters).toMatchObject({ college_name: school, person_location: city, company_location: null });
    expect(searches.some((query) => !query.includes("site:linkedin.com/in/") && query.includes(city))).toBe(true);
    expect(events).toEqual(["read", "write", "read"]);
  });
});
