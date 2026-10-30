import { describe, expect, it } from "vitest";
import { createScoutService } from "../src/lib/agents/scout/service";
import { assessCompany } from "../src/lib/agents/scout/companies";
import { ScoutError } from "../src/lib/agents/scout/errors";
import type { ScoutCard, ScoutDiscoveryBatch, ScoutFilters, ScoutSource } from "../src/lib/agents/scout/schemas";
import { noScoutFilters, scoutUserId } from "./fixtures/scout";

const lead: ScoutSource = { url: "https://wellfound.com/company/example-startup/jobs", title: "Jobs at Example Labs", content: "Example Labs is a startup. Mumbai. Work Mode: Hybrid." };
const official: ScoutSource = { url: "https://examplelabs.example/careers", title: "Example Labs careers", content: "Example Labs official website examplelabs.example. We are a startup headquartered in Mumbai and offer hybrid work." };
const batch: ScoutDiscoveryBatch = { companies: [{ name: "Example Labs", domain: "examplelabs.example", hq_location: "Mumbai", headcount_range: null, work_policy: "hybrid", industry_tags: ["startup"], evidence: [{ source_url: official.url, quote: official.content }] }], contacts: [] };
const card: ScoutCard = { company_id: "company", company_name: "Example Labs", company_domain: "examplelabs.example", company_location: "Mumbai", work_policy: "hybrid", headcount_range: null, industry_tags: ["startup"], contact_id: null, contact_name: null, title: null, is_alumni: null, alumni_college_name: null, action: null, company_provenance: batch.companies[0].evidence };
function fixture({ writeFails = false, unknownPolicy = false, invalidLead = false, partialQuote = false, reorderedQuote = false, failAfterSave = false, detailsIncomplete = false } = {}) {
  const events: string[] = [], searches: string[] = [];
  let saved = false;
  const model = {
    async parseIntent() { return { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid" }; },
    async invokeTool<T>(_name: string, args: unknown, execute: (args: unknown) => Promise<T>) { return execute(args); },
    async extractDiscoveries() { return { companies: [], contacts: [] }; },
    async extractCompanyCandidates() { return { candidates: [{ name: invalidLead ? "Invented Employer" : "Example Labs", evidence: [{ source_url: lead.url, quote: partialQuote ? "Mumbai. Work Mode: Hybrid." : lead.content }] }] }; },
    async extractCompanyDetails() { if (detailsIncomplete) throw new ScoutError("SCOUT_MODEL_INCOMPLETE", "incomplete"); return reorderedQuote ? { companies: [{ ...batch.companies[0], evidence: [{ source_url: official.url, quote: "Mumbai Example Labs hybrid work official website" }] }], contacts: [] } : unknownPolicy ? { companies: [{ ...batch.companies[0], work_policy: null }], contacts: [] } : batch; },
  };
  const store = {
    async readActor() { return { id: scoutUserId, role: "student", collegeName: "Any College" }; },
    async queryLake(filters: ScoutFilters) { events.push("read"); return saved && (!filters.work_policy || !unknownPolicy) ? [{ ...card, work_policy: unknownPolicy ? null : card.work_policy }] : []; },
    async upsertDiscoveries(_user: string, _query: string, value: ScoutDiscoveryBatch) { events.push("write"); if (writeFails) throw Error("Write failed"); expect(value.companies[0].domain).toBe("examplelabs.example"); saved = true; },
  };
  const service = createScoutService({ store, model, discovery: { async search(query) { events.push("search"); if (saved && failAfterSave) throw new ScoutError("SCOUT_DISCOVERY_FAILED", "Provider unavailable"); searches.push(query); return query.includes('"Example Labs"') ? [official] : [{ ...lead, ...(invalidLead ? { title: "Startup directory", url: "https://wellfound.com/search", content: lead.content } : {}) }]; } } });
  return { service, events, searches };
}
describe("company-first Scout discovery", () => {
  it("keeps official detail pages when structured company checks cannot finish", async () => {
    const result = await fixture({ detailsIncomplete: true }).service.run(scoutUserId, "Find hybrid startups in Mumbai");
    expect(result.unverified_leads?.some((lead) => lead.source_url === official.url)).toBe(true);
  });
  it("accepts a literal 20-person company without accepting a broader range or unsupported figure", () => {
    const sized = { ...card, headcount_range: "20", company_provenance: [{ source_url: official.url, quote: `${official.content} Team Size:20.` }] };
    const filters = { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid" as const, headcount_range: "10-20" };
    expect(assessCompany(sized, filters, "Find hybrid startups in Mumbai with 10-20 people")).toMatchObject({ excluded: false, reasons: [] });
    expect(assessCompany({ ...sized, headcount_range: "11-50" }, filters, "Find hybrid startups in Mumbai with 10-20 people").reasons.join(" ")).toMatch(/headcount/);
    expect(assessCompany({ ...sized, company_provenance: [{ source_url: official.url, quote: `${official.content} 20 customers.` }] }, filters, "Find hybrid startups in Mumbai with 10-20 people").reasons.join(" ")).toMatch(/headcount/);
  });
  it("keeps saved related companies available when the next public search is unavailable", async () => {
    const state = fixture({ unknownPolicy: true, failAfterSave: true });
    await state.service.run(scoutUserId, "Find hybrid startups in Mumbai");
    const again = await state.service.run(scoutUserId, "Find hybrid startups in Mumbai");
    expect(again).toMatchObject({ related_companies: [{ card: { company_name: "Example Labs" } }], discovery_limited: true });
  });
  it("uses actual company-page excerpts rather than a model's reordered quotation", async () => {
    const state = fixture({ reorderedQuote: true });
    expect((await state.service.run(scoutUserId, "Find hybrid startups in Mumbai")).cards.map((row) => row.company_name)).toEqual(["Example Labs"]);
  });
  it("recognizes a published Mumbai hybrid opportunity without moving a Bengaluru headquarters", () => {
    const local = { ...card, company_location: "Bengaluru", work_policy: null, company_provenance: [{ source_url: lead.url, quote: "Jobs at Example Labs: Explore current Opportunities\nFounder's Office | Fintech Startup | Mumbai (Hybrid)." }] };
    expect(assessCompany(local, { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid" }, "Find hybrid startups in Mumbai")).toMatchObject({ excluded: false, reasons: [], context: expect.stringMatching(/hybrid opportunity in Mumbai/i) });
    expect(assessCompany(local, { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid" }, "Find hybrid startups headquartered in Mumbai").excluded).toBe(true);
    const mixed = { ...local, company_provenance: [{ source_url: lead.url, quote: "Jobs at Example Labs. Mumbai (On-site). London (Hybrid)." }] };
    expect(assessCompany(mixed, { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid" }, "Find hybrid startups in Mumbai").excluded).toBe(true);
    const recommendation = { ...local, company_provenance: [{ source_url: lead.url, quote: "Jobs at Example Labs. Headquarters Bengaluru. Recommended employers: Other Labs is a fintech startup. Other Labs Engineer Mumbai (Hybrid)." }] };
    expect(assessCompany(recommendation, { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid" }, "Find hybrid startups in Mumbai").excluded).toBe(true);
  });
  it("retains the published company heading when a shortlist quote only contains the matching facts", async () => {
    expect((await fixture({ partialQuote: true }).service.run(scoutUserId, "Find hybrid startups in Mumbai")).cards.map((row) => row.company_name)).toEqual(["Example Labs"]);
  });
  it("follows a named company lead to its official domain, saves it, and returns the final lake read", async () => {
    const state = fixture();
    const found = await state.service.run(scoutUserId, "Find hybrid startups in Mumbai");
    expect(found.cards.map((row) => row.company_name)).toEqual(["Example Labs"]);
    expect(state.searches.some((query) => query.includes('"Example Labs"'))).toBe(true);
    expect(state.events.indexOf("read")).toBeLessThan(state.events.indexOf("search"));
    expect(state.events.indexOf("write")).toBeLessThan(state.events.lastIndexOf("read"));
  });
  it("returns only persisted related leads with unknown policy clearly separated from verified matches", async () => {
    const found = await fixture({ unknownPolicy: true }).service.run(scoutUserId, "Find hybrid startups in Mumbai");
    expect(found.cards).toEqual([]);
    expect(found).toMatchObject({ related_companies: [{ card: { company_name: "Example Labs", work_policy: null }, reasons: [expect.stringMatching(/hybrid|policy/i)] }] });
  });
  it("never presents an unsaved company if the write fails", async () => {
    await expect(fixture({ writeFails: true }).service.run(scoutUserId, "Find hybrid startups in Mumbai")).rejects.toMatchObject({ code: "SCOUT_WRITE_FAILED" });
  });
  it("does not follow up a company name absent from its source evidence", async () => {
    const state = fixture({ invalidLead: true });
    expect((await state.service.run(scoutUserId, "Find hybrid startups in Mumbai")).cards).toEqual([]);
    expect(state.searches.some((query) => query.includes("Invented Employer"))).toBe(false);
  });
});
