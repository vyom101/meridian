import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardError } from "../src/lib/dashboard/read-model";
import { createCampusHandlers } from "../src/lib/campus/http";

const tpo = { userId: "13000000-0000-4000-8000-000000000001", role: "tpo" as const };
const body = { companyId: "23000000-0000-4000-8000-000000000001", primaryContactId: null, notes: "Recorded a real introduction." };
const unavailable = () => { throw new Error("Unexpected database access"); };
function request(headers: Record<string, string> = {}, value: unknown = body, url = "https://placement.example/api/campus/outreach") {
  return new Request(url, { method: "POST", headers: { origin: "https://placement.example", "content-type": "application/json", ...headers }, body: JSON.stringify(value) });
}
afterEach(() => vi.unstubAllEnvs());

describe("campus HTTP boundary", () => {
  it("requires a real session and blocks disallowed roles before reading bodies", async () => {
    const anonymous = createCampusHandlers({ requireSession: async () => { throw new DashboardError("AUTH_REQUIRED", "Sign in.", 401); }, store: unavailable });
    expect((await anonymous.getWorkspace()).status).toBe(401);
    const student = createCampusHandlers({ requireSession: async () => ({ ...tpo, role: "student" }), store: unavailable });
    expect((await student.postDrive(request())).status).toBe(403);
    expect((await student.postOutreach(request())).status).toBe(403);
    expect((await student.patchOutreach(request(), body.companyId)).status).toBe(403);
  });

  it("uses trusted APP_URL behind a proxy and rejects forged, missing and cross-site origins", async () => {
    vi.stubEnv("APP_URL", "https://placement.example");
    const save = vi.fn(async () => ({ outreachId: "saved" }));
    const handlers = createCampusHandlers({ requireSession: async () => tpo, store: () => ({ createOutreach: save }) as never });
    expect((await handlers.postOutreach(request({}, body, "http://internal:3000/api/campus/outreach"))).status).toBe(200);
    expect(save).toHaveBeenCalledWith(tpo, body);
    expect((await handlers.postOutreach(request({ origin: "https://evil.example", "x-forwarded-host": "placement.example" }))).status).toBe(403);
    expect((await handlers.postOutreach(request({ origin: "null" }))).status).toBe(403);
    expect((await handlers.postOutreach(request({ "sec-fetch-site": "cross-site" }))).status).toBe(403);
    const missingOrigin = new Request("https://placement.example/api/campus/outreach", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await handlers.postOutreach(missingOrigin)).status).toBe(403);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("rejects client tenant fields and unsafe payloads and never returns raw storage failures", async () => {
    const handlers = createCampusHandlers({ requireSession: async () => tpo, store: unavailable });
    expect((await handlers.postOutreach(request({}, { ...body, collegeName: "Another College" }))).status).toBe(400);
    expect((await handlers.postOutreach(request({ "content-type": "text/plain" }))).status).toBe(415);
    const leaked = createCampusHandlers({ requireSession: async () => tpo, store: () => { throw new Error("postgres://password@private-db.internal"); } });
    const response = await leaked.postOutreach(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/postgres|password|private-db/);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
