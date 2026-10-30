import { describe, expect, it } from "vitest";
import { createDashboardCommandService, parseDemoDashboardIntent } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";

const mixedQuery = "Find me all jobs at Startups in Mumbai with 10–20 people and allow hybrid work from home. Who do I contact? If you can't find an email, give me LinkedIn contacts. Or check which of my alumni in Mumbai is at a VP+ level";

describe("combined discovery command routing", () => {
  it("routes the complete mixed request to one combined workflow before a model can drop contact requirements", async () => {
    const snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const calls: unknown[] = [];
    const service = createDashboardCommandService({
      load: async () => snapshot,
      model: { parseIntent: async () => ({ ...parseDemoDashboardIntent("Find jobs", snapshot), action: "job_search", jobQuery: "jobs" }) },
      searchJobs: async () => { throw Error("The job-only path loses the contacts and alumni"); },
      combinedScout: async (userId: string, query: string) => { calls.push({ userId, query }); return { jobs: [], contacts: [], alumni: [], uncertain: [], reasons: ["Exact headcount could not be verified."], used_external_search: true, discovery_limited: true, status: "empty" as const }; },
    });
    const answer = await service.run({ role: "student", text: mixedQuery });
    expect(calls).toEqual([{ userId: snapshot.viewer.id, query: mixedQuery }]);
    expect(answer.kind).toBe("discovery");
    expect(answer.message).toMatch(/headcount.*verified/i);
    expect(answer.message).not.toMatch(/all jobs found|discovery completed/i);
  });

  it("rejects company discovery before any combined provider call", async () => {
    let called = false;
    const service = createDashboardCommandService({ load: async () => ({ ...demoSnapshot("company"), mode: "live" }), combinedScout: async () => { called = true; throw Error("Unexpected discovery"); } });
    await expect(service.run({ role: "company", text: mixedQuery })).rejects.toMatchObject({ code: "COMMAND_FORBIDDEN" });
    expect(called).toBe(false);
  });

  it("keeps requests for saved job contacts within saved records", async () => {
    const snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const service = createDashboardCommandService({ load: async () => snapshot, model: { parseIntent: async () => parseDemoDashboardIntent("Show contacts", snapshot) }, combinedScout: async () => { throw Error("Saved records cannot trigger external discovery"); } });
    expect((await service.run({ role: "student", text: "Show my saved job contacts" })).kind).toBe("contacts");
  });
  it("rejects model-routed external discovery for an explicitly saved-record question", async () => {
    const snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const service = createDashboardCommandService({ load: async () => snapshot, model: { parseIntent: async () => ({ ...parseDemoDashboardIntent("Show contacts", snapshot), action: "combined_scout" }) }, combinedScout: async () => { throw Error("The model cannot override the saved-record boundary"); } });
    await expect(service.run({ role: "student", text: "Find my saved job contacts" })).rejects.toMatchObject({ code: "COMMAND_MODEL_INVALID" });
  });
});
