import { describe, expect, it } from "vitest";
import { companyOwnsApplyHost } from "../src/lib/jobs/company-identity";

describe("company job source identity", () => {
  it("accepts only the saved employer host or its real subdomains", () => {
    expect(companyOwnsApplyHost("https://careers.acme.com/jobs", "acme.com")).toBe(true);
    expect(companyOwnsApplyHost("https://acme.com/jobs", "acme.com")).toBe(true);
    expect(companyOwnsApplyHost("https://evilacme.com/jobs", "acme.com")).toBe(false);
    expect(companyOwnsApplyHost("https://acme.com.evil.com/jobs", "acme.com")).toBe(false);
    expect(companyOwnsApplyHost("https://other.github.io/jobs", "github.io")).toBe(false);
    expect(companyOwnsApplyHost("https://other.com/jobs", "com")).toBe(false);
  });
});
