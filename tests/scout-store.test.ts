import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createScoutStore } from "../src/lib/agents/scout/store";
import { createScoutService, type ScoutModel } from "../src/lib/agents/scout/service";
import { validateDiscoveryBatch } from "../src/lib/agents/scout/evidence";
import { discoveryBatchSchema } from "../src/lib/agents/scout/schemas";
import { noScoutFilters, otherScoutUserId, scoutBatch, scoutFilters, scoutSource, scoutUserId } from "./fixtures/scout";

describe("Scout PostgreSQL data lake", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createScoutStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createScoutStore(db);
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, contacts_and_alumni, jobs, applications, "college_company_Outreach" CASCADE');
    await pg.query("INSERT INTO users (id, role, full_name, email, college_name, gmail_oauth_refresh_token) VALUES ($1, 'student', 'Example', 'scout@example.com', 'Example College', 'private-token'), ($2, 'tpo', 'TPO', 'tpo@example.com', 'Other College', 'private-token')", [scoutUserId, otherScoutUserId]);
  });
  afterAll(async () => { await pg?.close(); });

  it("reads only trusted identity, role and college", async () => {
    expect(await store.readActor(scoutUserId)).toEqual({ id: scoutUserId, role: "student", collegeName: "Example College" });
    expect(await store.readActor(randomUUID())).toBeNull();
  });
  it("matches a named employer and qualified person city while keeping the saved college boundary", async () => {
    for (const n of [1, 2]) await store.upsertDiscoveries(scoutUserId, "seed", validateDiscoveryBatch(scoutBatch(n), [scoutSource(n)]));
    await pg.query("UPDATE companies SET name = 'Acme Corporation', hq_location = 'London' WHERE name = 'Acme 1'");
    await pg.query("UPDATE contacts_and_alumni SET location = 'Mumbai, Maharashtra, India' WHERE full_name = 'Priya 1'");
    const filters = { ...noScoutFilters, company_name: "Acme", is_alumni: true, college_name: "Example College", person_location: "Mumbai" };
    expect((await store.queryLake(filters)).map((row) => row.contact_name)).toEqual(["Priya 1"]);
    expect(await store.queryLake({ ...filters, company_name: "Acme' OR TRUE --" })).toEqual([]);
    expect(await store.queryLake({ ...filters, college_name: "Other College" })).toEqual([]);
    expect(await store.queryLake({ ...filters, person_location: "Pune" })).toEqual([]);
  });
  it("filters contained published headcounts before limiting saved results", async () => {
    for (let index = 1; index <= 23; index++) {
      const batch = scoutBatch(index);
      batch.companies[0].headcount_range = index <= 20 ? "11-50" : index === 21 ? "20" : index === 22 ? "12-18" : "20+";
      await store.upsertDiscoveries(scoutUserId, "Published headcounts", discoveryBatchSchema.parse(batch));
    }
    expect((await store.queryLake(scoutFilters)).map((card) => card.company_name)).toEqual(["Acme 21", "Acme 22"]);
    expect(await store.queryLake({ ...scoutFilters, company_location: "Delhi" })).toEqual([]);
    await pg.query("UPDATE companies SET headcount_range = '10 OR 1=1' WHERE name = 'Acme 1'");
    expect((await store.queryLake(scoutFilters)).map((card) => card.company_name)).toEqual(["Acme 21", "Acme 22"]);
  });
  it("reads saved company evidence by bound terms or domains without broadening other filters", async () => {
    await store.upsertDiscoveries(scoutUserId, "First company", validateDiscoveryBatch(scoutBatch(), [scoutSource()]));
    const secondSource = scoutSource(2), secondBatch = scoutBatch(2);
    secondSource.content = secondSource.content.replaceAll("Mumbai", "Pune");
    secondBatch.companies[0].hq_location = "Pune"; secondBatch.contacts[0].location = "Pune";
    for (const record of [...secondBatch.companies, ...secondBatch.contacts]) record.evidence[0].quote = secondSource.content;
    await store.upsertDiscoveries(scoutUserId, "Second company", validateDiscoveryBatch(secondBatch, [secondSource]));
    expect((await store.queryLake(noScoutFilters, { companyEvidenceTerms: ["Mumbai", "hybrid"] })).map((row) => row.company_name)).toEqual(["Acme 1"]);
    expect((await store.queryLake(noScoutFilters, { companyDomains: ["acme2.example"] })).map((row) => row.company_name)).toEqual(["Acme 2"]);
    expect(await store.queryLake({ ...noScoutFilters, company_location: "Mumbai" }, { companyDomains: ["acme2.example"] })).toEqual([]);
    expect(await store.queryLake(noScoutFilters, { companyEvidenceTerms: ["Mumbai' OR TRUE --"] })).toEqual([]);
  });
  it("canonicalizes domains and LinkedIn URLs and preserves known fields on sparse refresh", async () => {
    const first = validateDiscoveryBatch(scoutBatch(), [scoutSource()]);
    await store.upsertDiscoveries(scoutUserId, "first", first);
    const refreshed = structuredClone(first);
    refreshed.companies[0].domain = "https://WWW.ACME1.EXAMPLE/about";
    refreshed.companies[0].headcount_range = null;
    refreshed.companies[0].hq_location = null;
    refreshed.companies[0].work_policy = "unknown";
    refreshed.companies[0].industry_tags = [];
    refreshed.contacts[0].linkedin_url = "https://in.linkedin.com/in/PRIYA-1/?trk=search";
    refreshed.contacts[0].email = null;
    refreshed.contacts[0].location = null;
    refreshed.contacts[0].is_alumni = null;
    refreshed.contacts[0].alumni_college_name = null;
    refreshed.contacts[0].alumni_graduation_year = null;
    await store.upsertDiscoveries(otherScoutUserId, "refresh", refreshed);
    const companies = await pg.query("SELECT domain, headcount_range, hq_location, work_policy, industry_tags, discovered_by_user_id FROM companies");
    expect(companies.rows).toEqual([{ domain: "acme1.example", headcount_range: "10-20", hq_location: "Mumbai", work_policy: "hybrid", industry_tags: ["SaaS"], discovered_by_user_id: scoutUserId }]);
    const contacts = await pg.query("SELECT linkedin_url, email, location, is_alumni, alumni_college_name, alumni_graduation_year FROM contacts_and_alumni");
    expect(contacts.rows).toEqual([{ linkedin_url: "https://www.linkedin.com/in/priya-1", email: "priya@acme1.example", location: "Mumbai", is_alumni: true, alumni_college_name: "Example College", alumni_graduation_year: 2024 }]);
  });
  it("applies all filters together and treats values as parameters, including wildcards and SQL text", async () => {
    for (const n of [1, 2]) await store.upsertDiscoveries(scoutUserId, "seed", validateDiscoveryBatch(scoutBatch(n), [scoutSource(n)]));
    await pg.query("UPDATE contacts_and_alumni SET seniority_level = 'manager', alumni_college_name = 'Other College' WHERE full_name = 'Priya 2'");
    const filters = { ...scoutFilters, seniority_level: "vp_plus" as const, is_alumni: true, college_name: "Example College", person_location: "mUMbAi" };
    expect((await store.queryLake(filters)).map((card) => card.company_name)).toEqual(["Acme 1"]);
    for (const change of [{ company_location: "Delhi" }, { headcount_range: "1-10" }, { work_policy: "remote" }, { industry: "FinTech" }, { seniority_level: "director" }, { college_name: "Other College" }, { person_location: "Delhi" }]) {
      expect(await store.queryLake({ ...filters, ...change } as typeof filters)).toEqual([]);
    }
    expect(await store.queryLake({ ...noScoutFilters, company_location: "%' OR 1=1 --" })).toEqual([]);
    expect(await store.queryLake({ ...noScoutFilters, company_location: "%" })).toEqual([]);
    expect((await pg.query("SELECT count(*)::int AS count FROM companies")).rows).toEqual([{ count: 2 }]);
  });
  it("provides a LinkedIn action when no published work email exists", async () => {
    const batch = scoutBatch();
    batch.contacts[0].email = null as unknown as string;
    await store.upsertDiscoveries(scoutUserId, "email missing", validateDiscoveryBatch(batch, [scoutSource()]));
    const [card] = await store.queryLake(scoutFilters);
    expect(card).toMatchObject({ company_name: "Acme 1", contact_name: "Priya 1", title: "VP of Engineering", is_alumni: true, action: { type: "linkedin", url: "https://www.linkedin.com/in/priya-1" } });
  });

  it("matches the known SFIT abbreviation to its sourced full college name without changing account scope", async () => {
    const source = scoutSource(); source.content = source.content.replace("Example College", "St. Francis Institute of Technology");
    const batch = scoutBatch(); batch.contacts[0].alumni_college_name = "St. Francis Institute of Technology";
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    await store.upsertDiscoveries(scoutUserId, "Find senior alumni from my college", validateDiscoveryBatch(batch, [source]));
    const matches = await store.queryLake({ ...noScoutFilters, is_alumni: true, college_name: "sfit", seniority_level: "vp_plus" });
    expect(matches.map((card) => card.contact_name)).toEqual(["Priya 1"]);
    expect(await store.queryLake({ ...noScoutFilters, is_alumni: true, college_name: "St. Francis Institute of Management and Research" })).toEqual([]);
    expect((await store.readActor(scoutUserId))?.collegeName).toBe("Example College");
  });
  it("commits public company and contact provenance with each discovery and returns it on final reads", async () => {
    await store.upsertDiscoveries(scoutUserId, "Find exact Mumbai companies and contacts", validateDiscoveryBatch(scoutBatch(), [scoutSource()]));
    const [card] = await store.queryLake(scoutFilters);
    expect(card.company_provenance).toEqual([{ source_url: "https://acme1.example/team", quote: scoutSource().content }]);
    expect(card.contact_provenance).toEqual([{ source_url: "https://acme1.example/team", quote: scoutSource().content }]);
    await store.upsertDiscoveries(scoutUserId, "Repeat public discovery", validateDiscoveryBatch(scoutBatch(), [scoutSource()]));
    expect((await store.queryLake(scoutFilters))[0].company_provenance).toHaveLength(1);
    expect((await pg.query("SELECT count(*)::int AS count FROM app_runtime.scout_evidence")).rows).toEqual([{ count: 2 }]);
  });
  it("binds identical alumni prompts to two different saved colleges in the shared PostgreSQL lake", async () => {
    for (const [index, college] of [[1, "Example College"], [2, "Other College"]] as const) {
      const source = scoutSource(index), batch = scoutBatch(index);
      source.content = source.content.replaceAll("Example College", college);
      batch.contacts[0].alumni_college_name = college;
      for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
      await store.upsertDiscoveries(scoutUserId, "Published public alumni", validateDiscoveryBatch(batch, [source]));
    }
    const service = createScoutService({ store,
      model: { async parseIntent() { return { ...noScoutFilters, college_name: "St. Francis Institute of Technology", is_alumni: true, person_location: "Mumbai" }; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [] }; }, async extractDiscoveries() { throw Error("No sources"); } },
      discovery: { async search() { return []; } },
    });
    const first = await service.run(scoutUserId, "Find alumni working in Mumbai");
    const second = await service.run(otherScoutUserId, "Find alumni working in Mumbai");
    expect(first.cards.map((row) => row.contact_name)).toEqual(["Priya 1"]);
    expect(second.cards.map((row) => row.contact_name)).toEqual(["Priya 2"]);
    expect(first.filters.college_name).toBe("Example College");
    expect(second.filters.college_name).toBe("Other College");
  });
  it("reuses public alumni for a second account at the same college and merges API discoveries without duplicates", async () => {
    await pg.query("UPDATE users SET college_name = CASE WHEN id = $1 THEN 'SFIT' ELSE 'St. Francis Institute of Technology' END", [scoutUserId]);
    const published = (index: number) => {
      const source = scoutSource(index);
      source.content = source.content.replace("Example College", "St. Francis Institute of Technology").replace("company in Mumbai", "company in London");
      const batch = scoutBatch(index);
      batch.companies[0].hq_location = "London";
      batch.contacts[0].alumni_college_name = "St. Francis Institute of Technology";
      for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
      return { source, batch: validateDiscoveryBatch(batch, [source]) };
    };
    const first = published(1), second = published(2);
    await store.upsertDiscoveries(scoutUserId, "Find alumni from my college working in Mumbai", first.batch);
    const initialMatches: string[][] = [];
    let searches = 0;
    const service = createScoutService({
      store: { ...store, async queryLake(filters) { const cards = await store.queryLake(filters); initialMatches.push(cards.map((card) => card.contact_name!)); return cards; } },
      model: { async parseIntent() { return { ...noScoutFilters, use_my_college: true, person_location: "Mumbai" }; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [{ full_name: "Priya 2", job_title: "VP of Engineering", company_name: "Acme 2", linkedin_url: "https://www.linkedin.com/in/priya-2", college_name: "St. Francis Institute of Technology", location: "Mumbai", seniority_level: "vp", evidence: second.batch.contacts[0].evidence }] }; }, async extractDiscoveries() { return second.batch; } },
      discovery: { async search() { searches++; return [second.source]; } },
    });
    const result = await service.run(otherScoutUserId, "Find alumni from my college working in Mumbai");
    expect(initialMatches).toEqual([["Priya 1"], ["Priya 1", "Priya 2"]]);
    expect(result.cards.map((card) => card.contact_name)).toEqual(["Priya 1", "Priya 2"]);
    expect(searches).toBe(5);
    await service.run(otherScoutUserId, "Find alumni from my college working in Mumbai");
    expect((await pg.query("SELECT count(*)::int AS count FROM contacts_and_alumni")).rows).toEqual([{ count: 2 }]);
    expect(await store.queryLake({ ...noScoutFilters, is_alumni: true, college_name: "Unrelated College", person_location: "Mumbai" })).toEqual([]);
  });
  it("rolls back discoveries if the evidence cannot be committed in the same transaction", async () => {
    const batch = validateDiscoveryBatch(scoutBatch(), [scoutSource()]);
    await pg.exec("CREATE FUNCTION app_runtime.reject_scout_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'evidence write rejected'; END; $$; CREATE TRIGGER reject_evidence BEFORE INSERT ON app_runtime.scout_evidence FOR EACH ROW EXECUTE FUNCTION app_runtime.reject_scout_evidence()");
    try {
      await expect(store.upsertDiscoveries(scoutUserId, "Save evidence atomically", batch)).rejects.toThrow();
      expect((await pg.query("SELECT name FROM companies")).rows).toEqual([]);
    } finally { await pg.exec("DROP TRIGGER reject_evidence ON app_runtime.scout_evidence; DROP FUNCTION app_runtime.reject_scout_evidence()"); }
  });
  it("falls back to LinkedIn after a sourced contact changes employer without a newly published work email", async () => {
    await store.upsertDiscoveries(scoutUserId, "First employer", validateDiscoveryBatch(scoutBatch(), [scoutSource()]));
    const source = scoutSource(2);
    source.content = source.content.replaceAll("Priya 2", "Priya 1").replaceAll("priya-2", "priya-1");
    const batch = scoutBatch(2) as import("../src/lib/agents/scout/schemas").ScoutDiscoveryBatch;
    batch.contacts[0].full_name = "Priya 1"; batch.contacts[0].linkedin_url = "https://www.linkedin.com/in/priya-1"; batch.contacts[0].email = null;
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    await store.upsertDiscoveries(scoutUserId, "New employer with no published email", validateDiscoveryBatch(batch, [source]));
    const contact = (await store.queryLake(noScoutFilters)).find((card) => card.contact_name === "Priya 1");
    expect(contact).toMatchObject({ company_name: "Acme 2", action: { type: "linkedin", url: "https://www.linkedin.com/in/priya-1" } });
  });
  it("does not retain a VP seniority when the newly published title no longer supports it", async () => {
    await store.upsertDiscoveries(scoutUserId, "First title", validateDiscoveryBatch(scoutBatch(), [scoutSource()]));
    const source = scoutSource(); source.content = source.content.replace("VP of Engineering", "Visiting Fellow");
    const batch = scoutBatch() as import("../src/lib/agents/scout/schemas").ScoutDiscoveryBatch;
    batch.contacts[0].job_title = "Visiting Fellow"; batch.contacts[0].seniority_level = null;
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    await store.upsertDiscoveries(scoutUserId, "New title", validateDiscoveryBatch(batch, [source]));
    expect(await store.queryLake({ ...noScoutFilters, seniority_level: "vp_plus" })).toEqual([]);
  });
  it("rolls back companies when a contact in the same batch is invalid", async () => {
    const batch = validateDiscoveryBatch(scoutBatch(), [scoutSource()]);
    batch.contacts[0].company_domain = "missing.example";
    await expect(store.upsertDiscoveries(scoutUserId, "bad relation", batch)).rejects.toThrow();
    expect((await pg.query("SELECT name FROM companies")).rows).toEqual([]);
  });
  it("saves unmatched discoveries while returning only cards matching the original filters", async () => {
    const otherSource = scoutSource(2);
    otherSource.content = otherSource.content.replaceAll("Mumbai", "Delhi");
    const otherBatch = scoutBatch(2);
    otherBatch.companies[0].hq_location = "Delhi";
    otherBatch.contacts[0].location = "Delhi";
    for (const record of [...otherBatch.companies, ...otherBatch.contacts]) record.evidence[0].quote = otherSource.content;
    const firstBatch = scoutBatch();
    const model: ScoutModel = {
      async parseIntent() { return scoutFilters; },
      async invokeTool(_name, args, execute) { return execute(args); },
      async extractDiscoveries() { return { companies: [...firstBatch.companies, ...otherBatch.companies], contacts: [...firstBatch.contacts, ...otherBatch.contacts] }; },
    };
    const service = createScoutService({ store, model, discovery: { async search(query) { return query.includes("published work email") ? [] : [scoutSource(), otherSource]; } } });
    const result = await service.run(scoutUserId, "Find Mumbai SaaS companies with 10-20 staff and hybrid work");
    expect(result.cards.map((card) => card.company_name)).toEqual(["Acme 1"]);
    expect((await pg.query("SELECT name FROM companies ORDER BY name")).rows).toEqual([{ name: "Acme 1" }, { name: "Acme 2" }]);
    expect((await pg.query("SELECT source_query FROM contacts_and_alumni ORDER BY full_name")).rows).toEqual([{ source_query: "Find Mumbai SaaS companies with 10-20 staff and hybrid work" }, { source_query: "Find Mumbai SaaS companies with 10-20 staff and hybrid work" }]);
  });
  it("deduplicates repeated natural keys within one discovery batch", async () => {
    const batch = validateDiscoveryBatch(scoutBatch(), [scoutSource()]);
    batch.companies.push({ ...batch.companies[0], domain: "https://www.acme1.example" });
    batch.contacts.push({ ...batch.contacts[0], linkedin_url: "https://linkedin.com/in/PRIYA-1/?trk=duplicate" });
    await store.upsertDiscoveries(scoutUserId, "duplicate batch", batch);
    expect((await pg.query("SELECT count(*)::int AS count FROM companies")).rows).toEqual([{ count: 1 }]);
    expect((await pg.query("SELECT count(*)::int AS count FROM contacts_and_alumni")).rows).toEqual([{ count: 1 }]);
  });
});
