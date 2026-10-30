import { describe, expect, it } from "vitest";
import { createScoutService } from "../src/lib/agents/scout/service";
import type { ScoutCard, ScoutFilters } from "../src/lib/agents/scout/schemas";
import { noScoutFilters, scoutUserId } from "./fixtures/scout";

const sfit = "St. Francis Institute of Technology";
const card = (college: string, id: string): ScoutCard => ({
  company_id: "company", company_name: "Acme", company_domain: "acme.example", company_location: "Mumbai",
  headcount_range: null, work_policy: "hybrid", contact_id: id, contact_name: id, title: "Engineer",
  person_location: "Mumbai", is_alumni: true, alumni_college_name: college,
  action: { type: "linkedin", url: `https://www.linkedin.com/in/${id}` },
  contact_provenance: [{ source_url: `https://www.linkedin.com/in/${id}`, quote: `${id} Engineer at Acme. Education: ${college}. Mumbai.` }],
});
function setup(collegeName: string, intent: ScoutFilters) {
  const filters: ScoutFilters[] = [], searches: string[] = [];
  let shortlistCalls = 0;
  const service = createScoutService({
    store: {
      async readActor() { return { id: scoutUserId, role: "student", collegeName }; },
      async queryLake(value) { filters.push(structuredClone(value)); return [card(sfit, "sfit-person"), card(collegeName, "own-person")]; },
      async upsertDiscoveries() { throw Error("No sources should be written"); },
    },
    model: {
      async parseIntent() { return intent; }, async invokeTool(_name, args, execute) { return execute(args); },
      async extractAlumniCandidates() { shortlistCalls++; return { candidates: [] }; },
      async extractDiscoveries() { throw Error("No sources should be extracted"); },
    },
    discovery: { async search(query) { searches.push(query); return []; } },
  });
  return { service, filters, searches, shortlistCalls: () => shortlistCalls };
}

describe("Scout request-bound alumni intent", () => {
  it.each([null, true])("does not turn a company search into alumni discovery when the model copies the actor college (is_alumni=%s)", async (is_alumni) => {
    const state = setup(sfit, { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid", industry: "startup", college_name: sfit, is_alumni, use_my_college: true });
    const result = await state.service.run(scoutUserId, "Find hybrid startups in Mumbai");
    expect(result.filters).toMatchObject({ company_location: "Mumbai", work_policy: "hybrid", industry: "startup", college_name: null, is_alumni: null, use_my_college: false });
    expect(state.shortlistCalls()).toBe(0);
    expect(state.searches[0]).toBe("Find hybrid startups in Mumbai");
    expect(state.searches.some((text) => text.includes(sfit))).toBe(false);
  });
  it.each(["Indian Institute of Technology Bombay", "National Institute of Technology Calicut"])("uses the saved %s college for an unqualified alumni request despite model context leakage", async (college) => {
    const state = setup(college, { ...noScoutFilters, college_name: sfit, person_location: "Mumbai" });
    const result = await state.service.run(scoutUserId, "Find alumni working in Mumbai");
    expect(result.filters).toMatchObject({ college_name: college, is_alumni: true, use_my_college: true });
    expect(result.cards.map((row) => row.contact_name)).toEqual(["own-person"]);
    expect(state.searches[0]).toContain(college);
    expect(state.searches.some((text) => text.includes(sfit))).toBe(false);
  });
  it("keeps a deliberately named public college searchable", async () => {
    const state = setup("Indian Institute of Technology Bombay", { ...noScoutFilters, is_alumni: true, college_name: "SFIT", use_my_college: true });
    const result = await state.service.run(scoutUserId, "Find SFIT alumni in Mumbai");
    expect(result.filters).toMatchObject({ college_name: sfit, is_alumni: true, use_my_college: false });
    expect(result.cards.map((row) => row.contact_name)).toEqual(["sfit-person"]);
  });
});
