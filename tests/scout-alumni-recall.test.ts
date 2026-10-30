import { describe, expect, it } from "vitest";
import { createScoutService } from "../src/lib/agents/scout/service";
import { noScoutFilters, scoutUserId } from "./fixtures/scout";
import type { ScoutCard, ScoutSource } from "../src/lib/agents/scout/schemas";
import { ScoutError } from "../src/lib/agents/scout/errors";

const college = "St. Francis Institute of Technology";
const profile = (i: number, complete = true): ScoutSource => ({ url: `https://www.linkedin.com/in/lead-${i}`, title: `Person ${i} - Software Engineer at Employer ${i}`, content: `Person ${i} - Software Engineer at Employer ${i}. ${complete ? "Education: " : ""}${college}. Location: Mumbai.` });
const employer = (i: number): ScoutSource => ({ url: `https://employer${i}.example/about`, title: `Employer ${i}`, content: `Employer ${i} official website employer${i}.example.` });

describe("alumni discovery recall", () => {
  it.each(["structured model", "published profile fields", "second page", "separator headline", "alumni wording"])("reads past five hits, verifies incomplete profiles, saves five distinct people using %s, and rereads the lake", async (mode) => {
    const cards: ScoutCard[] = [], events: string[] = [], searches: string[] = [];
    let shortlistCalls = 0;
    const getProfile = (i: number, complete = true) => { let value = profile(i, complete); if (mode === "alumni wording") value = { ...value, content: value.content.replace("Education:", "Alumni of") }; return mode === "separator headline" ? { ...value, title: value.title.replace("Engineer at", "Engineer |"), content: value.content.replace("Engineer at", "Engineer |") } : value; };
    const broad = [...Array.from({ length: 5 }, (_, i) => ({ url: `https://directory.example/page${i}`, title: "Directory", content: "No person facts." })), getProfile(1), getProfile(2), getProfile(3), getProfile(4, false), getProfile(5, false)];
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake() { events.push("read"); return [...cards]; }, async upsertDiscoveries(_id, _query, batch) { events.push("commit"); for (const person of batch.contacts) { expect(person.evidence.some((e) => /Education:|Alumni of/.test(e.quote))).toBe(true); cards.push({ company_id: person.company_domain, company_name: batch.companies[0].name, contact_id: person.linkedin_url, contact_name: person.full_name, title: person.job_title, is_alumni: true, alumni_college_name: college, person_location: "Mumbai", company_location: null, headcount_range: null, work_policy: null, action: { type: "linkedin", url: person.linkedin_url }, contact_provenance: person.evidence }); } } },
      model: { async parseIntent() { return { ...noScoutFilters, use_my_college: true }; }, async invokeTool(_name, args, execute) { return execute(args); },
        async extractAlumniCandidates(_query, sources) { shortlistCalls++; return { candidates: mode === "published profile fields" ? [] : sources.filter((s) => /Education:|Alumni of/.test(s.content)).map((s) => { const i = Number(s.url.match(/lead-(\d+)/)?.[1]); return { full_name: `Person ${i}`, job_title: "Software Engineer", company_name: `Employer ${i}`, linkedin_url: s.url, college_name: college, location: "Mumbai", seniority_level: "ic", evidence: [{ source_url: s.url, quote: s.content }] }; }) }; },
        async extractDiscoveries(_query, sources) { const i = Number(sources[0].url.match(/employer(\d+)/)?.[1]); return { companies: [{ name: `Employer ${i}`, domain: `employer${i}.example`, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [], evidence: [{ source_url: sources[0].url, quote: sources[0].content }] }], contacts: [] }; },
      },
      discovery: { async search(query, options) { searches.push(query); if (query.includes("official website")) return [employer(Number(query.match(/Employer (\d+)/)?.[1]))]; const id = query.match(/site:linkedin.com\/in\/lead-(\d+)/)?.[1]; return id ? [getProfile(Number(id))] : mode === "second page" && options?.page !== 2 ? [] : broad; } },
    });
    const result = await service.run(scoutUserId, "Find alumni from my college working in Mumbai");
    expect(result.cards).toHaveLength(5);
    expect(result.new_match_count).toBe(5);
    expect(new Set(result.cards.map((c) => c.contact_id)).size).toBe(5);
    expect(searches.length).toBeLessThanOrEqual(12);
    expect(events[0]).toBe("read"); expect(events.at(-1)).toBe("read");
    expect(searches.some((q) => q.includes("lead-4"))).toBe(true);
    expect(searches.some((q) => q.includes("lead-5"))).toBe(true);
    if (mode === "published profile fields") expect(shortlistCalls).toBe(0);
  });
  it("returns verified saved records with a partial-result notice if the AI provider cannot finish", async () => {
    const saved = { company_id: "saved", company_name: "Existing", contact_id: "saved-person", contact_name: "Saved Person", is_alumni: true, alumni_college_name: college, person_location: "Mumbai", action: { type: "linkedin", url: "https://www.linkedin.com/in/saved-person" }, contact_provenance: [{ source_url: "https://www.linkedin.com/in/saved-person", quote: "Saved public evidence" }] } as ScoutCard;
    let reads = 0;
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "sfit" }; }, async queryLake() { reads++; return [saved]; }, async upsertDiscoveries() { throw Error("Unverified data must not be written"); } },
      model: { async parseIntent() { return { ...noScoutFilters, use_my_college: true }; }, async invokeTool(_n, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [] }; }, async extractDiscoveries() { throw new ScoutError("SCOUT_MODEL_UNAVAILABLE", "private diagnostic"); } },
      discovery: { async search(q) { return q.includes("official website") ? [employer(1)] : [profile(1)]; } },
    });
    const result = await service.run(scoutUserId, "Find alumni from my college working in Mumbai");
    expect(result.cards).toEqual([saved]); expect(reads).toBe(2);
    expect(result).toMatchObject({ discovery_limited: true, new_match_count: 0 });
    expect(result.discovery_notice).toMatch(/could not finish/);
    expect(result.discovery_notice).not.toContain("private diagnostic");
  });
});
