import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ db: undefined as unknown, actor: { userId: "10000000-0000-4000-8000-000000000001", role: "student" } }));
vi.mock("../src/lib/auth/server", () => ({ requireWorkspaceSession: async () => state.actor }));
vi.mock("../src/db/client", () => ({ getDb: () => state.db }));
import * as schema from "../src/db/schema";
import { matchingHandlers, personalizeJobsForAccount } from "../src/lib/matching/server";
import { profile, repositories } from "./fixtures/resume";

const owner = "10000000-0000-4000-8000-000000000001", other = "10000000-0000-4000-8000-000000000002";
const jobs = [{ title: "Engineering Intern", description: "React and Docker applications for 2027 graduates." }];

describe("saved account-bound matching", () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    state.db = db;
  });
  beforeEach(async () => {
    state.actor = { userId: owner, role: "student" };
    await pg.exec("TRUNCATE users CASCADE");
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name,graduation_year,github_username,static_profile_json,github_cached_repos_json) VALUES ($1,'student','Owner','owner@example.com','College',2027,'student',$3,$4), ($2,'student','Other','other@example.com','College',2026,'other',null,null)", [owner, other, JSON.stringify(profile), JSON.stringify(repositories)]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id,google_subject) VALUES ($1,'owner-subject'),($2,'other-subject')", [owner, other]);
  });
  afterAll(async () => { await pg?.close(); });
  it("ranks using the current student's saved profile and repository evidence", async () => {
    const result = await personalizeJobsForAccount(owner, jobs);
    expect(result[0].match.eligibility).toBe("meets_checked");
    expect(result[0].match.matchedSkills.find((entry) => entry.skill === "Docker")?.sources).toContainEqual({ kind: "github", label: "queue", url: "https://github.com/student/queue" });
  });
  it("loads stale Jooble cards through the real saved-match catalog integration", async () => {
    const company = "20000000-0000-4000-8000-000000000077";
    const job = "40000000-0000-4000-8000-000000000077";
    await pg.query("INSERT INTO companies(id,name) VALUES($1,'Public employer')", [company]);
    await pg.query("INSERT INTO jobs(id,company_id,title,jd_raw_text) VALUES($1,$2,'Engineering Intern','Build React apps')", [job, company]);
    await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url,last_verified_at) VALUES($1,'jooble','query','stale-match','https://in.jooble.org/jdp/777','https://in.jooble.org/jdp/777',now()-interval '25 hours')", [job]);
    const response = await matchingHandlers.get(new Request("https://placement.example.org/api/jobs/matches"));
    expect(response.status).toBe(200);
    expect((await response.json()).jobs).toContainEqual(expect.objectContaining({ id: job, source: "Jooble", isOpen: false, needsRecheck: true }));
  });
  it("refuses forged identity and non-student actors", async () => {
    await expect(personalizeJobsForAccount(other, jobs)).rejects.toMatchObject({ status: 403 });
    state.actor.role = "tpo";
    await expect(personalizeJobsForAccount(owner, jobs)).rejects.toMatchObject({ status: 403 });
  });
  it("rechecks disabled access, role and deleted grants rather than trusting a stale actor", async () => {
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [owner]);
    await expect(personalizeJobsForAccount(owner, jobs)).rejects.toMatchObject({ status: 403 });
    await pg.query("UPDATE app_runtime.account_access SET disabled=false WHERE user_id=$1", [owner]);
    await pg.query("UPDATE users SET role='tpo' WHERE id=$1", [owner]);
    await expect(personalizeJobsForAccount(owner, jobs)).rejects.toMatchObject({ status: 403 });
    await pg.query("UPDATE users SET role='student' WHERE id=$1", [owner]);
    await pg.query("DELETE FROM app_runtime.account_access WHERE user_id=$1", [owner]);
    const response = await matchingHandlers.get(new Request("https://placement.example.org/api/jobs/matches"));
    expect(response.status).toBe(403);
  });
  it("does not invent evidence from malformed caches or another GitHub account", async () => {
    await pg.query("UPDATE users SET github_username='other',static_profile_json=null WHERE id=$1", [owner]);
    const result = await personalizeJobsForAccount(owner, jobs);
    expect(result[0].match.matchedSkills).toEqual([]);
    await pg.query("UPDATE users SET github_cached_repos_json=$2 WHERE id=$1", [owner, JSON.stringify([{ malicious: "bad" }])]);
    expect((await personalizeJobsForAccount(owner, jobs))[0].match.matchedSkills).toEqual([]);
  });
});
