import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { placementDatabase, placementIds as id } from "./fixtures/placement";
import { createEnrichmentStore } from "../src/lib/enrichment/store";
import { createCompanyEnrichment, legalName } from "../src/lib/enrichment/service";
import { ScoutError } from "../src/lib/agents/scout/errors";
import { scoutBatch, scoutSource } from "./fixtures/scout";
import type { EnrichmentTarget } from "../src/lib/enrichment/store";

describe("enrichment store", () => {
  let fixture: Awaited<ReturnType<typeof placementDatabase>>;
  let store: ReturnType<typeof createEnrichmentStore>;
  beforeAll(async () => { fixture = await placementDatabase(); store = createEnrichmentStore(fixture.db); });
  beforeEach(async () => fixture.reset());
  afterAll(async () => fixture?.pg.close());

  it("puts employers with open jobs first, retries a miss after 7 days and a completed lookup after 30", async () => {
    const ids = async () => (await store.targets(10)).map((row) => row.id);
    expect((await store.targets(10))[0].id).toBe(id.company);
    await store.record(id.company, "no_sources");
    expect(await ids()).not.toContain(id.company);
    await fixture.pg.query("UPDATE app_runtime.company_enrichment SET attempted_at = now() - interval '8 days'");
    expect(await ids()).toContain(id.company);
    await store.record(id.company, "nothing_new");
    await fixture.pg.query("UPDATE app_runtime.company_enrichment SET attempted_at = now() - interval '8 days'");
    expect(await ids()).not.toContain(id.company);
    await fixture.pg.query("UPDATE app_runtime.company_enrichment SET attempted_at = now() - interval '31 days'");
    expect(await ids()).toContain(id.company);
  });

  it("fills only missing facts on the exact record, saves the source, and never steals another company's domain", async () => {
    await fixture.pg.query("UPDATE companies SET domain = NULL, headcount_range = '50-200', hq_location = NULL, work_policy = 'unknown', industry_tags = NULL WHERE id = $1", [id.company]);
    const filled = await store.apply(id.company, { domain: "other-employer.example", headcountRange: "10-20", hqLocation: "Mumbai", workPolicy: "hybrid", addTags: ["Startup"] }, [{ source_url: "https://employer.example/about", quote: "Employer is a startup in Mumbai." }]);
    expect(filled).toEqual(["location", "work_policy", "tag:Startup"]);
    expect((await fixture.pg.query("SELECT domain, headcount_range, hq_location, work_policy, industry_tags FROM companies WHERE id = $1", [id.company])).rows)
      .toEqual([{ domain: null, headcount_range: "50-200", hq_location: "Mumbai", work_policy: "hybrid", industry_tags: ["Startup"] }]);
    expect((await fixture.pg.query("SELECT count(*)::int n FROM app_runtime.scout_evidence WHERE company_id = $1 AND discovered_by_user_id IS NULL", [id.company])).rows).toEqual([{ n: 1 }]);
    expect(await store.apply(id.company, { hqLocation: "Pune" }, [])).toEqual([]);
  });
});

describe("enrichment rules", () => {
  const target = (patch: Partial<EnrichmentTarget> = {}): EnrichmentTarget => ({ id: "26000000-0000-4000-8000-000000000001", name: "Acme 1", domain: "acme1.example", headcountRange: null, hqLocation: null, workPolicy: "unknown", industryTags: [], jobLocation: "Mumbai", ...patch });
  function run(targets: EnrichmentTarget[], options: { sources?: ReturnType<typeof scoutSource>[]; error?: Error; domain?: string } = {}) {
    const applied: unknown[] = [], recorded: unknown[] = [];
    const batch = scoutBatch();
    if (options.domain) batch.companies[0].domain = options.domain;
    const service = createCompanyEnrichment({
      store: { async targets() { return targets; }, async apply(companyId, update) { applied.push({ companyId, update }); return Object.keys(update).filter((key) => key !== "addTags"); }, async record(companyId, outcome, fields) { recorded.push({ companyId, outcome, fields }); } },
      model: { async extractCompanyDetails() { if (options.error) throw options.error; return { companies: batch.companies, contacts: [] }; } },
      discovery: { async search() { return options.sources ?? [scoutSource()]; } },
    });
    return { service, applied, recorded };
  }

  it("saves facts quoted on the company's page", async () => {
    const state = run([target()]);
    const report = await state.service.run();
    expect(state.applied).toEqual([{ companyId: target().id, update: { headcountRange: "10-20", hqLocation: "Mumbai", workPolicy: "hybrid", addTags: ["SaaS"] } }]);
    expect(report).toMatchObject({ attempted: 1, enriched: 1 });
    expect(state.recorded).toEqual([expect.objectContaining({ outcome: "enriched" })]);
  });

  it("rejects a same-name company on a different website", async () => {
    const state = run([target({ domain: "acme-one.example" })]);
    await state.service.run();
    expect(state.applied).toEqual([]);
    expect(state.recorded).toEqual([expect.objectContaining({ outcome: "unconfirmed_identity" })]);
  });

  it("for a company without a known website, needs facts from its own site", async () => {
    const offSite = { ...scoutSource(), url: "https://jobs-aggregator.example/acme-1" };
    const state = run([target({ domain: null })], { sources: [offSite] });
    await state.service.run();
    expect(state.applied).toEqual([]);
    const own = run([target({ domain: null })]);
    await own.service.run();
    expect(own.applied).toEqual([expect.objectContaining({ update: expect.objectContaining({ domain: "acme1.example" }) })]);
  });

  it("without a known website, a longer company name is not the same company, and short names are skipped", async () => {
    const partners = run([target({ domain: null, name: "Acme" })]);
    await partners.service.run();
    expect(partners.applied).toEqual([]);
    expect(partners.recorded).toEqual([expect.objectContaining({ outcome: "unconfirmed_identity" })]);
    const short = run([target({ domain: null, name: "SIA" })]);
    await short.service.run();
    expect(short.recorded).toEqual([expect.objectContaining({ outcome: "unconfirmed_identity" })]);
    expect(legalName("Acme 1 Technologies Pvt. Ltd.")).toBe(legalName("Acme 1 Technologies"));
  });

  it("records pages that never mention the company as no sources", async () => {
    const state = run([target({ name: "Zeta Systems" })]);
    await state.service.run();
    expect(state.recorded).toEqual([expect.objectContaining({ outcome: "no_sources" })]);
  });

  it("stops on a provider outage without marking the company as tried", async () => {
    const state = run([target(), target({ id: "26000000-0000-4000-8000-000000000002" })], { error: new ScoutError("SCOUT_MODEL_UNAVAILABLE", "quota") });
    const report = await state.service.run();
    expect(report).toMatchObject({ attempted: 0, stoppedEarly: true });
    expect(state.recorded).toEqual([]);
  });
});
