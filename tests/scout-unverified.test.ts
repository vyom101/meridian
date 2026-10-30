import { describe, expect, it } from "vitest";
import { reviewDiscovery, unverifiedSourceLeads } from "../src/lib/agents/scout/unverified";
import { formatCombinedScoutResult } from "../src/lib/agents/scout/presentation";
import { scoutBatch, scoutSource } from "./fixtures/scout";
import { createScoutService } from "../src/lib/agents/scout/service";
import { scoutUserId } from "./fixtures/scout";
import { createDashboardCommandService } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { discoverAlumni } from "../src/lib/agents/scout/alumni-funnel";
import { noScoutFilters } from "./fixtures/scout";
import { ScoutError } from "../src/lib/agents/scout/errors";
import type { ScoutDiscoveryBatch } from "../src/lib/agents/scout/schemas";

describe("unverified public Scout leads", () => {
  it("saves independently valid contacts and keeps an unsupported person out of confirmed records", () => {
    const raw = scoutBatch();
    raw.contacts.push({ ...raw.contacts[0], full_name: "Unsupported Person", email: "guessed@acme1.example", linkedin_url: "https://www.linkedin.com/in/guessed-person" });
    const outcome = reviewDiscovery(raw, [scoutSource()]);
    expect(outcome.batch.companies).toHaveLength(1);
    expect(outcome.batch.contacts.map((person) => person.full_name)).toEqual(["Priya 1"]);
    expect(outcome.unverifiedLeads).toHaveLength(1);
    expect(JSON.stringify(outcome)).not.toMatch(/guessed@|guessed-person/);
  });
  it("deduplicates and bounds actual public source links, excluding unsafe targets", () => {
    const page = scoutSource();
    const leads = unverifiedSourceLeads([page, page, { ...page, url: "javascript:alert(1)" }, { ...page, url: "https://127.0.0.1/" }, { ...page, url: "https://user:pass@acme1.example" }, ...Array.from({ length: 30 }, (_, index) => scoutSource(index + 2))]);
    expect(leads).toHaveLength(20);
    expect(leads[0].source_url).toBe(page.url);
    expect(new Set(leads.map((lead) => lead.source_url)).size).toBe(20);
  });
  it("labels source-only results without claiming a verified contact or match", () => {
    const result = formatCombinedScoutResult({ jobs: [], contacts: [], alumni: [], uncertain: [], reasons: [], unverified_leads: unverifiedSourceLeads([scoutSource()]), status: "partial", used_external_search: true, discovery_limited: true });
    expect(result.items).toMatchObject([{ badge: "Unverified web lead", matchStatus: "needs_review", href: "https://acme1.example/team" }]);
    expect(result.message).toMatch(/1 unverified web leads/);
    expect(result.message).toMatch(/0 exact job matches/);
  });
  it("returns a city alumni directory as unverified when no person can be confirmed", async () => {
    let writes = 0;
    const page = { url: "https://college.example/alumni", title: "Example College alumni in Hyderabad", content: "Example College alumni directory. Hyderabad. View the directory for current profiles." };
    const service = createScoutService({ store: {
      async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; },
      async queryLake() { return []; }, async upsertDiscoveries() { writes++; },
    }, model: {
      async parseIntent() { throw Error("simple alumni query needs no inference"); },
      async invokeTool(_name, args, execute) { return execute(args); },
      async extractAlumniCandidates() { return { candidates: [] }; }, async extractDiscoveries() { return { companies: [], contacts: [] }; },
    }, discovery: { supportsPagination: false, async search(query) { return query.startsWith("site:") ? [] : [page]; } } });
    const result = await service.run(scoutUserId, "Find alumni from my college in Hyderabad");
    expect(result.cards).toEqual([]);
    expect(result.unverified_leads).toMatchObject([{ source_url: page.url }]);
    expect(writes).toBe(0);
  });
  it("keeps a sourced alumni profile visible when its employer lookup returns no pages", async () => {
    const page = scoutSource(), contact = scoutBatch().contacts[0];
    const service = createScoutService({ store: {
      async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; },
      async queryLake() { return []; }, async upsertDiscoveries() { throw Error("No employer was resolved"); },
    }, model: {
      async parseIntent() { throw Error("simple alumni query needs no inference"); }, async invokeTool(_name, args, execute) { return execute(args); },
      async extractAlumniCandidates() { return { candidates: [{ full_name: contact.full_name, job_title: contact.job_title, company_name: "Acme 1", linkedin_url: contact.linkedin_url, college_name: "Example College", location: "Mumbai", seniority_level: "vp", evidence: contact.evidence }] }; },
      async extractDiscoveries() { throw Error("No employer sources to analyze"); },
    }, discovery: { supportsPagination: false, async search(query) { return query.includes("official website") ? [] : [page]; } } });
    const result = await service.run(scoutUserId, "Find alumni from my college in Mumbai");
    expect(result.cards).toEqual([]);
    expect(result.unverified_leads).toMatchObject([{ source_url: page.url }]);
    expect(result.discovery_limited).toBe(true);
  });
  it("keeps an unverified directory alongside a separately verified alumni contact", async () => {
    const page = scoutSource(), contact = scoutBatch().contacts[0];
    const directory = { url: "https://college.example/directory", title: "Example College alumni directory", content: "Example College alumni directory for Mumbai. Open to review current details." };
    let savedContacts = 0;
    const result = await discoverAlumni({ query: "Find alumni from my college in Mumbai", filters: { ...noScoutFilters, is_alumni: true, college_name: "Example College", person_location: "Mumbai", use_my_college: true }, internal: [], canPaginate: false,
      model: {
        async parseIntent() { return noScoutFilters; }, async invokeTool(_name, args, execute) { return execute(args); },
        async extractAlumniCandidates() { return { candidates: [{ full_name: contact.full_name, job_title: contact.job_title, company_name: "Acme 1", linkedin_url: contact.linkedin_url, college_name: "Example College", location: "Mumbai", seniority_level: "vp", evidence: contact.evidence }] }; },
        async extractDiscoveries() { return { companies: scoutBatch().companies, contacts: [] }; },
      }, async search(query) { return query.includes("official website") ? [page] : [page, directory]; }, async save(batch) { savedContacts += batch.contacts.length; },
    });
    expect(savedContacts).toBe(1);
    expect(result.unverified_leads).toMatchObject([{ source_url: directory.url }]);
  });
  it("returns retrieved pages after an incomplete model response without another inference", async () => {
    let calls = 0, searches = 0, writes = 0;
    const service = createScoutService({ store: {
      async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; },
      async queryLake() { return [{ company_id: "saved", company_name: "Saved Company", company_domain: "saved.example", headcount_range: null, work_policy: null, company_location: null, contact_id: null, contact_name: null, title: null, is_alumni: null, alumni_college_name: null, action: null }]; },
      async upsertDiscoveries() { writes++; },
    }, model: { async parseIntent() { return noScoutFilters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractDiscoveries() { calls++; throw new ScoutError("SCOUT_MODEL_INCOMPLETE", "incomplete"); } },
    discovery: { async search() { searches++; return [scoutSource()]; } } });
    const result = await service.run(scoutUserId, "Find published company contacts in Mumbai");
    expect(result.unverified_leads).toHaveLength(1);
    expect(result.review_incomplete).toBe(true);
    expect({ calls, searches, writes }).toEqual({ calls: 1, searches: 1, writes: 0 });
  });
  it("retains every enrichment page when the model abstains from extracting contacts", async () => {
    let calls = 0;
    const saved: ScoutDiscoveryBatch["companies"] = [];
    const contactPages = [1, 2].map((index) => ({ url: `https://acme${index}.example/contact`, title: `Acme ${index} contacts`, content: `Acme ${index} public contact page. Check current recruitment information here.` }));
    const service = createScoutService({ store: {
      async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; },
      async queryLake() { return saved.map((company, index) => ({ company_id: `saved-${index}`, company_name: company.name, company_domain: company.domain, headcount_range: company.headcount_range, company_location: company.hq_location, work_policy: company.work_policy, contact_id: null, contact_name: null, title: null, is_alumni: null, alumni_college_name: null, action: null, company_provenance: company.evidence })); },
      async upsertDiscoveries(_id, _query, batch) { saved.push(...batch.companies); },
    }, model: { async parseIntent() { return noScoutFilters; }, async invokeTool(_name, args, execute) { return execute(args); },
      async extractDiscoveries() { return ++calls === 1 ? { companies: [scoutBatch(1).companies[0], scoutBatch(2).companies[0]], contacts: [] } : { companies: [], contacts: [] }; },
    }, discovery: { async search(query) { return query.includes("published work email") ? [contactPages[query.includes("acme1.example") ? 0 : 1]] : [scoutSource(1), scoutSource(2)]; } } });
    const result = await service.run(scoutUserId, "Find public company contacts");
    expect(calls).toBe(3);
    expect(result.unverified_leads?.map((lead) => lead.source_url)).toEqual(expect.arrayContaining(contactPages.map((page) => page.url)));
  });
  it.each(["Find alumni from my college in Delhi", "Find hybrid startups in Mumbai"])("shows unverified cards through the actual dashboard handler: %s", async (text) => {
    const service = createDashboardCommandService({ load: async () => ({ ...demoSnapshot("student"), mode: "live" }),
      scout: async () => ({ cards: [], ...(text.includes("startups") ? { related_companies: [] } : {}), used_external_search: true, unverified_leads: unverifiedSourceLeads([scoutSource()]) }),
    });
    const result = await service.run({ role: "student", text });
    expect(result.items).toMatchObject([{ badge: "Unverified web lead", matchStatus: "needs_review" }]);
    expect(result.message).toMatch(/unverified web leads/i);
    expect(result.message).not.toMatch(/unverified profiles were excluded/i);
  });
});
