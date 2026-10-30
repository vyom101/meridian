import { describe, expect, it, afterEach, vi } from "vitest";
import { DashboardError } from "../src/lib/dashboard/read-model";
import { createBrowserCaptureHandlers } from "../src/lib/browser-capture/http";
import { captureRequestSchema, canonicalCaptureUrl } from "../src/lib/browser-capture/schemas";

const extensionOrigin = `chrome-extension://${"a".repeat(32)}`;
const student = { userId: "10000000-0000-4000-8000-000000000001", role: "student" as const };
const valid = { captureId: "20000000-0000-4000-8000-000000000001", sourceUrl: "https://jobs.lever.co/acme/123", companyName: "Acme", title: "Engineer", reviewed: true, confirmation: "manual" };
const request = (origin: string | null, body: unknown = {}, headers: Record<string, string> = {}) => new Request("https://placement.example/api/browser-capture/pairings", {
  method: "POST", headers: { ...(origin === null ? {} : { origin }), "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});

describe("browser capture input and HTTP boundaries", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each(["http://jobs.lever.co/acme/123", "https://127.0.0.1/a", "https://[::1]/a", "https://0x7f000001/a", "https://localhost/a", "https://hr.internal/a", "https://hr.local/a", "https://hr.lan/a", "https://user:secret@jobs.lever.co/a/1", "https://jobs.lever.co:444/a/1", "https://www.linkedin.com/jobs/1", "file:///job/1"])("rejects unsupported or private application URL %s", (sourceUrl) => {
    expect(captureRequestSchema.safeParse({ ...valid, sourceUrl }).success).toBe(false);
  });
  it("removes query/fragment credentials and canonicalizes ATS confirmation paths", () => {
    expect(canonicalCaptureUrl("https://jobs.lever.co/acme/123/thanks?token=secret#private")).toBe("https://jobs.lever.co/acme/123");
    expect(canonicalCaptureUrl("https://job-boards.greenhouse.io/acme/jobs/123?gh_src=tracking")).toBe("https://job-boards.greenhouse.io/acme/jobs/123");
    expect(canonicalCaptureUrl("https://jobs.ashbyhq.com/acme/123/application?email=private")).toBe("https://jobs.ashbyhq.com/acme/123");
  });
  it("requires review and explicit confirmation, rejects role/user/stage overrides and empty fabricated descriptions", () => {
    expect(captureRequestSchema.safeParse(valid).success).toBe(true);
    for (const extra of [{ reviewed: false }, { confirmation: undefined }, { studentId: student.userId }, { role: "tpo" }, { stage: "offer_received" }, { description: "Applied successfully" }]) {
      expect(captureRequestSchema.safeParse({ ...valid, ...extra }).success).toBe(false);
    }
  });
  it("requires authenticated student and exact configured app Origin for pairing/list/revoke", async () => {
    vi.stubEnv("APP_URL", "https://placement.example");
    const unavailable = () => { throw new Error("Unexpected store access"); };
    const handlers = createBrowserCaptureHandlers({ requireSession: async () => student, store: unavailable });
    for (const origin of [null, "null", "https://evil.example", "https://placement.example.evil.com"]) {
      expect((await handlers.createPairing(request(origin))).status).toBe(403);
      expect((await handlers.listDevices(request(origin))).status).toBe(403);
      expect((await handlers.revokeDevice(request(origin), student.userId)).status).toBe(403);
    }
    const anonymous = createBrowserCaptureHandlers({ requireSession: async () => { throw new DashboardError("AUTH_REQUIRED", "Sign in.", 401); }, store: unavailable });
    expect((await anonymous.createPairing(request("https://placement.example"))).status).toBe(401);
    const tpo = createBrowserCaptureHandlers({ requireSession: async () => ({ ...student, role: "tpo" }), store: unavailable });
    expect((await tpo.listDevices(request("https://placement.example"))).status).toBe(403);
  });
  it("does not accept missing/website/extension-lookalike origins or cookie authentication at capture", async () => {
    const handlers = createBrowserCaptureHandlers({ requireSession: async () => student, store: () => { throw new Error("Unexpected store access"); } });
    for (const origin of [null, "https://placement.example", `${extensionOrigin}.evil.com`, "chrome-extension://bad"]) {
      const result = await handlers.capture(request(origin, valid, { authorization: `Bearer bcap_${"a".repeat(43)}` }));
      expect(result.status).toBe(403);
      expect(result.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect((await handlers.capture(request(extensionOrigin, valid, { cookie: "placement_session=not-a-capture-token" }))).status).toBe(401);
  });
  it("returns CORS only for a registered exact extension origin and allows only bounded JSON requests", async () => {
    const handlers = createBrowserCaptureHandlers({ requireSession: async () => student, store: () => ({ hasExtensionOrigin: async (origin: string) => origin === extensionOrigin }) as never });
    const preflight = (origin: string) => new Request("https://placement.example/api/browser-capture/capture", { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } });
    const response = await handlers.captureOptions(preflight(extensionOrigin));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(extensionOrigin);
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect((await handlers.captureOptions(preflight(`chrome-extension://${"b".repeat(32)}`))).status).toBe(403);
    const oversized = request(extensionOrigin, { text: "x".repeat(70_000) }, { authorization: `Bearer bcap_${"a".repeat(43)}` });
    expect((await handlers.capture(oversized)).status).toBe(413);
  });
});
