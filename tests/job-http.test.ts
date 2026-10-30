import { describe, expect, it } from "vitest";
import { createJobsHandlers } from "../src/lib/jobs/http";
import { DashboardError } from "../src/lib/dashboard/read-model";

const actor = { userId: "9b7a91ce-0163-459a-bd05-eaee39abf633" };
const payload = { jobs: [], errors: [], refreshedAt: "2026-10-21T00:00:00.000Z" };
function request(body: unknown, origin = "https://placement.example.org") {
  return new Request("https://placement.example.org/api/jobs/refresh", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
}
function handlers(calls: string[]) {
  return createJobsHandlers({ requireSession: async () => actor, service: () => ({
    async list(search) { calls.push(`list:${search.query}:${search.location}`); return payload; },
    async refresh(userId, search) { calls.push(`${userId}:${search.query}:${search.location}`); return payload; },
  }) });
}

describe("job discovery HTTP boundary", () => {
  it("requires a trusted session before creating a discovery service", async () => {
    let touched = false;
    const api = createJobsHandlers({ requireSession: async () => { throw new DashboardError("ACCOUNT_REQUIRED", "Sign in.", 401); }, service: () => { touched = true; throw new Error("unexpected"); } });
    expect((await api.get(new Request("https://placement.example.org/api/jobs"))).status).toBe(401);
    expect((await api.post(request({ query: "Python" }))).status).toBe(401);
    expect(touched).toBe(false);
  });
  it("rejects cross-origin requests, browser identities and oversized JSON before discovery", async () => {
    const calls: string[] = [], api = handlers(calls);
    expect((await api.post(request({ query: "Python" }, "https://evil.example.org"))).status).toBe(403);
    expect((await api.post(request({ query: "Python", userId: "browser-spoof" }))).status).toBe(400);
    expect((await api.post(request({ query: "a".repeat(5000) }))).status).toBe(413);
    expect(calls).toEqual([]);
  });
  it("passes only the authenticated user to write-through refresh", async () => {
    const calls: string[] = [], api = handlers(calls);
    const response = await api.post(request({ query: " Python ", location: " Mumbai " }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(payload);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(calls).toEqual([`${actor.userId}:Python:Mumbai`]);
  });
  it("bounds saved-job filters and pagination without triggering refresh", async () => {
    const calls: string[] = [], api = handlers(calls);
    expect((await api.get(new Request("https://placement.example.org/api/jobs?q=Python&location=India&page=1"))).status).toBe(200);
    expect(calls).toEqual(["list:Python:India"]);
    expect((await api.get(new Request("https://placement.example.org/api/jobs?page=1000000"))).status).toBe(400);
  });
  it("redacts unexpected service errors", async () => {
    const api = createJobsHandlers({ requireSession: async () => actor, service: () => { throw new Error("connection password secret"); } });
    const response = await api.post(request({}));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("secret");
  });
});
