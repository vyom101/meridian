import { expect, it } from "vitest";
import { buildCohortRoster, cohortCsv, needsNudge, sortCohort } from "../src/lib/dashboard/cohort";
import type { DashboardApplication, DashboardStudent } from "../src/lib/dashboard/types";

// Test-only fixtures: fictional students and companies.
const now = new Date("2030-03-01T00:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const student = (id: string, fullName: string, cgpa: number | null = null): DashboardStudent => ({ id, fullName, collegeName: "Example College", graduationYear: 2031, cgpa, skills: ["Python", "SQL"], githubUsername: null, projects: [], education: [], experience: [], certificates: [] });
const application = (studentId: string, stage: DashboardApplication["stage"], updatedAt: string | null): DashboardApplication => ({ id: `${studentId}-${stage}-${updatedAt}`, studentId, studentName: "", collegeName: "Example College", jobId: null, jobTitle: "Analyst", companyId: null, companyName: "Example Labs", channel: "direct_off_campus", appliedVia: null, stage, location: null, workPolicy: null, updatedAt, reason: null, cv: null });

const students = [student("a", "Asha", 8.4), student("b", "Ben", 7.1), student("c", "Chitra", 9.2), student("d", "Dev"), student("e", "Esha", 6.9), student("f", "Farah")];
const applications = [
  application("a", "offer_received", daysAgo(2)), application("a", "rejected", daysAgo(20)),
  application("b", "applied", daysAgo(30)),
  application("c", "interview_scheduled", daysAgo(3)), application("c", "saved", daysAgo(40)),
  application("e", "saved", daysAgo(5)),
  application("f", "rejected", daysAgo(10)),
];
const roster = buildCohortRoster(students, applications, now);
const byName = Object.fromEntries(roster.map((row) => [row.fullName, row]));

it("gives each sharing student a status, their furthest stage and last activity", () => {
  expect(byName.Asha).toMatchObject({ status: "offer", furthestStage: "offer_received", applications: 2, offers: 1, lastActivity: daysAgo(2) });
  expect(byName.Ben).toMatchObject({ status: "quiet", furthestStage: "applied" });
  expect(byName.Chitra).toMatchObject({ status: "active", furthestStage: "interview_scheduled", interviews: 1, applications: 1, saved: 1 });
  expect(byName.Dev).toMatchObject({ status: "none", furthestStage: null, applications: 0, lastActivity: null });
  expect(byName.Esha).toMatchObject({ status: "saved_only", furthestStage: "saved", applications: 0, saved: 1 });
  expect(byName.Farah).toMatchObject({ status: "not_selected", furthestStage: "rejected" });
});

it("flags the students a placement officer should check on", () => {
  expect(roster.filter((row) => needsNudge(row.status)).map((row) => row.fullName)).toEqual(["Ben", "Dev", "Esha", "Farah"]);
});

it("sorts by longest without activity, CGPA or applications", () => {
  expect(sortCohort(roster, "activity").map((row) => row.fullName).slice(0, 2)).toEqual(["Dev", "Ben"]);
  expect(sortCohort(roster, "cgpa").map((row) => row.fullName)).toEqual(["Chitra", "Asha", "Ben", "Esha", "Dev", "Farah"]);
  expect(sortCohort(roster, "applications")[0].fullName).toBe("Asha");
});

it("exports a spreadsheet-safe CSV", () => {
  const csv = cohortCsv([{ ...byName.Asha, fullName: '=HYPERLINK("x")', skills: ["C, C++", "SQL"] }]);
  const [header, line] = csv.trim().split("\r\n");
  expect(header).toBe('"Student","Graduation year","CGPA","Applications","Saved roles","Furthest stage","Interviews","Offers","Last activity","Status","Skills"');
  expect(line).toBe(`"'=HYPERLINK(""x"")","2031","8.40","2","0","Offer","0","1","${daysAgo(2).slice(0, 10)}","Offer received","C, C++; SQL"`);
});

it("doesn't call a student quiet when their application dates were never recorded", () => {
  const [row] = buildCohortRoster([student("g", "Gita")], [application("g", "applied", null)], now);
  expect(row).toMatchObject({ status: "active", lastActivity: null });
});
