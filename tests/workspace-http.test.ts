import { describe, expect, it } from "vitest";
import { DashboardError } from "../src/lib/dashboard/read-model";
import { createWorkspaceHandlers } from "../src/lib/workspace/http";
import { profile } from "./fixtures/resume";

const student = { userId: "10000000-0000-4000-8000-000000000001", role: "student" as const };
const value = { profile: { fullName: "Student Example", collegeName: "Example College", graduationYear: 2027, cgpa: 8.6, githubUsername: null, linkedinUrl: null, ...profile, collegeSharing: false } };
const request = (body: string, headers: Record<string, string> = {}) => new Request("https://placement.example/api/workspace/profile", { method: "PUT", headers: { origin: "https://placement.example", "content-type": "application/json", ...headers }, body });

describe("student workspace HTTP boundary", () => {
  const unavailable = () => { throw new Error("Unexpected database access"); };

  it("returns unauthenticated and wrong-role errors before accessing student data", async () => {
    const anonymous = createWorkspaceHandlers({ requireSession: async () => { throw new DashboardError("AUTH_REQUIRED", "Sign in.", 401); }, store: unavailable });
    expect((await anonymous.putProfile(request(JSON.stringify(value)))).status).toBe(401);
    const tpo = createWorkspaceHandlers({ requireSession: async () => ({ ...student, role: "tpo" as const }), store: unavailable });
    expect((await tpo.getProfile()).status).toBe(403);
    expect((await tpo.postApplication(request("{}"))).status).toBe(403);
  });

  it("rejects cross-origin, missing-origin, unsupported content type and malformed or oversized JSON before database access", async () => {
    const handlers = createWorkspaceHandlers({ requireSession: async () => student, store: unavailable });
    expect((await handlers.putProfile(request(JSON.stringify(value), { origin: "https://evil.example" }))).status).toBe(403);
    expect((await handlers.putProfile(request(JSON.stringify(value), { origin: "null" }))).status).toBe(403);
    const missingOrigin = new Request("https://placement.example/api/workspace/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    expect((await handlers.putProfile(missingOrigin)).status).toBe(403);
    expect((await handlers.putProfile(request(JSON.stringify(value), { "content-type": "text/plain" }))).status).toBe(415);
    expect((await handlers.putProfile(request("{"))).status).toBe(400);
    expect((await handlers.putProfile(request("x".repeat(256 * 1024 + 1)))).status).toBe(413);
    expect((await handlers.putProfile(request(JSON.stringify({ ...value, role: "tpo" })))).status).toBe(400);
  });

  it("does not leak raw database failures in responses", async () => {
    const handlers = createWorkspaceHandlers({ requireSession: async () => student, store: () => { throw new Error("postgres://password@private-database.internal:5432"); } });
    const response = await handlers.putProfile(request(JSON.stringify(value)));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/password|postgres:|private-database/);
  });
});
