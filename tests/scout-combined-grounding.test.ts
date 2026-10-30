import { describe, expect, it } from "vitest";
import { createCombinedScoutService } from "../src/lib/agents/scout/combined";
import { validateDiscoveryBatch } from "../src/lib/agents/scout/evidence";
import { noScoutFilters, scoutBatch, scoutSource, scoutUserId } from "./fixtures/scout";
import type { ScoutCard, ScoutDiscoveryBatch } from "../src/lib/agents/scout/schemas";

const query = "Find me all jobs that are at Startups in Mumbai with 10-20 people and allow hybrid work from home. Who do I contact. If you cant find me an email id, please give me linkedin in contacts";
function fixture({ badContact = false, writeFails = false, mixed = false } = {}) {
  const source = scoutSource(); source.content += " Acme 1 is a startup working with financial institutions.";
  const raw = scoutBatch() as ScoutDiscoveryBatch;
  raw.companies[0].industry_tags.push("startup", "financial technology");
  raw.companies[0].evidence[0].quote = source.content;
  raw.contacts[0].email = badContact ? "guessed@acme1.example" : null;
  const sources = [source];
  if (mixed) {
    const second = scoutSource(2); sources.push(second);
    const company = (scoutBatch(2) as ScoutDiscoveryBatch).companies[0];
    company.industry_tags.push("health & wellness");
    company.evidence.push({ source_url: second.url, quote: "An altered quotation that does not exist on the page." });
    raw.companies.push(company);
  }
  const saved: ScoutDiscoveryBatch[] = [], events: string[] = [];
  let card: ScoutCard | undefined, modelCalls = 0;
  const plan = { job_query: null, company_name: null, startup_only: true, contact_required: true, alumni_filters: null,
    company_filters: { ...noScoutFilters, company_location: "Mumbai", headcount_range: "10-20", work_policy: "hybrid" } };
  const service = createCombinedScoutService({
    store: {
      async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; },
      async queryJobs() { events.push("read_jobs"); return []; },
      async queryLake() { events.push("read_lake"); return card ? [card] : []; },
      async upsertDiscoveries(id, _query, batch) {
        expect(id).toBe(scoutUserId); validateDiscoveryBatch(batch, sources);
        if (writeFails) throw Error("write failed");
        events.push("write"); saved.push(batch);
        const company = batch.companies[0], contact = batch.contacts[0];
        card = { company_id: "company", company_name: company.name, company_domain: company.domain, company_location: company.hq_location,
          headcount_range: company.headcount_range, work_policy: company.work_policy, industry_tags: company.industry_tags,
          contact_id: contact ? "contact" : null, contact_name: contact?.full_name ?? null, title: contact?.job_title ?? null, seniority_level: contact?.seniority_level,
          is_alumni: contact?.is_alumni ?? null, alumni_college_name: contact?.alumni_college_name ?? null, company_provenance: company.evidence, contact_provenance: contact?.evidence,
          action: contact ? { type: "linkedin", url: contact.linkedin_url } : null };
      },
    },
    model: {
      async parseCombinedIntent() { return plan; }, async parseIntent() { throw Error("bound intent"); },
      async invokeTool(_name, args, execute) { return execute(args); },
      async extractDiscoveries() { modelCalls++; return structuredClone(raw); },
    },
    discovery: { async search() { events.push("search"); return sources; } },
    jobs: { async refresh() { return { jobs: [], errors: [], refreshedAt: new Date().toISOString() }; } },
  });
  return { service, saved, events, calls: () => modelCalls };
}
describe("combined Scout company grounding and contact channels", () => {
  it("drops unsupported company labels while saving a verified LinkedIn contact before final reads", async () => {
    const state = fixture();
    const result = await state.service.run(scoutUserId, query);
    expect(state.saved.length).toBeGreaterThan(0);
    expect(state.saved.every((batch) => !batch.companies[0].industry_tags.includes("financial technology"))).toBe(true);
    expect(state.saved[0].companies[0].industry_tags).toEqual(["SaaS", "startup"]);
    expect(result.contacts[0].action).toEqual({ type: "linkedin", url: "https://www.linkedin.com/in/priya-1" });
    expect(result.contacts[0].headcount_range).toBe("10-20");
    expect(state.events.indexOf("write")).toBeLessThan(state.events.lastIndexOf("read_lake"));
    expect(state.calls()).toBeLessThanOrEqual(4);
  });
  it("returns unverified source leads instead of aborting on a guessed contact email", async () => {
    const state = fixture({ badContact: true });
    const result = await state.service.run(scoutUserId, query);
    expect(result.unverified_leads).toMatchObject([{ source_url: "https://acme1.example/team" }]);
    expect(result.contacts).toHaveLength(0);
    expect(state.saved.length).toBeGreaterThan(0);
    expect(state.saved.every((batch) => batch.contacts.length === 0)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("guessed@acme1.example");
  });
  it("preserves verified companies in a mixed batch while dropping unsupported tags and nonverbatim quotes", async () => {
    const state = fixture({ mixed: true });
    const result = await state.service.run(scoutUserId, query);
    expect(state.saved[0].companies).toHaveLength(2);
    expect(state.saved[0].companies[1]).toMatchObject({ name: "Acme 2", domain: "acme2.example", industry_tags: ["SaaS"] });
    expect(state.saved[0].companies[1].evidence.every((proof) => !proof.quote.includes("altered quotation"))).toBe(true);
    expect(result.contacts[0].action?.type).toBe("linkedin");
  });
  it("never returns contacts when mandatory persistence fails", async () => {
    const state = fixture({ writeFails: true });
    await expect(state.service.run(scoutUserId, query)).rejects.toMatchObject({ code: "SCOUT_WRITE_FAILED" });
    expect(state.saved).toHaveLength(0);
  });
});
