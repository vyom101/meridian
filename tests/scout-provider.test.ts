import { describe, expect, it } from "vitest";
import { createFirecrawlDiscovery } from "../src/lib/agents/scout/discovery";

describe("bounded Firecrawl Scout transport", () => {
  it("uses fixed v2 search with markdown, bounded results and no redirect", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const client = createFirecrawlDiscovery({ apiKey: "server-secret", fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json({ success: true, data: { web: [{ url: "https://acme.example/team", title: "Acme", description: "Hiring", markdown: "Published facts" }] } });
    } });
    expect(await client.search("Mumbai SaaS")).toEqual([{ url: "https://acme.example/team", title: "Acme", content: "Acme\nHiring\nPublished facts" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.firecrawl.dev/v2/search");
    expect(calls[0].init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store", headers: { Authorization: "Bearer server-secret" } });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ query: "Mumbai SaaS", limit: 5, sources: ["web"], scrapeOptions: { formats: ["markdown"] } });
  });
  it.each(["failed", "malformed", "oversized", "http", "unsafe source"])("fails explicitly on %s responses", async (kind) => {
    const client = createFirecrawlDiscovery({ apiKey: "server-secret", maxResponseBytes: 2000, fetchImpl: async () => {
      if (kind === "http") return new Response("quota", { status: 429 });
      if (kind === "oversized") return new Response(" ".repeat(2001));
      if (kind === "failed") return Response.json({ success: false, error: "bad query" });
      if (kind === "unsafe source") return Response.json({ success: true, data: { web: [{ url: "http://127.0.0.1/private", title: "Bad", markdown: "secret" }] } });
      return Response.json({ success: true, data: [] });
    } });
    await expect(client.search("Mumbai")).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
  });
  it("rejects a hanging body at the request timeout", async () => {
    let cancelled = false;
    const client = createFirecrawlDiscovery({ apiKey: "server-secret", timeoutMs: 20, fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } })) });
    await expect(client.search("Mumbai")).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
    expect(cancelled).toBe(true);
  });
  it("bounds a fetch transport that never returns a response", async () => {
    const client = createFirecrawlDiscovery({ apiKey: "server-secret", timeoutMs: 20, fetchImpl: async () => new Promise<Response>(() => {}) });
    await expect(client.search("Mumbai")).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
  });
  it("does not wait forever for a timed-out stream's cancellation hook", async () => {
    const client = createFirecrawlDiscovery({ apiKey: "server-secret", timeoutMs: 20, fetchImpl: async () => new Response(new ReadableStream({ cancel() { return new Promise<void>(() => {}); } })) });
    await expect(Promise.race([client.search("Mumbai"), new Promise((resolve) => setTimeout(() => resolve("still pending"), 150))])).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
  });
});
