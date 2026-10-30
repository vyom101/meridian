import { describe, expect, it } from "vitest";
import { parseSimpleAlumniFilters } from "../src/lib/agents/scout/alumni-intent";
import { createScoutService } from "../src/lib/agents/scout/service";
import { scoutUserId } from "./fixtures/scout";

describe("simple alumni criteria without model inference", () => {
  it.each([
    ["Find alumni working at Microsoft in Mumbai", "Microsoft", "Mumbai"],
    ["Find alumni at Microsoft in Mumbai please", "Microsoft", "Mumbai"],
    ["show my alumni in Bengaluru", null, "Bengaluru"],
    ["List alumni from my college in London at Google", "Google", "London"],
    ["Find our college alumni at J.P. Morgan Chase & Co.", "J.P. Morgan Chase & Co", null],
  ])("retains literal company and city in %s", (query, company, city) => {
    expect(parseSimpleAlumniFilters(query)).toMatchObject({ company_name: company, person_location: city, company_location: null, seniority_level: null });
  });
  it.each(["Find alumni at Microsoft or Amazon", "Find alumni not in Mumbai", "Find alumni from Other College in Mumbai", "Find VP+ alumni at Microsoft in Mumbai", "Find alumni at companies headquartered in London", "Find alumni in Mumbai with Python skills", "Find alumni at Microsoft in Mumbai if possible", "Find alumni in Mumbai please share their LinkedIn", "Find alumni at Microsoft in Mumbai graduated in 2020", "Find alumni in Reykjavik"])("leaves complex criteria to the model: %s", (query) => {
    expect(parseSimpleAlumniFilters(query)).toBeNull();
  });
  it("binds a simple query to the saved college with no intent inference and fresh lake reads", async () => {
    let reads = 0;
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; }, async queryLake() { reads++; return []; }, async upsertDiscoveries() { throw Error("No discoveries"); } },
      model: { async parseIntent() { throw Error("Simple intent must not spend a model call"); }, async invokeTool(_name, args, execute) { return execute(args); }, async extractAlumniCandidates() { return { candidates: [] }; }, async extractDiscoveries() { throw Error("No evidence"); } },
      discovery: { async search() { return []; } },
    });
    expect((await service.run(scoutUserId, "Find alumni at Microsoft in Mumbai")).filters).toMatchObject({ company_name: "Microsoft", person_location: "Mumbai", college_name: "Example College", is_alumni: true });
    expect(reads).toBe(2);
  });
});
