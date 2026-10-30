import { describe, expect, it } from "vitest";
import { createScoutService, type ScoutModel, type ScoutStore } from "../src/lib/agents/scout/service";
import type { ScoutCard, ScoutDiscoveryBatch, ScoutFilters, ScoutSource, ScoutToolName } from "../src/lib/agents/scout/schemas";
import { noScoutFilters, otherScoutUserId, scoutBatch, scoutSource, scoutUserId } from "./fixtures/scout";

function graphFixture(options: { initialSources?: ScoutSource[]; enrichmentSources?: ScoutSource[]; rejectWrite?: number; breakWriteTool?: "skip" | "changed" | "duplicate" | "swallow_failure" | "swallow_duplicate"; badEvidence?: boolean } = {}) {
  const tools: ScoutToolName[] = [];
  const events: string[] = [];
  const saved: ScoutDiscoveryBatch[] = [];
  let reads = 0;
  let writes = 0;
  const store: ScoutStore = {
    async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; },
    async queryLake() { events.push("read"); return reads++ ? [{ company_name: "Saved record" } as ScoutCard] : []; },
    async upsertDiscoveries(_userId, _query, batch) { events.push("write"); if (++writes === options.rejectWrite) throw Error("database unavailable"); saved.push(batch); },
  };
  const model: ScoutModel = {
    async parseIntent() { return noScoutFilters; },
    async invokeTool(name, args, execute) {
      tools.push(name);
      if (name === "upsert_to_datalake") {
        if (options.breakWriteTool === "skip") return undefined as never;
        if (options.breakWriteTool === "changed") return execute({ ...(args as object), user_id: otherScoutUserId });
        if (options.breakWriteTool === "duplicate") { await execute(args); return execute(args); }
        if (options.breakWriteTool === "swallow_failure") { try { return await execute(args); } catch { return undefined as never; } }
        if (options.breakWriteTool === "swallow_duplicate") { const result = await execute(args); try { await execute(args); } catch { /* Simulate an adapter hiding its callback failure. */ } return result; }
      }
      return execute(args);
    },
    async extractDiscoveries(_query, sources) {
      events.push("extract");
      const index = Number(sources.at(-1)!.url.match(/acme(\d+)/)![1]);
      const batch = scoutBatch(index);
      if (options.badEvidence) batch.companies[0].evidence[0].quote = "An unsupported claim about Acme";
      return batch;
    },
  };
  const discovery = { async search(query: string) { events.push("search"); return query.includes("published work email") ? options.enrichmentSources ?? [] : options.initialSources ?? [scoutSource()]; } };
  return { service: createScoutService({ store, model, discovery }), tools, events, saved };
}

describe("Scout graph stages", () => {
  it("requires the bound write-back tool after validation and before enrichment or the final read", async () => {
    const state = graphFixture();
    const result = await state.service.run(scoutUserId, "Find companies");
    expect(state.tools).toEqual(["query_central_datalake", "search_external_companies_and_jobs", "upsert_to_datalake", "enrich_person_contact"]);
    expect(state.events).toEqual(["read", "search", "extract", "write", "search", "read"]);
    expect(result.cards).toEqual([{ company_name: "Saved record" }]);
  });

  it.each(["skip", "changed", "duplicate"] as const)("rejects a write-back adapter that tries to %s a required call", async (breakWriteTool) => {
    const state = graphFixture({ breakWriteTool });
    await expect(state.service.run(scoutUserId, "Find companies")).rejects.toMatchObject({ code: "SCOUT_INVALID_TOOL" });
    expect(state.saved).toHaveLength(breakWriteTool === "duplicate" ? 1 : 0);
    expect(state.events.filter((event) => event === "search")).toHaveLength(1);
    expect(state.events.filter((event) => event === "read")).toHaveLength(1);
  });

  it("returns source leads for invalid evidence while keeping unsupported records out of writes", async () => {
    const state = graphFixture({ badEvidence: true });
    const result = await state.service.run(scoutUserId, "Find companies");
    expect(result.unverified_leads).toMatchObject([{ source_url: "https://acme1.example/team" }]);
    expect(state.saved).toEqual([]);
    expect(state.events).toEqual(["read", "search", "extract", "read"]);
  });

  it.each([
    { breakWriteTool: "swallow_failure", rejectWrite: 1, code: "SCOUT_WRITE_FAILED" },
    { breakWriteTool: "swallow_duplicate", rejectWrite: undefined, code: "SCOUT_INVALID_TOOL" },
  ] as const)("preserves $code even if an adapter swallows its callback failure", async ({ breakWriteTool, rejectWrite, code }) => {
    const state = graphFixture({ breakWriteTool, rejectWrite });
    await expect(state.service.run(scoutUserId, "Find companies")).rejects.toMatchObject({ code });
    expect(state.events.filter((event) => event === "search")).toHaveLength(1);
    expect(state.events.filter((event) => event === "read")).toHaveLength(1);
  });

  it("stops a failed enrichment write before further searches or any successful final read", async () => {
    const state = graphFixture({ enrichmentSources: [scoutSource(2)], rejectWrite: 2 });
    await expect(state.service.run(scoutUserId, "Find companies")).rejects.toMatchObject({ code: "SCOUT_WRITE_FAILED" });
    expect(state.saved).toHaveLength(1);
    expect(state.events).toEqual(["read", "search", "extract", "write", "search", "extract", "write"]);
  });

  it("routes an empty discovery directly to the final original-filter read", async () => {
    const state = graphFixture({ initialSources: [] });
    expect(await state.service.run(scoutUserId, "Find companies")).toMatchObject({ filters: noScoutFilters, used_external_search: true, discovery_limited: false });
    expect(state.tools).toEqual(["query_central_datalake", "search_external_companies_and_jobs"]);
    expect(state.events).toEqual(["read", "search", "read"]);
  });

  it("limits contact enrichment to the first three companies and four total public searches", async () => {
    const searched: string[] = [];
    const tools: ScoutToolName[] = [];
    const written: ScoutDiscoveryBatch[] = [];
    let extracts = 0;
    const store: ScoutStore = { async readActor() { return { id: scoutUserId, role: "tpo", collegeName: "Example College" }; }, async queryLake() { return []; }, async upsertDiscoveries(_id, _query, batch) { written.push(batch); } };
    const model: ScoutModel = { async parseIntent() { return noScoutFilters; }, async invokeTool(name, args, execute) { tools.push(name); return execute(args); }, async extractDiscoveries() { return ++extracts === 1 ? { companies: [1, 2, 3, 4, 5].flatMap((index) => scoutBatch(index).companies), contacts: [] } : scoutBatch(extracts + 4); } };
    const service = createScoutService({ store, model, discovery: { async search(query) { searched.push(query); return searched.length === 1 ? [1, 2, 3, 4, 5].map(scoutSource) : [scoutSource(searched.length + 4)]; } } });
    expect(await service.run(scoutUserId, "Find companies")).toMatchObject({ used_external_search: true, discovery_limited: true });
    expect(searched).toHaveLength(4);
    expect(searched.slice(1).map((query) => query.match(/acme\d+\.example/)![0])).toEqual(["acme1.example", "acme2.example", "acme3.example"]);
    expect(tools.filter((name) => name === "upsert_to_datalake")).toHaveLength(4);
    expect(written.flatMap((batch) => batch.companies)).toHaveLength(8);
  });

  it("isolates actor, filters, evidence, writes and final results between concurrent runs", async () => {
    const colleges = new Map([[scoutUserId, "Alpha College"], [otherScoutUserId, "Beta College"]]);
    const saved = new Map<string, { query: string; batch: ScoutDiscoveryBatch }>();
    const queried: ScoutFilters[] = [];
    let release!: () => void;
    const overlap = new Promise<void>((resolve) => { release = resolve; });
    let intents = 0;
    const store: ScoutStore = {
      async readActor(id) { return { id, role: "student", collegeName: colleges.get(id)! }; },
      async queryLake(filters) { queried.push(structuredClone(filters)); const id = [...colleges].find(([, college]) => college === filters.college_name)![0]; const record = saved.get(id); return record ? [{ company_name: record.batch.companies[0].name, contact_id: `contact-${id}`, is_alumni: true, alumni_college_name: colleges.get(id), action: { type: "linkedin", url: record.batch.contacts[0].linkedin_url }, contact_provenance: record.batch.contacts[0].evidence } as ScoutCard] : []; },
      async upsertDiscoveries(id, query, batch) { saved.set(id, { query, batch }); },
    };
    const model: ScoutModel = {
      async parseIntent(query) { if (++intents === 2) release(); await overlap; return { ...noScoutFilters, company_name: query.includes("Acme 1") ? "Acme 1" : "Acme 2", use_my_college: true }; },
      async invokeTool(_name, args, execute) { return execute(args); },
      async extractDiscoveries(_query, sources) { return scoutBatch(sources[0].url.includes("acme1") ? 1 : 2); },
    };
    const service = createScoutService({ store, model, discovery: { async search(query) { return query.includes("published work email") ? [] : [scoutSource(query.includes("Alpha") ? 1 : 2)]; } } });
    const [alpha, beta] = await Promise.all([service.run(scoutUserId, "Find alumni from Alpha College at Acme 1"), service.run(otherScoutUserId, "Find alumni from Beta College at Acme 2")]);
    expect(alpha).toMatchObject({ filters: { college_name: "Alpha College" }, cards: [{ company_name: "Acme 1" }] });
    expect(beta).toMatchObject({ filters: { college_name: "Beta College" }, cards: [{ company_name: "Acme 2" }] });
    expect(saved.get(scoutUserId)).toMatchObject({ query: "Find alumni from Alpha College at Acme 1", batch: { companies: [{ domain: "acme1.example" }] } });
    expect(saved.get(otherScoutUserId)).toMatchObject({ query: "Find alumni from Beta College at Acme 2", batch: { companies: [{ domain: "acme2.example" }] } });
    expect(queried.map((filters) => filters.college_name).sort()).toEqual(["Alpha College", "Alpha College", "Beta College", "Beta College"]);
  });
});
