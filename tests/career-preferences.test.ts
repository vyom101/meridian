import { describe, expect, it } from "vitest";
import { applyPreferencePatch, careerPreferencesSchema, describePreferences, emptyPreferences, isPreferenceStatement, type PreferencePatch } from "../src/lib/preferences/schema";
import { assessJob, setAsideSummary } from "../src/lib/preferences/evaluate";
import { createDashboardCommandService, previewPreferencePatch, type DashboardCommandModel } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { buildDashboardDigest } from "../src/lib/dashboard/digest";
import type { DashboardJob, DashboardSnapshot } from "../src/lib/dashboard/types";
import type { JobMatch } from "../src/lib/matching/types";

const prefs = careerPreferencesSchema.parse({ locations: ["Bengaluru"], workPolicies: ["remote", "hybrid"], roles: ["Backend"], avoidKeywords: ["sales", "service bond"], avoidCompanies: ["Globex"] });
const match = (patch: Partial<JobMatch> = {}): JobMatch => ({ level: "entry_level", fitScore: 80, eligibility: "meets_checked", checks: [], matchedSkills: [{ skill: "Node.js", sources: [] }, { skill: "SQL", sources: [] }], missingSkills: [], warnings: [], ...patch });
const job = (patch: Partial<DashboardJob> = {}): DashboardJob => ({ id: "j1", title: "Backend Developer", companyId: "c1", companyName: "Acme", domain: null, location: "Bengaluru", workPolicy: "hybrid", channel: "direct_off_campus", keywords: [], description: "Build APIs in Node.js.", isOpen: true, match: match(), ...patch });
const emptyPatch: PreferencePatch = { add_locations: [], remove_locations: [], work_policies: null, add_roles: [], remove_roles: [], add_avoid_keywords: [], remove_avoid_keywords: [], add_avoid_companies: [], remove_avoid_companies: [] };

describe("preference rules", () => {
  it("keeps a role that meets the preferences and says why", () => {
    expect(assessJob(job(), prefs)).toEqual({ setAside: [], fits: ["Hybrid, as you asked", "In Bengaluru, as you asked", "Backend work, as you asked"], openQuestions: [], label: "strong_fit" });
  });

  it("sets a role aside for each dealbreaker it crosses, naming the reason", () => {
    const result = assessJob(job({ title: "Sales Engineer", companyName: "Globex", location: "Pune", workPolicy: "onsite", description: "A 2-year service bond applies." }), prefs);
    expect(result.setAside).toEqual([
      "Title mentions “sales”, one of your dealbreakers",
      "Description mentions “service bond”, one of your dealbreakers",
      "Globex is on your not-interested list",
      "On-site; you asked for remote or hybrid",
      "Based in Pune, outside Bengaluru",
    ]);
  });

  it("matches whole words only, so 'sales' does not catch 'wholesale'", () => {
    expect(assessJob(job({ description: "Wholesale payments platform." }), prefs).setAside).toEqual([]);
  });

  it("lists what still needs checking instead of guessing", () => {
    const result = assessJob(job({ location: null, workPolicy: null, match: match({ missingSkills: ["Docker", "Kafka"], level: "unknown", checks: [{ criterion: "experience", status: "unknown", requirement: "", quote: "Some experience preferred", mandatory: false, evidence: "" }] }) }), prefs);
    expect(result.setAside).toEqual([]);
    expect(result.openQuestions).toEqual([
      "Work style isn’t stated; you asked for remote or hybrid",
      "Location isn’t stated; you prefer Bengaluru",
      "No saved evidence yet for Docker, Kafka",
      "Experience requirement needs checking: “Some experience preferred”",
    ]);
  });

  it("does not require a city for a remote role", () => {
    expect(assessJob(job({ location: "Pune", workPolicy: "remote" }), prefs).setAside).toEqual([]);
  });

  it("labels thin evidence as a stretch", () => {
    expect(assessJob(job({ match: match({ matchedSkills: [{ skill: "SQL", sources: [] }], missingSkills: ["Go", "Kafka"] }) }), prefs).label).toBe("stretch");
  });

  it("summarises what was set aside", () => {
    expect(setAsideSummary([["Title mentions “sales”, one of your dealbreakers"], ["Description mentions “sales”, one of your dealbreakers"], ["On-site; you asked for remote"]])).toBe("2 mention “sales”, 1 on-site");
  });

  it("applies a change, de-duplicating and removing case-insensitively", () => {
    const next = applyPreferencePatch(prefs, { ...emptyPatch, add_locations: ["bengaluru", "Pune"], remove_avoid_keywords: ["SALES"], work_policies: ["remote"] });
    expect(next).toMatchObject({ locations: ["bengaluru", "Pune"], workPolicies: ["remote"], avoidKeywords: ["service bond"] });
    expect(describePreferences(next)).toContain("Work style: Remote");
  });
});

describe("telling the assistant what you want", () => {
  it.each(["I only want remote roles in Bengaluru", "I don't want sales jobs", "My dealbreakers are service bonds", "From now on, no night shifts", "I'm fine with Pune too"])("recognises %j as a preference", (text) => {
    expect(isPreferenceStatement(text)).toBe(true);
  });
  it.each(["only hybrid", "Show roles in Mumbai", "Do I want remote roles?", "Find alumni in Bengaluru"])("leaves %j to the normal assistant", (text) => {
    expect(isPreferenceStatement(text)).toBe(false);
  });

  it("reads common phrasing in the preview without a model", () => {
    expect(previewPreferencePatch("I only want remote or hybrid roles in Bengaluru, no sales roles")).toMatchObject({ work_policies: ["remote", "hybrid"], add_locations: ["Bengaluru"], add_avoid_keywords: ["sales"] });
  });

  it("previews preferences without saving them", async () => {
    const service = createDashboardCommandService({ load: async () => demoSnapshot("student") });
    const result = await service.run({ role: "student", text: "I only want remote roles, no sales roles" });
    expect(result.kind).toBe("preferences");
    expect(result.message).toContain("Preview only");
    expect(result.items.map((item) => item.title)).toEqual(["Work style", "Dealbreakers"]);
  });

  it("saves the model's structured change to the student's own preferences", async () => {
    const saved: unknown[] = [];
    const model: DashboardCommandModel = { async parseIntent() { throw new Error("not used"); }, async extractPreferences(text, current) { expect(current).toEqual(emptyPreferences()); return { ...emptyPatch, add_avoid_keywords: ["sales"], work_policies: ["remote"] }; } };
    const snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const service = createDashboardCommandService({ load: async () => snapshot, model, savePreferences: async (id, value) => { saved.push({ id, value }); return value; } });
    const result = await service.run({ role: "student", text: "I don't want sales roles, only remote" });
    expect(saved).toEqual([{ id: snapshot.viewer.id, value: { ...emptyPreferences(), avoidKeywords: ["sales"], workPolicies: ["remote"] } }]);
    expect(result.message).toMatch(/^Saved\./);
  });

  it("is only for students", async () => {
    const service = createDashboardCommandService({ load: async () => demoSnapshot("tpo") });
    const result = await service.run({ role: "tpo", text: "I don't want sales roles" });
    expect(result.kind).not.toBe("preferences");
  });
});

describe("morning matches", () => {
  const snapshot = (jobs: DashboardJob[], preferences = prefs): DashboardSnapshot => ({ ...demoSnapshot("student"), mode: "live", applications: [], contacts: [], activity: [], jobs, preferences });
  it("offers at most three roles, best label first, each with a reason and the first thing to check", () => {
    const jobs = [
      job({ id: "stretch", title: "Backend Intern", match: match({ matchedSkills: [{ skill: "SQL", sources: [] }], missingSkills: ["Go", "Kafka"] }) }),
      job({ id: "strong", title: "Backend Developer" }),
      job({ id: "fit", title: "API Developer", workPolicy: null, match: match({ fitScore: 60 }) }),
      job({ id: "fit2", title: "Platform Developer", match: match({ fitScore: 65 }) }),
      job({ id: "sales", title: "Sales Engineer" }),
    ];
    const items = buildDashboardDigest(snapshot(jobs), [], new Date("2026-11-19T01:00:00Z")).items;
    const roles = items.filter((item) => item.kind === "role");
    expect(roles.map((item) => item.jobId)).toEqual(["strong", "fit2", "fit"]);
    expect(roles[0].title).toBe("Strong fit · Backend Developer");
    expect(roles[2].detail).toContain("Check: Work style isn’t stated");
    expect(items.find((item) => item.kind === "set_aside")).toMatchObject({ title: "Set aside 1 role that crosses your dealbreakers", href: "#opportunities" });
  });

  it("says so honestly when nothing fits today", () => {
    const items = buildDashboardDigest(snapshot([job({ title: "Sales Lead" })]), [], new Date()).items;
    expect(items.map((item) => item.title)).toEqual(["No roles fit your preferences today", "Set aside 1 role that crosses your dealbreakers"]);
  });
});
