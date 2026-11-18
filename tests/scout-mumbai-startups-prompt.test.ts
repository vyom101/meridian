import { describe, expect, it } from "vitest";
import { createCombinedScoutService } from "../src/lib/agents/scout/combined";
import { isCombinedScoutQuery } from "../src/lib/agents/scout/combined-schemas";
import { formatCombinedScoutResult } from "../src/lib/agents/scout/presentation";
import type { ScoutCard, ScoutDiscoveryBatch, ScoutFilters } from "../src/lib/agents/scout/schemas";
import type { JobSearch, PublicJob } from "../src/lib/jobs/types";
import { noScoutFilters, scoutBatch, scoutSource, scoutUserId } from "./fixtures/scout";

// The exact request from the product owner.
const prompt = "Find me all jobs that are at Startups in Mumbai with 10-20 people and allow hybrid work from home. Who do I contact. If you cant find me an email id, please give me linkedin in contacts";
const plan = { job_query: null, company_name: null, startup_only: true, contact_required: true, company_filters: { ...noScoutFilters, company_location: "Mumbai", headcount_range: "10-20", work_policy: "hybrid" }, alumni_filters: null };

// A realistic run: Jooble returns a Mumbai listing from an employer the lake has never seen.
// Scout's general search finds a fully evidenced startup (Acme 1, email published); looking up
// the job's employer finds a recruiter on LinkedIn only, with no published team size.
const kreativ = { url: "https://kreativlabs.example/about", title: "Kreativ Labs", content: "Kreativ Labs at kreativlabs.example is a startup in Mumbai with hybrid work. Neha Rao is Talent Acquisition Lead at Kreativ Labs in Mumbai. Her profile is https://www.linkedin.com/in/neha-rao-kreativ." };
function kreativBatch(): ScoutDiscoveryBatch {
  const evidence = [{ source_url: kreativ.url, quote: kreativ.content }];
  return { companies: [{ name: "Kreativ Labs", domain: "kreativlabs.example", headcount_range: null, hq_location: "Mumbai", work_policy: "hybrid", industry_tags: ["Startup"], evidence }],
    contacts: [{ company_domain: "kreativlabs.example", full_name: "Neha Rao", job_title: "Talent Acquisition Lead", seniority_level: "recruiter", email: null, linkedin_url: "https://www.linkedin.com/in/neha-rao-kreativ", location: "Mumbai", is_alumni: false, alumni_college_name: null, alumni_graduation_year: null, evidence }] } as unknown as ScoutDiscoveryBatch;
}

function run() {
  const searches: string[] = [], jobSearches: JobSearch[] = [];
  const lake: ScoutCard[] = [];
  let jobs: PublicJob[] = [];
  const acme = scoutSource();
  acme.content += " Acme 1 is a Startup.";
  const acmeBatch = scoutBatch() as ScoutDiscoveryBatch;
  acmeBatch.companies[0].industry_tags.push("Startup");
  for (const record of [...acmeBatch.companies, ...acmeBatch.contacts]) record.evidence[0].quote = acme.content;
  const toCards = (batch: ScoutDiscoveryBatch): ScoutCard[] => batch.contacts.map((contact, index) => {
    const company = batch.companies.find((row) => row.domain === contact.company_domain)!;
    const quote = company.evidence[0];
    return { company_id: `22000000-0000-4000-8000-${String(lake.length + index + 1).padStart(12, "0")}`, company_name: company.name, company_domain: company.domain, headcount_range: company.headcount_range, work_policy: company.work_policy, company_location: company.hq_location, industry_tags: company.industry_tags,
      contact_id: `23000000-0000-4000-8000-${String(lake.length + index + 1).padStart(12, "0")}`, contact_name: contact.full_name, title: contact.job_title, seniority_level: contact.seniority_level, person_location: contact.location, is_alumni: contact.is_alumni, alumni_college_name: contact.alumni_college_name,
      action: contact.email ? { type: "email", url: `mailto:${contact.email}` } : { type: "linkedin", url: contact.linkedin_url }, company_provenance: [quote], contact_provenance: [quote] } as ScoutCard;
  });
  const service = createCombinedScoutService({
    store: {
      async readActor(id: string) { return { id, role: "student", collegeName: "Example College" }; },
      async queryLake(filters: ScoutFilters) { return lake.filter((card) => (!filters.company_location || card.company_location === filters.company_location) && (!filters.company_name || card.company_name.toLowerCase().includes(filters.company_name.toLowerCase())) && (!filters.headcount_range || card.headcount_range === filters.headcount_range)); },
      async upsertDiscoveries(_userId: string, _query: string, batch: ScoutDiscoveryBatch) { for (const card of toCards(batch)) if (!lake.some((row) => row.contact_name === card.contact_name)) lake.push(card); },
      async queryJobs() { return structuredClone(jobs); },
    },
    model: { async parseCombinedIntent() { return structuredClone(plan); }, async parseIntent() { throw Error("bound intent is not reparsed"); }, async invokeTool(_name, args, execute) { return execute(args); },
      async extractDiscoveries(_query, sources) { return sources.some((source) => source.url === kreativ.url) ? kreativBatch() : acmeBatch; } },
    discovery: { async search(text) { searches.push(text); return [/Kreativ/.test(text) ? kreativ : acme]; } },
    jobs: { async refresh(_userId, search) { jobSearches.push(search); jobs = [{ id: "24000000-0000-4000-8000-000000000001", companyId: "25000000-0000-4000-8000-000000000001", companyName: "Kreativ Labs", title: "Marketing Intern", description: "Startup internship.", keywords: [], location: "Mumbai, Maharashtra", workPolicy: null, source: "Jooble", sourceUrl: "https://in.jooble.org/desc/1", applyUrl: "https://in.jooble.org/desc/1", lastVerifiedAt: "2026-11-19T00:00:00Z", isOpen: true }]; return { jobs, errors: [], refreshedAt: "2026-11-19T00:00:00Z" }; } },
  });
  return { service, searches, jobSearches, lake };
}

describe("“Find me all jobs at Startups in Mumbai with 10-20 people … who do I contact … LinkedIn if no email”", () => {
  it("is routed to combined job + contact discovery", () => {
    expect(isCombinedScoutQuery(prompt)).toBe(true);
  });

  it("searches startup listings in Mumbai, looks up the job's employer, and gives a contact for it", async () => {
    const state = run();
    const found = await state.service.run(scoutUserId, prompt);
    // A role-less request searches startup listings, not the literal word "jobs".
    expect(state.jobSearches).toEqual([{ query: "startup", location: "Mumbai" }]);
    // The employer of the job found is looked up for size, startup status and contacts.
    expect(state.searches.some((text) => /"Kreativ Labs".*Mumbai.*startup/.test(text))).toBe(true);
    // Both contacts are now in the data lake.
    expect(state.lake.map((card) => card.contact_name).sort()).toEqual(["Neha Rao", "Priya 1"]);

    const shown = formatCombinedScoutResult(found);
    const job = shown.items.find((item) => item.title === "Marketing Intern")!;
    // Team size isn't published, so the job is honestly "needs review", but the contact is given.
    expect(job.matchStatus).toBe("needs_review");
    expect(job.detail).toContain("Contact: Neha Rao (Talent Acquisition Lead) · LinkedIn");
    expect(job.detail).toMatch(/No published headcount proves the requested 10-20 size/);
    const neha = shown.items.find((item) => item.title === "Neha Rao")!;
    expect(neha).toMatchObject({ href: "https://www.linkedin.com/in/neha-rao-kreativ", matchStatus: "needs_review" });
    expect(neha.badge).toBe("LinkedIn contact · company criteria need review");
    // The fully evidenced startup contact has a published email, which comes first.
    const priya = shown.items.find((item) => item.title === "Priya 1")!;
    expect(priya).toMatchObject({ href: "mailto:priya@acme1.example", badge: "Published work email", matchStatus: "exact" });
  });
});
