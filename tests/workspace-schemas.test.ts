import { describe, expect, it } from "vitest";
import { applicationCreateSchema, applicationPatchSchema, profileWriteSchema } from "../src/lib/workspace/schemas";
import { profile } from "./fixtures/resume";

const validProfile = {
  fullName: "Student Example", collegeName: "Example College", graduationYear: 2027,
  cgpa: 10, githubUsername: "student", linkedinUrl: "https://www.linkedin.com/in/student-example",
  ...profile, collegeSharing: false,
};

describe("bounded student workspace inputs", () => {
  it("requires explicit college sharing and rejects account privilege fields", () => {
    expect(profileWriteSchema.parse({ profile: validProfile }).profile.cgpa).toBe(10);
    const missingConsent: Record<string, unknown> = { ...validProfile };
    delete missingConsent.collegeSharing;
    expect(profileWriteSchema.safeParse({ profile: missingConsent }).success).toBe(false);
    for (const injected of [{ role: "tpo" }, { email: "other@example.com" }, { userId: "other" }, { companyId: "other" }]) {
      expect(profileWriteSchema.safeParse({ profile: { ...validProfile, ...injected } }).success).toBe(false);
      expect(profileWriteSchema.safeParse({ profile: validProfile, ...injected }).success).toBe(false);
    }
  });

  it("bounds resume arrays and validates GitHub and LinkedIn profile links", () => {
    expect(profileWriteSchema.safeParse({ profile: { ...validProfile, skills: Array(151).fill("TypeScript") } }).success).toBe(false);
    expect(profileWriteSchema.safeParse({ profile: { ...validProfile, fullName: "x".repeat(201) } }).success).toBe(false);
    expect(profileWriteSchema.safeParse({ profile: { ...validProfile, githubUsername: "https://github.com/student" } }).success).toBe(false);
    for (const linkedinUrl of ["not a url", "javascript:alert(1)", "https://linkedin.com.evil.example/in/student", "https://www.linkedin.com/company/acme"]) {
      expect(profileWriteSchema.safeParse({ profile: { ...validProfile, linkedinUrl } }).success).toBe(false);
    }
    expect(profileWriteSchema.safeParse({ profile: { ...validProfile, cgpa: 10.01 } }).success).toBe(false);
  });

  it("requires an explicit saved or applied action and separates manual input from saved IDs", () => {
    const jobId = "30000000-0000-4000-8000-000000000001";
    expect(applicationCreateSchema.parse({ jobId, stage: "saved" })).toEqual({ jobId, stage: "saved" });
    expect(applicationCreateSchema.safeParse({ jobId }).success).toBe(false);
    expect(applicationCreateSchema.safeParse({ jobId, stage: "interview_scheduled" }).success).toBe(false);
    expect(applicationCreateSchema.safeParse({ jobId, stage: "applied", studentId: "another" }).success).toBe(false);
    expect(applicationCreateSchema.safeParse({ jobId, stage: "saved", title: "Developer" }).success).toBe(false);
    expect(applicationPatchSchema.parse({ stage: "offer_received", appliedVia: "cold_outreach" }).stage).toBe("offer_received");
  });

  it("rejects unsafe source URLs and malformed company domains without fetching them", () => {
    const manual = { companyName: "Acme", title: "Developer", description: "Build reliable TypeScript applications.", stage: "saved" };
    expect(applicationCreateSchema.parse({ ...manual, companyDomain: "ACME.EXAMPLE", sourceUrl: "https://careers.acme.example/job/1" })).toMatchObject({ companyDomain: "acme.example" });
    for (const sourceUrl of ["not a url", "javascript:alert(1)", "file:///etc/passwd", "http://localhost/job", "http://localhost./job", "http://127.0.0.1/job", "https://user:pass@acme.example/job"]) {
      expect(applicationCreateSchema.safeParse({ ...manual, sourceUrl }).success).toBe(false);
    }
    expect(applicationCreateSchema.safeParse({ ...manual, companyDomain: "https://acme.example" }).success).toBe(false);
    expect(applicationCreateSchema.safeParse({ ...manual, description: "x".repeat(30_001) }).success).toBe(false);
  });
});
