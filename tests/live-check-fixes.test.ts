import { describe, expect, it } from "vitest";
import { extractRequirements } from "../src/lib/matching/requirements";
import { queryDashboardSnapshot } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { emptyPreferences } from "../src/lib/preferences/schema";

// Test-only fixtures: fictional roles.
describe("fixes from the live check", () => {
  it("treats PhD and postdoc roles as beyond a student's level", () => {
    expect(extractRequirements({ title: "Software Engineering PhD Intern, Summer 2027", description: "Research role." }).level).toBe("experienced");
    expect(extractRequirements({ title: "Postdoctoral Researcher", description: "" }).level).toBe("experienced");
    expect(extractRequirements({ title: "Software Engineering Intern", description: "" }).level).toBe("internship");
  });

  it("sets saved roles aside by the student's dealbreakers when answering questions about saved jobs", () => {
    const base = demoSnapshot("student");
    const sales = { ...base.jobs[0], id: "sales-role", title: "Account Executive, Sales", description: "Own the sales pipeline.", workPolicy: "hybrid", isOpen: true, match: undefined };
    const engineering = { ...base.jobs[0], id: "engineering-role", title: "Backend Engineer", description: "Build APIs.", workPolicy: "hybrid", isOpen: true, match: undefined };
    const snapshot = { ...base, jobs: [sales, engineering], preferences: { ...emptyPreferences(), avoidKeywords: ["sales"] } };
    const intent = { action: "opportunities" as const, jobQuery: null, stage: null, outreachStage: null, channel: null, location: null, workPolicy: "hybrid" as const, terms: [], companyName: null, headcountRange: null, alumniOnly: false, myCollegeOnly: false, seniority: null, minCgpa: null, verifiedCodeOnly: false };
    expect(queryDashboardSnapshot(snapshot, intent).items.map((item) => item.id)).toEqual(["engineering-role"]);
    expect(queryDashboardSnapshot({ ...snapshot, preferences: undefined }, intent).items.map((item) => item.id)).toEqual(["sales-role", "engineering-role"]);
  });
});
