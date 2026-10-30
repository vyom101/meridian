import { describe, expect, it } from "vitest";
import { createDeepSeekDiscovery } from "../src/lib/agents/scout/deepseek";
import { createScoutDiscovery, createScoutSearchCache, readScoutSearchConfig } from "../src/lib/agents/scout/search";
import { jsonMessage, response } from "./fixtures/chat";

const item = (index: number) => ({ title: `Search title ${index}`, url: `https://acme.example/page-${index}`, snippet: "Unverified short summary", summary: "Invented claim: 500 employees", content: "", rerank_score: 2 });
describe("DeepSeek public Search and Fetch", () => {
  it("uses the selected DeepSeek key, fetches real pages and never treats generated search summaries as evidence", async () => {
    const calls: { url: string; body: unknown; headers: unknown }[] = [];
    const client = createScoutDiscovery({ SCOUT_SEARCH_PROVIDER: "deepseek", DEEPSEEK_API_KEY: " private-key ", SERPER_API_KEY: "unused" }, { cache: createScoutSearchCache(), fetchImpl: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: init?.headers });
      return String(url).endsWith("/search") ? Response.json({ results: [item(1), item(1), item(2)] }) : Response.json({ title: "Official Acme team", content: "Acme has 20 employees and hybrid work in Mumbai." });
    } });
    const sources = await client.search("Mumbai hybrid startups");
    expect(sources).toHaveLength(2); expect(sources[0].content).toContain("20 employees");
    expect(sources[0].content.split("\n")[0]).toBe("Official Acme team");
    expect(JSON.stringify(sources)).not.toContain("500 employees"); expect(JSON.stringify(sources)).not.toContain("Unverified short summary");
    expect(calls.map((call) => call.url)).toEqual(["https://api.deepseek.com/v1/tools/search", "https://api.deepseek.com/v1/tools/fetch", "https://api.deepseek.com/v1/tools/fetch"]);
    expect(calls[0].body).toEqual({ query: "Mumbai hybrid startups", count: 5, need_content: true });
    expect(calls.every((call) => (call.headers as Record<string, string>).Authorization === "Bearer private-key")).toBe(true);
    await client.search("Mumbai hybrid startups"); expect(calls).toHaveLength(3);
  });
  it("supports the second bounded result window without inventing a provider pagination parameter", async () => {
    const bodies: unknown[] = [];
    const client = createDeepSeekDiscovery({ apiKey: "key", fetchImpl: async (url, init) => {
      const body = JSON.parse(String(init?.body)); bodies.push(body);
      return String(url).endsWith("/search") ? Response.json({ results: Array.from({ length: 10 }, (_, i) => item(i)) }) : Response.json({ title: "Published page", content: "Published employer facts." });
    } });
    const sources = await client.search("Company contacts", { limit: 5, page: 2 });
    expect(bodies[0]).toEqual({ query: "Company contacts", count: 10, need_content: true });
    expect(sources.map((source) => source.url)).toEqual([5, 6, 7, 8, 9].map((i) => item(i).url));
  });
  it("compiles only queries over the API's 128-character cap using bounded structured DeepSeek output", async () => {
    const original = "Find the published official company headcount, hybrid work policy and leadership contacts in Mumbai. ".repeat(3);
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const client = createDeepSeekDiscovery({ apiKey: "key", fetchImpl: async (url, init) => {
      const body = JSON.parse(String(init?.body)); calls.push({ url: String(url), body });
      if (String(url).endsWith("/responses")) return Response.json(response([jsonMessage({ query: "Mumbai company headcount hybrid leadership contacts official" })]));
      return Response.json({ results: [] });
    } });
    expect(await client.search(original)).toEqual([]);
    expect(calls).toHaveLength(2); expect(calls[0].url).toBe("https://api.deepseek.com/responses");
    expect(JSON.stringify(calls[0].body.input)).toContain(original.trim());
    expect(String(calls[1].body.query).length).toBeLessThanOrEqual(128);
  });
  it("does not skip a ranked result when the preceding window contains duplicates", async () => {
    const ranked = [item(0), item(0), ...Array.from({ length: 8 }, (_, i) => item(i + 1))];
    const client = createDeepSeekDiscovery({ apiKey: "key", fetchImpl: async (url, init) => {
      return String(url).endsWith("/search") ? Response.json({ results: ranked.slice(0, JSON.parse(String(init?.body)).count) }) : Response.json({ title: "Official page", content: "Published facts." });
    } });
    const first = await client.search("Company contacts", { limit: 5, page: 1 });
    const second = await client.search("Company contacts", { limit: 5, page: 2 });
    expect([...first, ...second].map((source) => source.url)).toEqual(Array.from({ length: 9 }, (_, i) => item(i).url));
  });
  it.each(["http://127.0.0.1/private", "https://user:pass@acme.example/private", "https://internal.local/private"])("rejects unsafe fetch target %s", async (url) => {
    let calls = 0;
    const client = createDeepSeekDiscovery({ apiKey: "key", fetchImpl: async () => { calls++; return Response.json({ results: [{ ...item(1), url }] }); } });
    await expect(client.search("Company contacts")).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
    expect(calls).toBe(1);
  });
  it.each([401, 402, 429])("stops on DeepSeek HTTP %i without leaking credentials or falling back", async (status) => {
    let calls = 0;
    const client = createDeepSeekDiscovery({ apiKey: "secret-key", fetchImpl: async () => { calls++; return new Response("private provider body", { status }); } });
    const error = await client.search("Company contacts").catch((error: Error) => error);
    expect(error).toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
    expect(String(error)).toContain("DeepSeek"); expect(String(error)).not.toMatch(/secret-key|private provider body/); expect(calls).toBe(1);
  });
  it("retains successful real pages when one fetch is unavailable", async () => {
    const client = createDeepSeekDiscovery({ apiKey: "key", fetchImpl: async (url, init) => {
      if (String(url).endsWith("/search")) return Response.json({ results: [item(1), item(2)] });
      return JSON.parse(String(init?.body)).url === item(1).url ? new Response("not found", { status: 404 }) : Response.json({ title: "Official page", content: "Sourced employer facts." });
    } });
    expect((await client.search("Company contacts")).map((source) => source.url)).toEqual([item(2).url]);
  });
  it("stops scheduling fetched pages after an account or rate error", async () => {
    let fetched = 0;
    const client = createDeepSeekDiscovery({ apiKey: "key", fetchImpl: async (url) => {
      if (String(url).endsWith("/search")) return Response.json({ results: Array.from({ length: 5 }, (_, i) => item(i)) });
      fetched++;
      return new Response("limited", { status: 429 });
    } });
    await expect(client.search("Company contacts")).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
    expect(fetched).toBeLessThanOrEqual(2);
  });
  it("uses DeepSeek search configuration without borrowing Serper or another provider's key", () => {
    expect(readScoutSearchConfig({ SCOUT_SEARCH_PROVIDER: "deepseek", SERPER_API_KEY: "unused" })).toEqual({ provider: "deepseek", keyName: "DEEPSEEK_API_KEY", apiKey: undefined });
  });
  it("uses raw Search page content and fetches only missing pages without admitting generated summaries", async () => {
    const calls: string[] = [];
    const client = createDeepSeekDiscovery({ apiKey: "key", fetchImpl: async (url) => {
      calls.push(String(url));
      return String(url).endsWith("/search") ? Response.json({ results: [{ ...item(1), content: "Published Acme employer facts." }, item(2)] }) : Response.json({ title: "Official page 2", content: "More published facts." });
    } });
    const sources = await client.search("Acme alumni");
    expect(sources).toHaveLength(2);
    expect(calls.filter((url) => url.endsWith("/fetch"))).toHaveLength(1);
    expect(sources[0].content).toContain("Published Acme employer facts.");
    expect(JSON.stringify(sources)).not.toContain("500 employees");
  });
  it("does not abort other public pages when Fetch blocks one target by site policy", async () => {
    const client = createDeepSeekDiscovery({ apiKey: "key", fetchImpl: async (url, init) => {
      if (String(url).endsWith("/search")) return Response.json({ results: [item(1), item(2)] });
      return JSON.parse(String(init?.body)).url === item(1).url ? new Response("site policy", { status: 403 }) : Response.json({ title: "Official page", content: "Published facts." });
    } });
    expect((await client.search("Acme alumni")).map((source) => source.url)).toEqual([item(2).url]);
  });
});
