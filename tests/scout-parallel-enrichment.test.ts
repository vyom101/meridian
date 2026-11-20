import { expect, it } from "vitest";
import { createScoutService } from "../src/lib/agents/scout/service";
import type { ScoutDiscoveryBatch } from "../src/lib/agents/scout/schemas";
import { noScoutFilters, scoutBatch, scoutSource, scoutUserId } from "./fixtures/scout";

// Test-only fixtures: fictional companies and people from tests/fixtures/scout.ts.
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function setup() {
  const saved: ScoutDiscoveryBatch[] = [], searches: string[] = [];
  let active = 0, peak = 0;
  const service = createScoutService({
    store: {
      async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; },
      async queryLake() { return []; },
      async upsertDiscoveries(_user, _query, batch) { saved.push(batch); },
    },
    model: {
      async parseIntent() { return noScoutFilters; },
      async invokeTool(_name, args, execute) { return execute(args); },
      async extractDiscoveries(_query, sources) {
        const people = sources.find((source) => source.url.includes("linkedin.com/in/"));
        if (!people) return { companies: [1, 2, 3].map((index) => scoutBatch(index).companies[0]), contacts: [] };
        const index = Number(people.title.match(/\d+/)?.[0]);
        active += 1; peak = Math.max(peak, active);
        await wait(40);
        active -= 1;
        return scoutBatch(index);
      },
    },
    discovery: {
      async search(query) {
        searches.push(query);
        if (!query.startsWith("site:linkedin.com/in")) return [scoutSource(1), scoutSource(2), scoutSource(3)];
        const index = Number(query.match(/Acme (\d+)/)?.[1]);
        return [{ ...scoutSource(index), url: `https://www.linkedin.com/in/priya-${index}`, title: `Priya ${index} - VP - Acme ${index}` }];
      },
    },
  });
  return { service, saved, searches, peak: () => peak };
}

it("checks several companies' people at the same time and saves every contact", async () => {
  const { service, saved, searches, peak } = setup();
  await service.run(scoutUserId, "Find companies and contacts");
  expect(peak()).toBeGreaterThan(1);
  expect(searches.filter((query) => query.startsWith("site:linkedin.com/in"))).toHaveLength(3);
  expect(saved.flatMap((batch) => batch.contacts.map((contact) => contact.full_name)).sort()).toEqual(["Priya 1", "Priya 2", "Priya 3"]);
});
