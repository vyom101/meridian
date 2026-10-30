import { describe, expect, it } from "vitest";
import { rankJobs } from "../src/lib/matching/engine";
import type { StudentMatchEvidence } from "../src/lib/matching/types";
import { profile, repositories } from "./fixtures/resume";

const evidence: StudentMatchEvidence = { graduationYear: 2027, profile, repositories };
const job = (id: string, title: string, description = "Build React and Python applications.") => ({ id, title, description, keywords: ["React", "Python"], marker: id });
const match = (description: string, value = evidence) => rankJobs([job("one", "Developer", description)], value, { level: "all", showIneligible: true })[0].match;

describe("student job ranking", () => {
  it("defaults to student-friendly roles without admitting senior titles or required experience above two years", () => {
    const jobs = [job("senior", "Senior Developer"), job("experienced", "Developer", "Requires 3+ years of experience."), job("intern", "Engineering Intern"), job("junior", "Junior Developer"), job("unknown", "Developer")];
    expect(rankJobs(jobs, evidence).map((entry) => entry.id).sort()).toEqual(["intern", "junior", "unknown"]);
    expect(rankJobs(jobs, evidence, { level: "internship" }).map((entry) => entry.id)).toEqual(["intern"]);
    expect(rankJobs(jobs, evidence, { level: "entry_level" }).map((entry) => entry.id)).toEqual(["junior"]);
    expect(rankJobs(jobs, evidence, { level: "all", showIneligible: true })).toHaveLength(5);
  });
  it("retains unknowns but excludes explicitly unmet requirements unless requested", () => {
    const value = { ...evidence, profile: { ...profile, past_experience: [] } };
    const jobs = [job("required", "Developer", "Minimum 1 year of experience required."), job("unknown", "Developer")];
    expect(rankJobs(jobs, value).map((entry) => entry.id)).toEqual(["unknown"]);
    expect(rankJobs(jobs, value, { showIneligible: true }).find((entry) => entry.id === "required")?.match.eligibility).toBe("does_not_meet");
    expect(match("Build useful tools.").eligibility).toBe("needs_review");
  });
  it("unions overlapping employment months and keeps original JD quotations", () => {
    const value = { ...evidence, profile: { ...profile, past_experience: [
      { ...profile.past_experience[0], start_date: "2025-01", end_date: "2025-08" },
      { ...profile.past_experience[0], start_date: "2025-05", end_date: "2025-12" },
    ] } };
    const result = match("Minimum 2 years of experience required.", value);
    expect(result.checks[0]).toMatchObject({ criterion: "experience", status: "unmet", quote: "Minimum 2 years of experience required." });
    expect(result.checks[0].evidence).toContain("12");
    expect(match("Minimum 1 year of experience required.", value).eligibility).toBe("meets_checked");
  });
  it("does not convert ambiguous, missing, future or reversed dates into rejection or experience", () => {
    for (const [start_date, end_date] of [["2025", "2026"], ["2025-01", null], ["2028-01", "2028-06"], ["2025-10", "2025-01"], ["2025-02-30", "2025-10-01"]]) {
      const value = { ...evidence, profile: { ...profile, past_experience: [{ ...profile.past_experience[0], start_date: start_date!, end_date }] } };
      expect(match("Minimum 1 year of experience required.", value).checks[0].status).toBe("unknown");
    }
    expect(match("Minimum 1 year of experience required.", { ...evidence, profile: null }).checks[0].status).toBe("unknown");
  });
  it("never treats preferred experience as mandatory or classifies it as an experienced role", () => {
    const result = match("3 years of experience preferred.");
    expect(result.level).toBe("unknown");
    expect(result.checks[0]).toMatchObject({ mandatory: false, status: "unmet" });
    expect(result.eligibility).toBe("needs_review");
    expect(rankJobs([job("preferred", "Developer", "3 years of experience preferred.")], evidence)).toHaveLength(1);
  });
  it("preserves preferred section context and resets it at required qualifications", () => {
    const preferred = match("Preferred qualifications:\n3 years of experience.\nRequired qualifications:\nGraduating in 2027.");
    expect(preferred.level).toBe("unknown");
    expect(preferred.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ criterion: "experience", mandatory: false }),
      expect.objectContaining({ criterion: "graduation", mandatory: true, status: "met" }),
    ]));
    expect(preferred.eligibility).toBe("meets_checked");
  });
  it("does not promote upper-bound or alternative experience statements to minimum requirements", () => {
    for (const description of ["Up to 4 years of experience.", "3 years of experience or a relevant degree."]) {
      const result = match(description);
      expect(result.level).toBe("unknown");
      expect(result.eligibility).toBe("needs_review");
      expect(result.checks).toEqual([]);
    }
  });
  it("keeps ambiguous graduation inequalities reviewable and expands explicit range alternatives", () => {
    expect(match("Graduation year 2027 or later.").eligibility).toBe("needs_review");
    expect(match("Batch of 2025-2027 or 2029.", { ...evidence, graduationYear: 2026 }).checks[0].status).toBe("met");
    expect(match("Batch of 2025-2027 or 2029.", { ...evidence, graduationYear: 2028 }).checks[0].status).toBe("unmet");
    expect(match("Graduating between 2025 and 2027.", { ...evidence, graduationYear: 2026 }).checks[0].status).toBe("met");
  });
  it("recognizes explicitly required experience ranges written with to", () => {
    const result = match("Requires 3 to 5 years of experience.");
    expect(result.level).toBe("experienced");
    expect(result.checks[0]).toMatchObject({ mandatory: true, status: "unmet", requirement: "At least 36 months of experience" });
  });
  it("checks only explicit graduation years, ranges and alternatives", () => {
    expect(match("Graduating in 2026 or 2027.").checks[0].status).toBe("met");
    expect(match("Batch of 2025-2027 only.").checks[0].status).toBe("met");
    expect(match("2026 graduates only.").eligibility).toBe("does_not_meet");
    expect(match("Graduation year: 2027.", { ...evidence, graduationYear: null }).eligibility).toBe("needs_review");
    expect(match("Founded in 2026. Applications close in 2027.").checks).toEqual([]);
    expect(match("Graduates welcome.").checks).toEqual([]);
    expect(match("Graduating in 2027 or 2029.").checks[0].status).toBe("met");
    expect(match("Graduating in 2027 or 2029.", { ...evidence, graduationYear: 2028 }).checks[0].status).toBe("unmet");
  });
  it("distinguishes declared profile skills and real repository links without treating README claims as code proof", () => {
    const result = match("Build React, Docker, Python and AWS applications.");
    expect(result.matchedSkills.find((entry) => entry.skill === "React")?.sources).toContainEqual({ kind: "profile", label: "Saved profile", url: null });
    expect(result.matchedSkills.find((entry) => entry.skill === "Docker")?.sources).toContainEqual({ kind: "github", label: "queue", url: "https://github.com/student/queue" });
    expect(result.missingSkills).toEqual(expect.arrayContaining(["Python", "AWS"]));
    const untrusted = { ...evidence, repositories: [{ ...repositories[0], languages: [], dependency_frameworks: [], readme_content: "Expert Python AWS", html_url: "https://evil.org/owner/repo" }] };
    expect(match("Python required.", untrusted).matchedSkills).toEqual([]);
  });
  it("ranks stronger skill evidence first, preserves extra job fields and never mutates input", () => {
    const jobs = [job("missing", "Developer", "Python applications."), job("fit", "Developer", "React applications.")];
    const original = structuredClone(jobs);
    const result = rankJobs(jobs, evidence);
    expect(result.map((entry) => entry.marker)).toEqual(["fit", "missing"]);
    expect(jobs).toEqual(original);
    expect(result[0].match.warnings.join(" ")).toMatch(/heuristic/i);
    expect(result[0].match.warnings.join(" ")).toMatch(/eligibility/i);
  });
});
