import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../src/lib/dashboard/demo";

describe("fictional dashboard previews", () => {
  it("keeps a student to their own profile and applications without inventing timestamps", () => {
    const data = demoSnapshot("student");
    expect(data.mode).toBe("demo");
    expect(data.viewer.fullName).toBe("Aarav Mehta");
    expect(data.students.map((student) => student.fullName)).toEqual(["Aarav Mehta"]);
    expect(data.applications.map((application) => application.jobTitle)).toEqual(["Full Stack Developer", "Frontend Engineer"]);
    expect(data.applications.every((application) => application.updatedAt === null)).toBe(true);
    expect(data.applications[0].cv?.summary).toContain("Fictional sample");
    expect(JSON.stringify(data)).not.toMatch(/gmailOauthRefreshToken|staticProfileJson|@students.example/);
  });

  it("limits the TPO to their saved college and removes other students' private CVs", () => {
    const data = demoSnapshot("tpo");
    expect(data.students.map((student) => student.fullName)).toEqual(["Aarav Mehta", "Mira Nair"]);
    expect(data.applications).toHaveLength(4);
    expect(data.outreach).toHaveLength(3);
    expect(data.applications.every((application) => application.cv === null)).toBe(true);
    expect(data.students.every((student) => student.experience.length === 0)).toBe(true);
    expect(data.outreach.every((row) => row.collegeName === data.viewer.collegeName)).toBe(true);
  });

  it("only shows applicants to the signed sample company, not unrelated classmates", () => {
    const data = demoSnapshot("company");
    expect(data.viewer.companyId).toBe("20000000-0000-4000-8000-000000000001");
    expect(data.students.map((student) => student.fullName)).toEqual(["Aarav Mehta"]);
    expect(data.jobs.map((job) => job.title)).toEqual(["Full Stack Developer", "Frontend Engineer"]);
    expect(data.applications).toHaveLength(1);
    expect(data.outreach).toHaveLength(1);
    expect(data.applications.every((application) => application.cv === null)).toBe(true);
  });

  it("returns independent snapshots so one preview request cannot mutate another", () => {
    demoSnapshot("student").students[0].skills.push("invented technology");
    expect(demoSnapshot("student").students[0].skills).not.toContain("invented technology");
  });
});
