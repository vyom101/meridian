import { describe, expect, it } from "vitest";
import { adminEmails, invitationStatus, isAdminEmail } from "../src/lib/admin/invitations";
import { createAdminInvitationHandlers } from "../src/lib/admin/http";
import type { WorkspaceAccount } from "../src/lib/auth/types";

// Test-only fixtures: fictional accounts and example.test addresses.
const appUrl = "https://placement.example.test";
const env = { ADMIN_EMAILS: "Admin@Example.test, second@example.test" };
const account = (email: string): WorkspaceAccount => ({ userId: "00000000-0000-4000-8000-000000000001", role: "student", companyId: null, fullName: "Test Admin", email, collegeName: "Example College", profileComplete: true, collegeSharing: false });

function setup(email: string | null) {
  const created: unknown[] = [], cancelled: string[] = [];
  const handlers = createAdminInvitationHandlers({
    readAccount: async () => (email ? account(email) : null), appUrl: () => appUrl, env,
    store: () => ({
      list: async () => [], searchCompanies: async () => [{ id: "c1", name: "Example Labs", domain: "examplelabs.test" }],
      create: async (input: unknown) => { created.push(input); return { token: "t".repeat(43), expiresAt: new Date("2030-01-01T00:00:00Z") }; },
      cancel: async (id: string) => { cancelled.push(id); return id === "00000000-0000-4000-8000-000000000009"; },
    }),
  });
  return { handlers, created, cancelled };
}
const post = (body: unknown, origin = appUrl) => new Request(`${appUrl}/api/admin/invitations`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("admin invitations", () => {
  it("reads admins from ADMIN_EMAILS, case-insensitively", () => {
    expect([...adminEmails(env)]).toEqual(["admin@example.test", "second@example.test"]);
    expect(isAdminEmail("ADMIN@example.test", env)).toBe(true);
    expect(isAdminEmail("student@example.test", env)).toBe(false);
    expect(isAdminEmail("admin@example.test", {})).toBe(false);
  });
  it("labels invitations as waiting, accepted or expired", () => {
    const now = new Date("2030-01-01T00:00:00Z");
    expect(invitationStatus({ consumedAt: null, expiresAt: new Date("2030-01-02") }, now)).toBe("pending");
    expect(invitationStatus({ consumedAt: new Date("2029-12-31"), expiresAt: new Date("2029-12-30") }, now)).toBe("accepted");
    expect(invitationStatus({ consumedAt: null, expiresAt: new Date("2029-12-31") }, now)).toBe("expired");
  });
  it("lets only a signed-in admin create an invitation, and returns a one-time sign-in link", async () => {
    const signedOut = setup(null), student = setup("student@example.test"), admin = setup("admin@example.test");
    const body = { email: "officer@example.test", role: "tpo", collegeName: "Example College", expiresInHours: 72 };
    expect((await signedOut.handlers.POST(post(body))).status).toBe(401);
    expect((await student.handlers.POST(post(body))).status).toBe(403);
    expect(student.created).toEqual([]);
    const response = await admin.handlers.POST(post(body));
    expect(response.status).toBe(201);
    expect((await response.json()).link).toBe(`${appUrl}/signin?invite=${"t".repeat(43)}`);
    expect(admin.created).toEqual([{ ...body, companyId: undefined }]);
  });
  it("refuses requests from another site and company invitations without a company", async () => {
    const admin = setup("admin@example.test");
    expect((await admin.handlers.POST(post({ email: "a@example.test", role: "tpo", collegeName: "X" }, "https://evil.example.test"))).status).toBe(403);
    expect((await admin.handlers.POST(post({ email: "rep@example.test", role: "company", collegeName: "Example College" }))).status).toBe(400);
    expect(admin.created).toEqual([]);
  });
  it("cancels only a waiting invitation and keeps the company search admin-only", async () => {
    const admin = setup("admin@example.test"), student = setup("student@example.test");
    const remove = (id: string) => new Request(`${appUrl}/api/admin/invitations?id=${id}`, { method: "DELETE", headers: { origin: appUrl } });
    expect((await admin.handlers.DELETE(remove("00000000-0000-4000-8000-000000000009"))).status).toBe(200);
    expect((await admin.handlers.DELETE(remove("00000000-0000-4000-8000-000000000008"))).status).toBe(409);
    expect((await student.handlers.GET(new Request(`${appUrl}/api/admin/invitations?company=Example`))).status).toBe(403);
    expect((await (await admin.handlers.GET(new Request(`${appUrl}/api/admin/invitations?company=Example`))).json()).companies).toHaveLength(1);
  });
});
