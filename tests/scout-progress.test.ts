import { describe, expect, it } from "vitest";
import { createScoutService } from "../src/lib/agents/scout/service";
import { createDashboardCommandService } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { noScoutFilters, scoutBatch, scoutSource, scoutUserId } from "./fixtures/scout";
import type { ScoutCard } from "../src/lib/agents/scout/schemas";

describe("truthful Scout web and data-lake progress", () => {
  it.each([false, true])("announces retrieved sources and only committed writes (write failure: %s)", async (writeFails) => {
    const events: string[] = []; let committed = false;
    const card = { company_id: "acme", company_name: "Acme 1", contact_id: "priya", action: { type: "linkedin", url: "https://www.linkedin.com/in/priya-1" } } as ScoutCard;
    const service = createScoutService({
      store: { async readActor() { return { id: scoutUserId, role: "student", collegeName: "Example College" }; }, async queryLake() { return committed ? [card] : []; }, async upsertDiscoveries() { if (writeFails) throw Error("database failed"); committed = true; events.push("commit"); } },
      model: { async parseIntent() { return noScoutFilters; }, async invokeTool(_name, args, execute) { return execute(args); }, async extractDiscoveries() { return scoutBatch(); } },
      discovery: { async search(query) { events.push("search"); return query.includes("published work email") ? [] : [scoutSource()]; } },
      onProgress(message: string) { events.push(message); },
    });
    const pending = service.run(scoutUserId, "Find companies and contacts");
    if (writeFails) await expect(pending).rejects.toMatchObject({ code: "SCOUT_WRITE_FAILED" }); else await pending;
    expect(events.some((message) => /Read 1 public source page/.test(message))).toBe(true);
    const saved = events.findIndex((message) => /^Saved/.test(message));
    if (writeFails) expect(saved).toBe(-1); else expect(saved).toBeGreaterThan(events.indexOf("commit"));
  });
  it("forwards actual Scout progress into the existing dashboard status stream", async () => {
    const messages: string[] = [], snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const service = createDashboardCommandService({ load: async () => snapshot,
      scout: async (_id, _query, onProgress?: (message: string) => void) => { onProgress?.("Read 2 public source pages; checking requested criteria."); return { cards: [], used_external_search: true }; },
    });
    await service.run({ role: "student", text: "Find alumni from my college in Delhi" }, (message) => messages.push(message));
    expect(messages).toContain("Read 2 public source pages; checking requested criteria.");
  });
});
