import { describe, expect, it } from "vitest";
import { matchesCompanyName, matchesLocation } from "../src/lib/agents/scout/filter-matching";
import { alumniSearchQuery, validateAlumniCandidates } from "../src/lib/agents/scout/alumni";
import { scoutFiltersSchema } from "../src/lib/agents/scout/schemas";
import { noScoutFilters } from "./fixtures/scout";
import { createCombinedScoutService } from "../src/lib/agents/scout/combined";
import type { ScoutCard, ScoutFilters } from "../src/lib/agents/scout/schemas";
import { scoutUserId } from "./fixtures/scout";

describe("alumni employer and person location", () => {
  it.each(["Mumbai, Maharashtra, India", "Greater Mumbai Area", "Mumbai Metropolitan Region"])("matches Mumbai inside its published location: %s", (published) => {
    expect(matchesLocation(published, "Mumbai")).toBe(true);
    expect(matchesLocation(published, "Pune")).toBe(false);
  });
  it("retains city boundaries, aliases and literal search characters", () => {
    expect(matchesLocation("Bengaluru, Karnataka, India", "Bangalore")).toBe(true);
    expect(matchesLocation("Navi Mumbai, Maharashtra, India", "Mumbai")).toBe(false);
    expect(matchesLocation("New York, United States", "York")).toBe(false);
    expect(matchesLocation("Mumbai", "%")).toBe(false);
    expect(matchesCompanyName("Acme Corporation", "Acme")).toBe(true);
    expect(matchesCompanyName("Acme Talent Partners", "Acme")).toBe(false);
  });
  it("retains the requested employer in initial and broader retrieval and validates it", () => {
    const filters = scoutFiltersSchema.parse({ ...noScoutFilters, company_name: "Acme", is_alumni: true, college_name: "Example College", person_location: "Mumbai" });
    expect(alumniSearchQuery(filters)).toContain('"Acme"');
    expect(alumniSearchQuery(filters, true)).toContain('"Acme"');
    const source = { url: "https://www.linkedin.com/in/asha-rao", title: "Asha Rao - Software Engineer at Acme", content: "Asha Rao - Software Engineer at Acme\nEducation: Example College\nLocation: Mumbai, Maharashtra, India" };
    const person = { full_name: "Asha Rao", job_title: "Software Engineer", company_name: "Acme", linkedin_url: source.url, college_name: "Example College", location: "Mumbai, Maharashtra, India", seniority_level: "ic", evidence: [{ source_url: source.url, quote: source.content }] };
    expect(validateAlumniCandidates({ candidates: [person] }, [source], filters)).toHaveLength(1);
    expect(validateAlumniCandidates({ candidates: [person] }, [source], { ...filters, company_name: "Other Employer" })).toEqual([]);
    expect(validateAlumniCandidates({ candidates: [person] }, [source], { ...filters, person_location: "Pune" })).toEqual([]);
  });
  it("keeps an alumni city separate from employer headquarters in the combined workflow", async () => {
    const filters = { ...noScoutFilters, company_name: "Microsoft", person_location: "Bengaluru", is_alumni: true, college_name: "Example College", use_my_college: true };
    const reads: ScoutFilters[] = [];
    const card: ScoutCard = { company_id: "microsoft", company_name: "Microsoft", company_location: "Redmond", headcount_range: null, work_policy: null, contact_id: "asha", contact_name: "Asha Rao", title: "Software Engineer", is_alumni: true, alumni_college_name: "Example College", person_location: "Bengaluru, Karnataka, India", action: { type: "linkedin", url: "https://www.linkedin.com/in/asha-rao" }, company_provenance: [{ source_url: "https://microsoft.com/about", quote: "Microsoft official website microsoft.com, headquartered in Redmond." }], contact_provenance: [{ source_url: "https://www.linkedin.com/in/asha-rao", quote: "Asha Rao Software Engineer at Microsoft. Example College alumnus. Bengaluru, Karnataka, India." }] };
    const service = createCombinedScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; }, async queryLake(value) { reads.push(value); return [card]; }, async queryJobs() { return []; }, async upsertDiscoveries() { throw Error("No new sources"); } },
      model: { async parseCombinedIntent() { return { job_query: null, company_name: "Microsoft", startup_only: false, contact_required: true, company_filters: filters, alumni_filters: null }; }, async parseIntent() { throw Error("Bound intent"); }, async invokeTool(_name, args, execute) { return execute(args); }, async extractDiscoveries() { throw Error("No sources"); } },
      discovery: { async search() { return []; } }, jobs: { async refresh() { return { jobs: [], errors: [], refreshedAt: new Date().toISOString() }; } },
    });
    const result = await service.run(scoutUserId, "Find jobs at Microsoft with alumni working in Bengaluru");
    expect(reads[0]).toMatchObject({ company_name: "Microsoft", company_location: null, person_location: "Bengaluru" });
    expect(result.contacts.map((contact) => contact.contact_name)).toEqual(["Asha Rao"]);
  });
});
