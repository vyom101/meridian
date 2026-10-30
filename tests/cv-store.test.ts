import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createResumeStore } from "../src/lib/agents/cv-generator/store";
import { profile, repositories, studentId } from "./fixtures/resume";

describe("PostgreSQL resume tools", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createResumeStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createResumeStore(db);
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, contacts_and_alumni, jobs, applications, "college_company_Outreach" CASCADE');
    await pg.query("INSERT INTO users (id, role, full_name, email, college_name, github_username, static_profile_json, gmail_oauth_refresh_token) VALUES ($1, 'student', 'Example', 'student@example.com', 'Example College', 'student', $2, 'never-return-this-token')", [studentId, JSON.stringify(profile)]);
  });
  afterAll(async () => { await pg?.close(); });

  it("reads only the student's minimal source fields and excludes tokens", async () => {
    expect(await store.readStudent(studentId)).toEqual({ id: studentId, githubUsername: "student", staticProfile: profile, cachedRepositories: null });
    await pg.query("UPDATE users SET role = 'tpo' WHERE id = $1", [studentId]);
    expect(await store.readStudent(studentId)).toBeNull();
  });
  it("persists validated GitHub evidence in the existing JSONB cache", async () => {
    await store.cacheGithubRepositories(studentId, "student", repositories);
    const { rows } = await pg.query<{ repos: unknown }>("SELECT github_cached_repos_json AS repos FROM users WHERE id = $1", [studentId]);
    expect(rows[0].repos).toEqual(repositories);
    expect(await store.readStudent(studentId)).toMatchObject({ cachedRepositories: repositories });
  });
  it("keeps private profiles and cache writes separated when two students use the same GitHub username", async () => {
    const otherId = "10000000-0000-4000-8000-000000000002";
    const otherProfile = { ...profile, skills: ["Python"] };
    await pg.query("INSERT INTO users (id,role,full_name,email,college_name,github_username,static_profile_json) VALUES ($1,'student','Other student','other@example.com','Other College','student',$2)", [otherId, JSON.stringify(otherProfile)]);
    await store.cacheGithubRepositories(studentId, "student", repositories);
    expect(await store.readStudent(studentId)).toMatchObject({ id: studentId, staticProfile: profile, cachedRepositories: repositories });
    expect(await store.readStudent(otherId)).toMatchObject({ id: otherId, staticProfile: otherProfile, cachedRepositories: null });
    await pg.query("UPDATE users SET static_profile_json=$1 WHERE id=$2", [JSON.stringify({ ...otherProfile, skills: ["Java"] }), otherId]);
    expect(await store.readStudent(studentId)).toMatchObject({ staticProfile: profile });
  });
  it("rejects a cache update after the GitHub username or role changes", async () => {
    await pg.query("UPDATE users SET github_username = 'other' WHERE id = $1", [studentId]);
    await expect(store.cacheGithubRepositories(studentId, "student", repositories)).rejects.toMatchObject({ code: "PROFILE_CHANGED" });
    const { rows } = await pg.query<{ repos: unknown }>("SELECT github_cached_repos_json AS repos FROM users WHERE id = $1", [studentId]);
    expect(rows[0].repos).toBeNull();
    await pg.query("UPDATE users SET github_username = 'student', role = 'tpo' WHERE id = $1", [studentId]);
    await expect(store.cacheGithubRepositories(studentId, "student", repositories)).rejects.toMatchObject({ code: "PROFILE_CHANGED" });
  });
});
