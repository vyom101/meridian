import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createProfileImportUsageStore } from "../src/lib/profile-import/store";
import { student } from "./fixtures/profile-import";

const otherId = "10000000-0000-4000-8000-000000000002";
describe("persistent per-student CV-import budget", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createProfileImportUsageStore>;
  let now: Date;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createProfileImportUsageStore(db, { now: () => now });
  });
  beforeEach(async () => {
    await pg.exec("TRUNCATE users CASCADE");
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name) VALUES ($1,'student','Student','student@example.com','College'),($2,'student','Other','other@example.com','College')", [student.userId, otherId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES ($1),($2)", [student.userId, otherId]);
    now = new Date("2026-10-22T10:00:00Z");
  });
  afterAll(async () => { await pg?.close(); });
  it("allows one concurrent reservation, persists the cooldown, and isolates students", async () => {
    const results = await Promise.allSettled([store.reserve(student.userId), store.reserve(student.userId)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    await expect(store.reserve(student.userId)).rejects.toMatchObject({ status: 429 });
    await expect(store.reserve(otherId)).resolves.toBeUndefined();
    const result = await pg.query("SELECT attempts FROM app_runtime.profile_import_usage WHERE student_id=$1", [student.userId]);
    expect(result.rows).toEqual([{ attempts: 1 }]);
  });
  it("allows five attempts per hour and resets the window after an hour", async () => {
    for (let i = 0; i < 5; i++) { await store.reserve(student.userId); now = new Date(now.getTime() + 61_000); }
    await expect(store.reserve(student.userId)).rejects.toMatchObject({ status: 429 });
    now = new Date("2026-10-22T11:00:00Z");
    await expect(store.reserve(student.userId)).resolves.toBeUndefined();
  });
  it("rejects disabled and non-student accounts before granting a budget", async () => {
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [student.userId]);
    await expect(store.reserve(student.userId)).rejects.toMatchObject({ status: 403 });
    await pg.query("UPDATE users SET role='tpo' WHERE id=$1", [otherId]);
    await expect(store.reserve(otherId)).rejects.toMatchObject({ status: 403 });
  });
});
