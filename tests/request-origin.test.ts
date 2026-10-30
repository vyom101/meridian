import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceHandlers } from "../src/lib/workspace/http";
import type { WorkspaceStore } from "../src/lib/workspace/store";
import { createJobsHandlers } from "../src/lib/jobs/http";
import { createDashboardCommandHandler } from "../src/lib/dashboard/command";
import { profile } from "./fixtures/resume";

const appOrigin = "http://127.0.0.1:3000";
const internalOrigin = "http://localhost:3000";
const actor = { userId: "10000000-0000-4000-8000-000000000001", role: "student" as const };
const profileBody = { profile: { fullName: "Student Example", collegeName: "Example College", graduationYear: 2027, cgpa: 8.6, githubUsername: null, linkedinUrl: null, ...profile, collegeSharing: false } };
const jobsBody = { query: "TypeScript", location: "Mumbai" };
const commandBody = { role: "student", text: "Show my applications" };
function request(path: string, body: unknown, origin: string | null = appOrigin, extra: Record<string, string> = {}) {
  return new Request(internalOrigin + path, { method: path === "/api/workspace/profile" ? "PUT" : "POST", headers: { "content-type": "application/json", ...(origin === null ? {} : { origin }), ...extra }, body: JSON.stringify(body) });
}
function workspace() {
  const save = vi.fn().mockResolvedValue({ profile: profileBody.profile });
  const handlers = createWorkspaceHandlers({ requireSession: async () => actor, store: () => ({ writeProfile: save }) as unknown as WorkspaceStore });
  return { save, handlers };
}
function jobs() {
  const refresh = vi.fn().mockResolvedValue({ jobs: [], errors: [], refreshedAt: "2026-10-21T00:00:00.000Z" });
  const handlers = createJobsHandlers({ requireSession: async () => actor, service: () => ({ refresh, list: vi.fn() }) });
  return { refresh, handlers };
}
function command() {
  const run = vi.fn().mockResolvedValue({ kind: "summary", title: "Applications", message: "Your records", mode: "live", items: [] });
  return { run, handler: createDashboardCommandHandler({ run }) };
}

afterEach(() => vi.unstubAllEnvs());

describe("configured application origin behind a server hostname or proxy", () => {
  it("saves a valid profile when the browser uses APP_URL and Next uses an internal hostname", async () => {
    vi.stubEnv("APP_URL", appOrigin);
    const { handlers, save } = workspace();
    const response = await handlers.putProfile(request("/api/workspace/profile", profileBody));
    expect(response.status).toBe(200);
    expect(save).toHaveBeenCalledWith(actor, expect.objectContaining({ profile: expect.objectContaining({ fullName: "Student Example" }) }));
  });

  it("permits the same configured-origin job search without trusting forwarded host headers", async () => {
    vi.stubEnv("APP_URL", appOrigin);
    const { handlers, refresh } = jobs();
    const response = await handlers.post(request("/api/jobs/refresh", jobsBody, appOrigin, { host: "internal.invalid", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" }));
    expect(response.status).toBe(200);
    expect(refresh).toHaveBeenCalledWith(actor.userId, expect.objectContaining(jobsBody));
  });

  it("runs a configured-origin assistant command across the hostname boundary", async () => {
    vi.stubEnv("APP_URL", appOrigin);
    const { handler, run } = command();
    const response = await handler(request("/api/dashboard/command", commandBody));
    const stream = await response.text();
    expect(stream).toContain("event: result");
    expect(stream).not.toContain("event: error");
    expect(run).toHaveBeenCalledWith(commandBody, expect.any(Function));
  });

  it.each([internalOrigin, "https://evil.example", "null"])("rejects %s even when request or forwarded headers suggest it is trusted", async (origin) => {
    vi.stubEnv("APP_URL", appOrigin);
    const extra = { "x-forwarded-host": new URL(internalOrigin).host, "sec-fetch-site": "same-origin" };
    const w = workspace(), j = jobs(), c = command();
    expect((await w.handlers.putProfile(request("/api/workspace/profile", profileBody, origin, extra))).status).toBe(403);
    expect((await j.handlers.post(request("/api/jobs/refresh", jobsBody, origin, extra))).status).toBe(403);
    const response = await c.handler(request("/api/dashboard/command", commandBody, origin, extra));
    expect(await response.text()).toContain('"code":"COMMAND_ORIGIN"');
    expect(w.save).not.toHaveBeenCalled();
    expect(j.refresh).not.toHaveBeenCalled();
    expect(c.run).not.toHaveBeenCalled();
  });

  it("rejects cross-site fetch metadata even with an otherwise matching origin", async () => {
    vi.stubEnv("APP_URL", appOrigin);
    const w = workspace(), j = jobs(), c = command();
    const extra = { "sec-fetch-site": "cross-site" };
    expect((await w.handlers.putProfile(request("/api/workspace/profile", profileBody, appOrigin, extra))).status).toBe(403);
    expect((await j.handlers.post(request("/api/jobs/refresh", jobsBody, appOrigin, extra))).status).toBe(403);
    const response = await c.handler(request("/api/dashboard/command", commandBody, appOrigin, extra));
    expect(await response.text()).toContain('"code":"COMMAND_ORIGIN"');
    expect(c.run).not.toHaveBeenCalled();
  });

  it.each(["", "not-a-url", "https://placement.example/path", "https://user:password@placement.example", "http://public.example"])("fails closed for an invalid configured APP_URL: %s", async (value) => {
    vi.stubEnv("APP_URL", value);
    const { handlers, save } = workspace();
    expect((await handlers.putProfile(request("/api/workspace/profile", profileBody, internalOrigin))).status).toBe(403);
    expect(save).not.toHaveBeenCalled();
  });

  it("continues requiring an Origin header for profile writes", async () => {
    vi.stubEnv("APP_URL", appOrigin);
    const { handlers, save } = workspace();
    expect((await handlers.putProfile(request("/api/workspace/profile", profileBody, null, { "sec-fetch-site": "same-origin" }))).status).toBe(403);
    expect(save).not.toHaveBeenCalled();
  });

  it("preserves the assistant's existing originless same-origin fetch allowance", async () => {
    vi.stubEnv("APP_URL", appOrigin);
    const { handler, run } = command();
    const response = await handler(request("/api/dashboard/command", commandBody, null, { "sec-fetch-site": "same-origin" }));
    expect(await response.text()).toContain("event: result");
    expect(run).toHaveBeenCalledOnce();
  });
});
