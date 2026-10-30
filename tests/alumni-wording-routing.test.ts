import { describe, expect, it } from "vitest";
import { createDashboardCommandService, parseDemoDashboardIntent } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { createScoutService } from "../src/lib/agents/scout/service";
import { createLangChainScoutModel } from "../src/lib/agents/scout/model";
import { isCombinedScoutQuery } from "../src/lib/agents/scout/combined-schemas";
import { hasAlumniRequest } from "../src/lib/agents/scout/college";
import { parseSimpleAlumniFilters } from "../src/lib/agents/scout/alumni-intent";
import { scriptedChat } from "./fixtures/chat";
import type { ScoutCard, ScoutFilters } from "../src/lib/agents/scout/schemas";

describe("alumni wording through dashboard and scoped Scout", () => {
  it.each(["alumnis", "alumni", "alumnus", "alumna", "alumnae", "alumini"])("routes 'find %s from my college in delhi' without candidate search or intent inference", async (noun) => {
    const snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const school = snapshot.viewer.collegeName;
    const card = (name: string, college: string, city: string): ScoutCard => ({ company_id: "acme", company_name: "Acme", company_location: "London", work_policy: null, headcount_range: null, contact_id: name, contact_name: name, title: "Software Engineer", is_alumni: true, alumni_college_name: college, person_location: city, action: { type: "linkedin", url: `https://www.linkedin.com/in/${name}` }, contact_provenance: [{ source_url: `https://www.linkedin.com/in/${name}`, quote: `${name} Software Engineer at Acme. Education: ${college}. Location: ${city}.` }] });
    const reads: ScoutFilters[] = [], transport = scriptedChat([]);
    const scout = createScoutService({ store: {
      async readActor(id) { return { id, role: "student", collegeName: school }; },
      async queryLake(filters) { reads.push(filters); return [card("own-delhi", school, "Delhi, India"), card("other-college", "Different College", "Delhi"), card("own-mumbai", school, "Mumbai")]; },
      async upsertDiscoveries() { throw Error("No new sources"); },
    }, model: createLangChainScoutModel(transport.factory, "deepseek"), discovery: { async search() { return []; } } });
    let dashboardCalls = 0, searchText = "";
    const dashboard = createDashboardCommandService({ load: async () => snapshot,
      model: { async parseIntent() { dashboardCalls++; return { ...parseDemoDashboardIntent("Show candidates", snapshot), action: "candidates" }; } },
      scout: async (id, text) => { expect(id).toBe(snapshot.viewer.id); searchText = text; return scout.run(id, text); },
    });
    const text = `find ${noun} from my college in delhi`;
    const result = await dashboard.run({ role: "student", text });
    expect(result.kind).toBe("contacts"); expect(result.title).toBe("Alumni from your college");
    expect(result.items.map((item) => item.title)).toEqual(["own-delhi"]);
    expect(searchText).toBe(text); expect(dashboardCalls).toBe(0); expect(transport.requests).toHaveLength(0);
    expect(reads).toHaveLength(2);
    expect(reads[0]).toMatchObject({ is_alumni: true, college_name: school, person_location: "delhi", company_location: null });
  });
  it("recognizes mixed discovery and college scope for the reported plural", () => {
    expect(hasAlumniRequest("find alumnis from my college in delhi")).toBe(true);
    expect(isCombinedScoutQuery("Find jobs at Microsoft and alumnis from my college in Delhi")).toBe(true);
  });
  it("retains candidate-search permissions for actual student/candidate requests", async () => {
    const snapshot = { ...demoSnapshot("student"), mode: "live" as const };
    const dashboard = createDashboardCommandService({ load: async () => snapshot, model: { async parseIntent() { return { ...parseDemoDashboardIntent("Find candidates", snapshot), action: "candidates" }; } } });
    await expect(dashboard.run({ role: "student", text: "Find candidates with React skills" })).rejects.toMatchObject({ code: "COMMAND_FORBIDDEN" });
  });
  it("preserves a literal employer name while recognizing the alumni noun", () => {
    expect(parseSimpleAlumniFilters("Find alumnis at Alumnis in Delhi")).toMatchObject({ company_name: "Alumnis", person_location: "Delhi" });
    expect(hasAlumniRequest("Find aluminum companies in Delhi")).toBe(false);
  });
  it.each(["alumni", "alumnis", "alumnus", "alumna", "alumnae", "alumini"])("retains seniority for senior %s in preview interpretation", (noun) => {
    expect(parseDemoDashboardIntent(`Find senior ${noun} from my college`, demoSnapshot("tpo"))).toMatchObject({ action: "contacts", alumniOnly: true, seniority: "vp_plus" });
  });
});
