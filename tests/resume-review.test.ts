import { describe, expect, it } from "vitest";
import { reviewResumeDraft } from "../src/lib/resumes/review";
import { profile, repositories, target, validModelResume } from "./fixtures/resume";

const context = { targetRole: target.target_role, jobDescription: "Build with React, TypeScript, Docker, and Kubernetes.", profile, repositories };
function draft() { return validModelResume(); }

describe("student-authored resume review", () => {
  it("accepts ordinary prose and derives keyword coverage independently of supplied scores", () => {
    const value = draft(); value.ats_match_score = 100; value.matched_keywords = ["Kubernetes"];
    value.experience[0].bullets = ["Built a React application for 20 students."];
    const result = reviewResumeDraft(value, context);
    expect(result.canSave).toBe(true);
    expect(result.coverage).toEqual({ percent: 75, matchedKeywords: ["React", "TypeScript", "Docker"], missingKeywords: ["Kubernetes"], totalKeywords: 4 });
    expect(result.resume?.ats_match_score).toBe(75);
    expect(result.issues.some((issue) => issue.severity === "warning" && issue.path === "summary")).toBe(true);
  });
  it.each([
    ["employer", (value: ReturnType<typeof draft>) => { value.experience[0].company = "Invented Inc"; }, "experience.0"],
    ["degree", (value: ReturnType<typeof draft>) => { value.education[0].degree = "PhD"; }, "education.0"],
    ["certificate", (value: ReturnType<typeof draft>) => { value.certifications = [{ name: "AWS Pro", issuer: "AWS", issued_at: "2026" }] as never; }, "certifications.0"],
    ["project", (value: ReturnType<typeof draft>) => { value.selected_github_projects[0].url = "https://github.com/other/project"; }, "selected_github_projects.0"],
  ])("blocks fabricated %s identities with a field path", (_, edit, path) => {
    const value = draft(); edit(value);
    const result = reviewResumeDraft(value, context);
    expect(result.canSave).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ path, severity: "error", code: "unsupported_identity" }));
  });
  it("blocks unsupported technologies in skill fields and ordinary narratives", () => {
    const value = draft(); value.skills_categorized.tools.push("Kubernetes"); value.summary = "Built services with Kubernetes.";
    const result = reviewResumeDraft(value, context);
    expect(result.canSave).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ path: "summary", code: "unsupported_technology" }));
    expect(result.issues).toContainEqual(expect.objectContaining({ path: "skills_categorized.tools.1", code: "unsupported_technology" }));
  });
  it("checks numeric claims against the selected experience or repository rather than unrelated facts", () => {
    const value = draft(); value.experience[0].bullets = ["Served 28 students with React."]; value.selected_github_projects[0].bullets = ["Supported 900 users with React."];
    const result = reviewResumeDraft(value, context);
    expect(result.canSave).toBe(false);
    expect(result.issues.filter((issue) => issue.code === "unsupported_number").map((issue) => issue.path)).toEqual(["experience.0.bullets.0", "selected_github_projects.0.bullets.0"]);
  });
  it("rejects malformed drafts and keeps empty keyword coverage bounded", () => {
    expect(reviewResumeDraft({}, context).issues[0]?.severity).toBe("error");
    expect(reviewResumeDraft(draft(), { ...context, jobDescription: "Enjoy working together.", targetRole: "Graduate" }).coverage.percent).toBe(0);
  });
  it("permits excluding evidenced projects and experiences without inventing replacements", () => {
    const value = draft(); value.selected_github_projects = []; value.experience = [];
    expect(reviewResumeDraft(value, context).canSave).toBe(true);
  });
  it("does not let a duplicate project or experience masquerade as additional evidence", () => {
    const value = draft(); value.selected_github_projects.push(value.selected_github_projects[0]); value.experience.push(value.experience[0]);
    expect(reviewResumeDraft(value, context).issues.some((issue) => issue.code === "duplicate_entry")).toBe(true);
  });
  it.each(["Worked at Fable Labs.", "Earned a PhD from Unknown University.", "Certified in React."])("blocks identity claims smuggled into editable prose: %s", (summary) => {
    const value = draft(); value.summary = summary;
    expect(reviewResumeDraft(value, context).issues).toContainEqual(expect.objectContaining({ path: "summary", code: "unsupported_identity", severity: "error" }));
  });
  it("ignores browser score data even when its shape is invalid", () => {
    const value = { ...draft(), ats_match_score: "2000", matched_keywords: "all skills" };
    expect(reviewResumeDraft(value, context).resume?.ats_match_score).toBe(75);
  });
  it("does not support a multiplier merely because its number appears as a saved count", () => {
    const value = draft(); value.summary = "Scaled the application to 20 million students.";
    expect(reviewResumeDraft(value, context).issues).toContainEqual(expect.objectContaining({ path: "summary", code: "unsupported_number" }));
  });
  it("does not reuse dependency versions as quantities of completed work", () => {
    const value = draft(); value.selected_github_projects[0].bullets = ["Delivered 19 dashboards with React."];
    expect(reviewResumeDraft(value, context).issues).toContainEqual(expect.objectContaining({ path: "selected_github_projects.0.bullets.0", code: "unsupported_number" }));
  });
  it.each(["summary", "experience", "project"])("counts supported literal job keywords appearing only in exported %s prose", (section) => {
    const value = draft(); value.summary = "Student building applications.";
    value.skills_categorized = { languages: [], frameworks: [], databases: [], tools: [], other: [] };
    value.experience = []; value.selected_github_projects = [];
    if (section === "summary") value.summary = "Built applications with React.";
    if (section === "experience") value.experience = [{ ...profile.past_experience[0], bullets: ["Built applications with React."] }];
    if (section === "project") value.selected_github_projects = [{ name: repositories[0].name, url: repositories[0].html_url, technologies: [], bullets: ["Built applications with React."] }];
    const result = reviewResumeDraft(value, { ...context, jobDescription: "Develop React applications." });
    expect(result.canSave).toBe(true);
    expect(result.coverage).toEqual({ percent: 100, matchedKeywords: ["React"], missingKeywords: [], totalKeywords: 1 });
    expect(result.resume?.ats_match_score).toBe(100);
  });
  it("does not claim a literal keyword match from a canonical alias that is absent from the exported text", () => {
    const value = draft(); value.summary = "Student building applications."; value.experience = []; value.selected_github_projects = [];
    value.skills_categorized = { languages: [], frameworks: [], databases: ["pg"], tools: [], other: [] };
    const result = reviewResumeDraft(value, { ...context, jobDescription: "Develop PostgreSQL applications." });
    expect(result.canSave).toBe(true);
    expect(result.coverage).toEqual({ percent: 0, matchedKeywords: [], missingKeywords: ["PostgreSQL"], totalKeywords: 1 });
  });
});
