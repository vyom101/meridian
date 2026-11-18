import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { placementDatabase, placementIds as id } from "./fixtures/placement";
import { createPreferencesStore } from "../src/lib/preferences/store";
import { createPreferencesHandlers } from "../src/lib/preferences/http";

describe("saved career preferences", () => {
  let fixture: Awaited<ReturnType<typeof placementDatabase>>;
  let store: ReturnType<typeof createPreferencesStore>;
  beforeAll(async () => { fixture = await placementDatabase(); store = createPreferencesStore(fixture.db); });
  beforeEach(async () => fixture.reset());
  afterAll(async () => fixture?.pg.close());

  it("starts empty, saves, replaces and is removed with the student", async () => {
    expect(await store.read(id.student)).toEqual({ locations: [], workPolicies: [], roles: [], avoidKeywords: [], avoidCompanies: [] });
    await store.write(id.student, { locations: ["Pune"], workPolicies: ["remote", "remote"], roles: [], avoidKeywords: ["sales", "Sales"], avoidCompanies: [] });
    expect(await store.read(id.student)).toMatchObject({ locations: ["Pune"], workPolicies: ["remote"], avoidKeywords: ["Sales"] });
    await store.write(id.student, { locations: [], workPolicies: [], roles: ["Data"], avoidKeywords: [], avoidCompanies: [] });
    expect(await store.read(id.student)).toMatchObject({ locations: [], roles: ["Data"] });
    await fixture.pg.query("DELETE FROM applications WHERE student_id=$1", [id.student]);
    await fixture.pg.query("DELETE FROM users WHERE id=$1", [id.student]);
    expect((await fixture.pg.query("SELECT count(*)::int n FROM app_runtime.career_preferences")).rows).toEqual([{ n: 0 }]);
  });

  it("rejects malformed preferences", async () => {
    await expect(store.write(id.student, { locations: ["x".repeat(81)], workPolicies: [], roles: [], avoidKeywords: [], avoidCompanies: [] })).rejects.toThrow();
  });

  it("serves only students and only same-origin JSON writes", async () => {
    const appUrl = "https://placement.example";
    process.env.APP_URL = appUrl;
    const handlers = (role: "student" | "tpo") => createPreferencesHandlers({ requireSession: async () => ({ userId: id.student, role }), store: () => store });
    expect((await handlers("tpo").get()).status).toBe(403);
    const body = JSON.stringify({ preferences: { locations: ["Mumbai"], workPolicies: [], roles: [], avoidKeywords: [], avoidCompanies: [] } });
    expect((await handlers("student").put(new Request(`${appUrl}/api/workspace/preferences`, { method: "PUT", body, headers: { "content-type": "application/json", origin: "https://evil.example" } }))).status).toBe(403);
    const saved = await handlers("student").put(new Request(`${appUrl}/api/workspace/preferences`, { method: "PUT", body, headers: { "content-type": "application/json", origin: appUrl } }));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ preferences: { locations: ["Mumbai"] } });
  });
});
