import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseInvitationArguments } from "../src/lib/auth/invite-cli";

describe("administrator invitation command", () => {
  it("accepts only explicit privileged roles and required company grants", () => {
    expect(parseInvitationArguments(["--email", "Officer@Example.com", "--role", "tpo", "--college", "Actual College"])).toEqual({ email: "officer@example.com", role: "tpo", collegeName: "Actual College", expiresInHours: 24 });
    expect(parseInvitationArguments(["--email", "rep@example.com", "--role", "company", "--college", "Partner College", "--company-id", "20000000-0000-4000-8000-000000000001", "--hours", "48"])).toMatchObject({ role: "company", companyId: "20000000-0000-4000-8000-000000000001", expiresInHours: 48 });
    for (const args of [["--email", "student@example.com", "--role", "student", "--college", "College"], ["--email", "rep@example.com", "--role", "company", "--college", "College"], ["--email", "officer@example.com", "--role", "tpo", "--college", "College", "--hours", "999"], ["--email", "officer@example.com", "--role", "tpo", "--college", "College", "--admin"]]) expect(() => parseInvitationArguments(args)).toThrow();
  });
  it("validates the real command without connecting when configuration is missing", () => {
    const directory = mkdtempSync(join(tmpdir(), "placement-invite-"));
    try {
      const result = spawnSync(process.execPath, [resolve("node_modules/tsx/dist/cli.mjs"), resolve("scripts/invite.ts"), "--email", "officer@example.com", "--role", "tpo", "--college", "Actual College"], { cwd: directory, env: { ...process.env, DATABASE_URL: "", APP_URL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", DASHBOARD_SESSION_SECRET: "" }, encoding: "utf8", timeout: 20_000 });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Invitation failed");
      expect(result.stderr).toContain("DATABASE_URL");
      expect(result.stderr).not.toContain("SyntaxError");
    } finally { rmdirSync(directory); }
  });
  it("shows administrator usage without requiring credentials or a database", () => {
    const directory = mkdtempSync(join(tmpdir(), "placement-invite-help-"));
    try {
      const result = spawnSync(process.execPath, [resolve("node_modules/tsx/dist/cli.mjs"), resolve("scripts/invite.ts"), "--help"], { cwd: directory, env: { ...process.env, DATABASE_URL: "", APP_URL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", DASHBOARD_SESSION_SECRET: "" }, encoding: "utf8", timeout: 20_000 });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("--company-id");
      expect(result.stdout).toContain("--email");
      expect(result.stderr).toBe("");
    } finally { rmdirSync(directory); }
  });
});
