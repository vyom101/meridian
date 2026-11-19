import { describe, expect, it } from "vitest";
import { createDashboardCommandService, isFollowUpRequest, type DashboardCommandModel } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { readDashboardCommandStream } from "../src/lib/dashboard/command-stream";

const blank = { jobQuery: null, stage: null, outreachStage: null, channel: null, location: null, workPolicy: null, terms: [], companyName: null, headcountRange: null, alumniOnly: false, myCollegeOnly: false, seniority: null, minCgpa: null, verifiedCodeOnly: false };

describe("follow-up detection", () => {
  it.each(["only the hybrid ones", "what about Pune instead", "and in Bengaluru", "show only those at Acme", "now sort them by stage", "Pune?", "remote ones too", "in Pune", "more like the first one", "tailor my CV for that role"])("treats %s as a follow-up", (text) => {
    expect(isFollowUpRequest(text)).toBe(true);
  });
  it.each(["Show my application stages", "Find startups in Mumbai with 10-20 people", "Tailor my CV for Backend Engineer", "What are my applications?", "Interview stages for my applications"])("treats %s as a new topic", (text) => {
    expect(isFollowUpRequest(text)).toBe(false);
  });
});

describe("conversation memory", () => {
  it("combines a demo follow-up with the previous request deterministically", async () => {
    const service = createDashboardCommandService({ load: async () => demoSnapshot("student") });
    const result = await service.run({ role: "student", text: "only hybrid", history: ["Show roles in Mumbai"] });
    expect(result.followUp).toEqual({ interpretedAs: "Show roles in Mumbai only hybrid" });
    expect(result.kind).toBe("opportunities");
  });

  it("uses the model's standalone rewrite and routes it like a typed request", async () => {
    const seen: { history?: string[]; scoutQuery?: string; parsed?: string } = {};
    const model: DashboardCommandModel = {
      async parseIntent(text) { seen.parsed = text; return { ...blank, action: "summary" }; },
      async rewriteFollowUp(history, text) { seen.history = history; return { request: `Find startups in Pune with 10-20 people (${text})` }; },
    };
    const service = createDashboardCommandService({ load: async () => ({ ...demoSnapshot("student"), mode: "live" }), model,
      scout: async (_id, query) => { seen.scoutQuery = query; return { cards: [], used_external_search: false }; } });
    const statuses: string[] = [];
    const result = await service.run({ role: "student", text: "what about Pune instead", history: ["Find startups in Mumbai with 10-20 people"] }, (message) => statuses.push(message));
    expect(seen.history).toEqual(["Find startups in Mumbai with 10-20 people"]);
    expect(seen.scoutQuery).toBe("Find startups in Pune with 10-20 people (what about Pune instead)");
    expect(result.followUp?.interpretedAs).toContain("Pune");
    expect(statuses.some((message) => message.startsWith("Treating this as a follow-up"))).toBe(true);
  });

  it("does not call the model or rewrite a new topic, or a request without history", async () => {
    let rewrites = 0;
    const model: DashboardCommandModel = { async parseIntent() { return { ...blank, action: "summary" }; }, async rewriteFollowUp() { rewrites++; return { request: "x" }; } };
    const service = createDashboardCommandService({ load: async () => ({ ...demoSnapshot("student"), mode: "live" }), model });
    const fresh = await service.run({ role: "student", text: "Show my placement summary", history: ["Show roles in Mumbai"] });
    const noHistory = await service.run({ role: "student", text: "only hybrid" });
    expect(rewrites).toBe(0);
    expect(fresh.followUp).toBeUndefined();
    expect(noHistory.followUp).toBeUndefined();
  });

  it("ignores an invalid model rewrite and keeps the original request", async () => {
    const model: DashboardCommandModel = { async parseIntent() { return { ...blank, action: "summary" }; }, async rewriteFollowUp() { return { request: "", extra: true }; } };
    const service = createDashboardCommandService({ load: async () => ({ ...demoSnapshot("student"), mode: "live" }), model });
    expect((await service.run({ role: "student", text: "only hybrid", history: ["Show roles"] })).followUp).toBeUndefined();
  });

  it("bounds history to four untrusted request texts", async () => {
    const service = createDashboardCommandService({ load: async () => demoSnapshot("student") });
    await expect(service.run({ role: "student", text: "only hybrid", history: ["a", "b", "c", "d", "e"] })).rejects.toMatchObject({ code: "COMMAND_INVALID" });
  });

  it("accepts the follow-up interpretation in the client stream contract", async () => {
    const body = `event: result\ndata: ${JSON.stringify({ kind: "help", title: "t", message: "m", mode: "demo", items: [], followUp: { interpretedAs: "Show roles only hybrid" } })}\n\nevent: done\ndata: {}\n\n`;
    const result = await readDashboardCommandStream(new Response(body, { headers: { "content-type": "text/event-stream" } }), () => {});
    expect(result.followUp?.interpretedAs).toBe("Show roles only hybrid");
  });
});
