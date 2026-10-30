import { describe, expect, it } from "vitest";
import { createSerperDiscovery } from "../src/lib/agents/scout/serper";
import { createScoutDiscovery, createScoutSearchCache, readScoutSearchConfig } from "../src/lib/agents/scout/search";
import { createFirecrawlDiscovery } from "../src/lib/agents/scout/discovery";

const response = () => Response.json({ searchParameters: { q: "SFIT alumni", gl: "in", hl: "en", type: "search", num: 5 }, organic: [
  { title: "Priya Rao - Vice President at Acme", link: "https://www.linkedin.com/in/priya-alumni", snippet: "Education: Example College. Location: Mumbai.", attributes: { Experience: "Acme" }, position: 1 },
], credits: 1 });

describe("bounded Serper Scout discovery", () => {
  it("can retrieve ten public sources for alumni discovery without truncating to five", async () => {
    let sent: unknown;
    const client = createSerperDiscovery({ apiKey: "key", fetchImpl: async (_url, init) => { sent = JSON.parse(String(init?.body)); return Response.json({ organic: Array.from({ length: 10 }, (_, i) => ({ title: `Person ${i}`, link: `https://www.linkedin.com/in/person-${i}` })) }); } });
    expect(await client.search("College Mumbai", { limit: 10 })).toHaveLength(10);
    expect(sent).toMatchObject({ num: 10 });
  });
  it("makes one server-authenticated India/English search and retains published snippet evidence", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const client = createSerperDiscovery({ apiKey: " server-key ", fetchImpl: async (url, init) => { calls.push({ url: String(url), init }); return response(); } });
    const found = await client.search("SFIT alumni");
    expect(found).toEqual([{ url: "https://www.linkedin.com/in/priya-alumni", title: "Priya Rao - Vice President at Acme", content: "Priya Rao - Vice President at Acme\nEducation: Example College. Location: Mumbai.\nExperience: Acme" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://google.serper.dev/search");
    expect(calls[0].init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store", headers: { "X-API-KEY": "server-key" } });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ q: "SFIT alumni", gl: "in", hl: "en", num: 5 });
    expect(String(calls[0].init?.body)).not.toContain("server-key");
  });
  it("accepts a genuine empty organic result without inventing contacts", async () => {
    expect(await createSerperDiscovery({ apiKey: "key", fetchImpl: async () => Response.json({ organic: [] }) }).search("No matching alumni")).toEqual([]);
  });
  it.each([401, 403, 402, 429, 500])("returns a safe actionable HTTP %i failure without retrying or falling back", async (status) => {
    let calls = 0;
    const client = createSerperDiscovery({ apiKey: "never-print-this-key", fetchImpl: async () => { calls++; return new Response("sensitive upstream diagnostic", { status }); } });
    const error = await client.search("Mumbai alumni").catch((error: Error) => error);
    expect(error).toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
    if (!(error instanceof Error)) throw Error("Expected Serper search to fail.");
    expect(error.message).toMatch(/Serper/);
    expect(error.message).not.toMatch(/never-print|sensitive upstream/);
    expect(calls).toBe(1);
  });
  it.each(["missing organic", "oversized", "unsafe source", "too many results", "redirect source"]) ("rejects %s data before it reaches the agent", async (kind) => {
    const client = createSerperDiscovery({ apiKey: "key", maxResponseBytes: 2000, fetchImpl: async () => {
      if (kind === "missing organic") return Response.json({ message: "provider failure" });
      if (kind === "oversized") return new Response(" ".repeat(2001));
      if (kind === "too many results") return Response.json({ organic: Array.from({ length: 11 }, () => ({ title: "Acme", link: "https://acme.example/" })) });
      return Response.json({ organic: [{ title: "Bad", link: kind === "unsafe source" ? "http://127.0.0.1/private" : "https://user:password@acme.example/" }] });
    } });
    await expect(client.search("Mumbai alumni")).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
  });
  it.each(["fetch", "body", "cancellation"]) ("enforces timeout even if %s hangs", async (kind) => {
    const client = createSerperDiscovery({ apiKey: "key", timeoutMs: 20, fetchImpl: async () => kind === "fetch" ? new Promise<Response>(() => {}) : new Response(new ReadableStream({ cancel() { if (kind === "cancellation") return new Promise<void>(() => {}); } })) });
    await expect(Promise.race([client.search("Mumbai alumni"), new Promise((resolve) => setTimeout(() => resolve("still pending"), 150))])).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
  });
  it("does not make a network call without the server key", async () => {
    const client = createSerperDiscovery({ fetchImpl: async () => { throw Error("Must not fetch"); } });
    await expect(client.search("Mumbai alumni")).rejects.toMatchObject({ code: "SCOUT_MISSING_CONFIGURATION", message: expect.stringContaining("SERPER_API_KEY") });
  });
});

describe("Scout provider selection and public search cache", () => {
  it("supports ten Firecrawl sources without requesting unsupported pagination", async () => {
    let calls = 0, sent: unknown;
    const client = createFirecrawlDiscovery({ apiKey: "key", fetchImpl: async (_url, init) => { calls++; sent = JSON.parse(String(init?.body)); return Response.json({ success: true, data: { web: Array.from({ length: 10 }, (_, i) => ({ title: `Employer ${i}`, url: `https://employer${i}.example/` })) } }); } });
    expect(client.supportsPagination).toBe(false);
    expect(await client.search("College Mumbai", { limit: 10 })).toHaveLength(10);
    expect(sent).toMatchObject({ limit: 10 });
    await expect(client.search("College Mumbai", { limit: 10, page: 2 })).rejects.toMatchObject({ code: "SCOUT_UNSUPPORTED_PAGE" });
    expect(calls).toBe(1);
  });
  it("separates page and result-count cache entries", async () => {
    const bodies: { num: number; page?: number }[] = [];
    const client = createScoutDiscovery({ SERPER_API_KEY: "key" }, { cache: createScoutSearchCache(), fetchImpl: async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return response(); } });
    await client.search("College Mumbai");
    await client.search("College Mumbai", { limit: 10 });
    await client.search("College Mumbai", { limit: 10, page: 2 });
    await client.search("College Mumbai", { limit: 10, page: 2 });
    expect(bodies.map((body) => [body.num, body.page ?? 1])).toEqual([[5, 1], [10, 1], [10, 2]]);
  });
  it("defaults to Serper and requires explicit selection for Firecrawl", () => {
    expect(readScoutSearchConfig({ SERPER_API_KEY: "key", FIRECRAWL_API_KEY: "other-key" })).toMatchObject({ provider: "serper", keyName: "SERPER_API_KEY", apiKey: "key" });
    expect(readScoutSearchConfig({ SCOUT_SEARCH_PROVIDER: "firecrawl", FIRECRAWL_API_KEY: "other-key" })).toMatchObject({ provider: "firecrawl", keyName: "FIRECRAWL_API_KEY", apiKey: "other-key" });
    expect(() => readScoutSearchConfig({ SCOUT_SEARCH_PROVIDER: "untrusted.example" })).toThrow(/SCOUT_SEARCH_PROVIDER/);
  });
  it("never silently spends Firecrawl credits when a selected Serper key is missing", async () => {
    const client = createScoutDiscovery({ FIRECRAWL_API_KEY: "other-key" }, { fetchImpl: async () => { throw Error("Must not fetch"); } });
    await expect(client.search("Mumbai alumni")).rejects.toMatchObject({ code: "SCOUT_MISSING_CONFIGURATION", message: expect.stringContaining("SERPER_API_KEY") });
  });
  it("reuses concurrent queries, clones cached evidence, expires after 15 minutes and separates rotated keys", async () => {
    let calls = 0, now = 0;
    const cache = createScoutSearchCache({ now: () => now });
    const client = createScoutDiscovery({ SERPER_API_KEY: "first-key" }, { cache, fetchImpl: async () => { calls++; return response(); } });
    const [first, second] = await Promise.all([client.search("SFIT alumni"), client.search("SFIT alumni")]);
    expect(calls).toBe(1);
    first[0].content = "mutated by caller";
    expect(second[0].content).not.toContain("mutated");
    expect((await client.search("SFIT alumni"))[0].content).not.toContain("mutated");
    now = 15 * 60_000 + 1;
    await client.search("SFIT alumni"); expect(calls).toBe(2);
    await createScoutDiscovery({ SERPER_API_KEY: "rotated-key" }, { cache, fetchImpl: async () => { calls++; return response(); } }).search("SFIT alumni");
    expect(calls).toBe(3);
  });
  it("does not cache provider failures or let a failed call block the next request", async () => {
    let calls = 0;
    const client = createScoutDiscovery({ SERPER_API_KEY: "key" }, { cache: createScoutSearchCache(), fetchImpl: async () => ++calls === 1 ? new Response("quota", { status: 429 }) : response() });
    await expect(client.search("SFIT alumni")).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
    expect(await client.search("SFIT alumni")).toHaveLength(1); expect(calls).toBe(2);
  });
  it("bounds cache entries instead of growing with arbitrary searches", async () => {
    let calls = 0;
    const client = createScoutDiscovery({ SERPER_API_KEY: "key" }, { cache: createScoutSearchCache({ maxEntries: 2 }), fetchImpl: async () => { calls++; return response(); } });
    await client.search("first query"); await client.search("second query"); await client.search("third query"); await client.search("first query");
    expect(calls).toBe(4);
  });
});
