import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardError } from "../src/lib/dashboard/read-model";
import { createProfileImportHandler } from "../src/lib/profile-import/http";
import { createProfileImportService } from "../src/lib/profile-import/service";
import { cvText, importedCv, student } from "./fixtures/profile-import";

const request = (body: unknown, headers: Record<string, string> = {}) => new Request("https://placement.example/api/workspace/profile/import", { method: "POST", headers: { origin: "https://placement.example", "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
afterEach(() => vi.unstubAllEnvs());
describe("CV-import HTTP authorization and privacy", () => {
  it("requires sign-in and the student role before invoking extraction", async () => {
    const service = () => { throw new Error("Unexpected extraction"); };
    const anonymous = createProfileImportHandler({ requireSession: async () => { throw new DashboardError("AUTH_REQUIRED", "Sign in.", 401); }, service });
    expect((await anonymous(request({ text: cvText, consent: true }))).status).toBe(401);
    const tpo = createProfileImportHandler({ requireSession: async () => ({ ...student, role: "tpo" }), service });
    expect((await tpo(request({ text: cvText, consent: true }))).status).toBe(403);
  });
  it("rejects cross-origin, oversized and non-JSON requests without constructing a provider", async () => {
    const handler = createProfileImportHandler({ requireSession: async () => student, service: () => { throw new Error("Unexpected provider"); } });
    expect((await handler(request({}, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await handler(request({}, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await handler(request({}, { "content-type": "multipart/form-data" }))).status).toBe(415);
    expect((await handler(request({}, { "content-length": "300000" }))).status).toBe(413);
  });
  it("uses APP_URL behind a proxy and returns only an unsaved no-store draft", async () => {
    vi.stubEnv("APP_URL", "https://placement.example");
    const service = createProfileImportService({ model: { async extract() { return importedCv(); } }, reserve: async () => {} });
    const handler = createProfileImportHandler({ requireSession: async () => student, service: () => service });
    const req = new Request("http://internal:3000/api/workspace/profile/import", { method: "POST", headers: { origin: "https://placement.example", "content-type": "application/json" }, body: JSON.stringify({ text: cvText, consent: true }) });
    const response = await handler(req);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ draft: { githubUsername: "asha-rao" } });
  });
  it("keeps raw provider failures and uploaded text out of error responses", async () => {
    const service = createProfileImportService({ model: { async extract() { throw new Error(`secret-key ${cvText}`); } }, reserve: async () => {} });
    const handler = createProfileImportHandler({ requireSession: async () => student, service: () => service });
    const response = await handler(request({ text: cvText, consent: true }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/secret-key|Asha Rao|Acme Labs/);
  });
});
