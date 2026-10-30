import { SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { signDashboardSession, verifyDashboardSession } from "../src/lib/dashboard/session";

const secret = "a-test-secret-with-at-least-thirty-two-bytes-long";
const userId = "10000000-0000-4000-8000-000000000001";
const companyId = "20000000-0000-4000-8000-000000000001";

describe("trusted dashboard sessions", () => {
  it("treats only absent sessions as public preview", async () => {
    expect(await verifyDashboardSession(undefined, secret)).toBeNull();
    await expect(verifyDashboardSession("", secret)).rejects.toMatchObject({ code: "SESSION_INVALID" });
    await expect(verifyDashboardSession("malformed", secret)).rejects.toMatchObject({ code: "SESSION_INVALID" });
  });

  it("verifies subject and optional trusted company grant without a client role", async () => {
    const token = await signDashboardSession({ userId, companyId }, secret);
    expect(await verifyDashboardSession(token, secret)).toEqual({ userId, companyId });
    await expect(verifyDashboardSession(`${token.slice(0, -3)}xxx`, secret)).rejects.toMatchObject({ code: "SESSION_INVALID" });
    await expect(verifyDashboardSession(token, "a-different-secret-with-thirty-two-bytes")).rejects.toMatchObject({ code: "SESSION_INVALID" });
  });

  it.each([
    { iss: "another-app", aud: "placement-dashboard", sub: userId, exp: Math.floor(Date.now() / 1000) + 60 },
    { iss: "placement", aud: "another-app", sub: userId, exp: Math.floor(Date.now() / 1000) + 60 },
    { iss: "placement", aud: "placement-dashboard", sub: "not-a-uuid", exp: Math.floor(Date.now() / 1000) + 60 },
    { iss: "placement", aud: "placement-dashboard", sub: userId, exp: Math.floor(Date.now() / 1000) - 1 },
    { iss: "placement", aud: "placement-dashboard", sub: userId },
  ])("rejects an invalid signed claim set %#", async (claims) => {
    const token = await new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setIssuedAt().sign(new TextEncoder().encode(secret));
    await expect(verifyDashboardSession(token, secret)).rejects.toMatchObject({ code: "SESSION_INVALID" });
  });

  it("rejects short signing secrets and unverified identity inputs", async () => {
    await expect(signDashboardSession({ userId }, "short")).rejects.toMatchObject({ code: "SESSION_CONFIGURATION" });
    await expect(signDashboardSession({ userId: "not-a-uuid" }, secret)).rejects.toThrow();
  });
});
