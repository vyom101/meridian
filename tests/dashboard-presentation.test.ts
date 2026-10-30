import { describe, expect, it } from "vitest";
import { applicationCounts, filterApplications, filterStudents, stageDistribution } from "../src/lib/dashboard/presentation";
import type { ApplicationStage, DashboardApplication, DashboardStudent } from "../src/lib/dashboard/types";

const application = (id: string, stage: ApplicationStage | null, channel: DashboardApplication["channel"] = "direct_off_campus"): DashboardApplication => ({
  id, stage, channel, studentId: "student", studentName: "Aarav Mehta", collegeName: "Harbour", jobId: "job", jobTitle: "Frontend Engineer", companyId: "company", companyName: "Aurora Labs", appliedVia: "direct_portal", location: "Mumbai", workPolicy: "hybrid", updatedAt: null, reason: null, cv: null,
});
const student = (name: string, cgpa: number | null, skills: string[], projects = false): DashboardStudent => ({
  id: name, fullName: name, collegeName: "Harbour", graduationYear: 2027, cgpa, skills, githubUsername: null, projects: projects ? [{ name: "queue", url: "https://github.com/example/queue", description: "Queue app", technologies: ["React"], commits: 2 }] : [], education: [], experience: [], certificates: [],
});
describe("dashboard record presentation", () => {
  it("counts saved, in-progress, terminal, and unset stages without inventing progress", () => {
    const rows = [application("1", "saved"), application("2", "applied"), application("3", "interview_scheduled"), application("4", "offer_received"), application("5", "rejected"), application("6", null)];
    expect(applicationCounts(rows)).toEqual({ total: 6, saved: 1, active: 2, assessments: 0, interviews: 1, offers: 1, rejected: 1 });
    expect(stageDistribution(rows).reduce((sum, row) => sum + row.count, 0)).toBe(5);
    expect(stageDistribution([]).every((row) => row.count === 0)).toBe(true);
  });
  it("combines text, channel and exact stage filters", () => {
    const rows = [application("direct", "interview_scheduled"), application("campus", "applied", "on_campus_tpo")];
    expect(filterApplications(rows, { query: " AARAV aurora ", stage: "interview_scheduled", channel: "direct_off_campus" }).map((row) => row.id)).toEqual(["direct"]);
    expect(filterApplications(rows, { query: "", stage: "applied", channel: "direct_off_campus" })).toEqual([]);
    expect(filterApplications(rows, { query: "no match", stage: "all", channel: "all" })).toEqual([]);
  });
  it("keeps unknown CGPA visible unless a grade threshold is requested", () => {
    const rows = [student("Aarav", 8.6, ["React", "TypeScript"], true), student("Mira", null, ["Python"])];
    expect(filterStudents(rows, { query: "", minCgpa: 0, projectsOnly: false })).toHaveLength(2);
    expect(filterStudents(rows, { query: "React TypeScript", minCgpa: 8, projectsOnly: true }).map((row) => row.fullName)).toEqual(["Aarav"]);
    expect(filterStudents(rows, { query: "", minCgpa: 9, projectsOnly: false })).toEqual([]);
  });
});
