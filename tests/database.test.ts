import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

describe("Section 2 PostgreSQL migrations", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    await migrate(drizzle(pg), { migrationsFolder: "drizzle" });
  });

  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, contacts_and_alumni, jobs, applications, "college_company_Outreach" CASCADE');
  });

  afterAll(async () => { await pg?.close(); });

  it("creates exactly the six specified public tables", async () => {
    const result = await pg.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    expect(result.rows.map((row) => row.tablename)).toEqual([
      "applications", "college_company_Outreach", "companies",
      "contacts_and_alumni", "jobs", "users",
    ]);
  });

  it("allows sparse profiles and generates a user ID and timestamp", async () => {
    const { rows } = await pg.query<{ id: string; role: null; cgpa: null; created_at: Date }>(
      "INSERT INTO users (full_name, email, college_name) VALUES ('Example', 'sparse@example.com', 'Example College') RETURNING id, role, cgpa, created_at",
    );
    expect(rows[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(rows[0].role).toBeNull();
    expect(rows[0].cgpa).toBeNull();
    expect(rows[0].created_at).toBeInstanceOf(Date);
  });

  it("rejects duplicate user emails and unknown roles", async () => {
    await pg.exec("INSERT INTO users (full_name, email, college_name, role) VALUES ('A', 'same@example.com', 'College', 'student')");
    await expect(pg.exec("INSERT INTO users (full_name, email, college_name) VALUES ('B', 'same@example.com', 'College')")).rejects.toMatchObject({ code: "23505" });
    await expect(pg.exec("INSERT INTO users (full_name, email, college_name, role) VALUES ('C', 'invalid@example.com', 'College', 'admin')")).rejects.toMatchObject({ code: "22P02" });
  });

  it("deduplicates companies by domain and contacts by mandatory LinkedIn URL", async () => {
    await pg.query("INSERT INTO companies (id, name, domain) VALUES ($1, 'Demo', 'same.example')", [randomUUID()]);
    await expect(pg.query("INSERT INTO companies (id, name, domain) VALUES ($1, 'Duplicate', 'same.example')", [randomUUID()])).rejects.toMatchObject({ code: "23505" });
    await pg.query("INSERT INTO contacts_and_alumni (id, full_name, job_title, linkedin_url) VALUES ($1, 'Demo', 'VP', 'https://www.linkedin.com/in/placement-demo-contract')", [randomUUID()]);
    await expect(pg.query("INSERT INTO contacts_and_alumni (id, full_name, job_title, linkedin_url) VALUES ($1, 'Duplicate', 'VP', 'https://www.linkedin.com/in/placement-demo-contract')", [randomUUID()])).rejects.toMatchObject({ code: "23505" });
    await expect(pg.query("INSERT INTO contacts_and_alumni (id, full_name, job_title) VALUES ($1, 'No channel', 'VP')", [randomUUID()])).rejects.toMatchObject({ code: "23502" });
    const { rows } = await pg.query<{ email: null; is_alumni: boolean }>("SELECT email, is_alumni FROM contacts_and_alumni");
    expect(rows).toEqual([{ email: null, is_alumni: false }]);
  });

  it("accepts unknown company work policy but rejects it on a job", async () => {
    await pg.query("INSERT INTO companies (id, name, work_policy) VALUES ($1, 'Unknown policy', 'unknown')", [randomUUID()]);
    await expect(pg.query("INSERT INTO jobs (id, title, jd_raw_text, work_policy) VALUES ($1, 'Role', 'Description', 'unknown')", [randomUUID()])).rejects.toMatchObject({ code: "22P02" });
  });

  it("enforces foreign keys and cascades company deletion to contacts", async () => {
    const companyId = randomUUID();
    await expect(pg.query("INSERT INTO jobs (id, company_id, title, jd_raw_text) VALUES ($1, $2, 'Role', 'Description')", [randomUUID(), companyId])).rejects.toMatchObject({ code: "23503" });
    await pg.query("INSERT INTO companies (id, name) VALUES ($1, 'Disposable demo')", [companyId]);
    await pg.query("INSERT INTO contacts_and_alumni (id, company_id, full_name, job_title, linkedin_url) VALUES ($1, $2, 'Demo', 'Recruiter', 'https://www.linkedin.com/in/placement-demo-cascade')", [randomUUID(), companyId]);
    await pg.query("DELETE FROM companies WHERE id = $1", [companyId]);
    const { rows } = await pg.query("SELECT id FROM contacts_and_alumni");
    expect(rows).toEqual([]);
  });

  it("stores real 1536-dimensional vectors and rejects the wrong dimensions", async () => {
    const vectorValue = `[1,${Array(1535).fill(0).join(",")}]`;
    await pg.query("INSERT INTO users (full_name, email, college_name, profile_embedding) VALUES ('Vector', 'vector@example.com', 'College', $1::vector)", [vectorValue]);
    await pg.query("INSERT INTO jobs (id, title, jd_raw_text, jd_embedding) VALUES ($1, 'Vector role', 'Description', $2::vector)", [randomUUID(), vectorValue]);
    const { rows } = await pg.query<{ dimensions: number }>("SELECT vector_dims(profile_embedding) AS dimensions FROM users");
    expect(rows).toEqual([{ dimensions: 1536 }]);
    await expect(pg.query("UPDATE users SET profile_embedding = '[1,2,3]'::vector")).rejects.toThrow(/1536 dimensions/);
    await expect(pg.query("UPDATE jobs SET jd_embedding = '[1,2,3]'::vector")).rejects.toThrow(/1536 dimensions/);
  });

  it("stores the full 10-point CGPA used by real students", async () => {
    await pg.exec("INSERT INTO users (full_name, email, college_name, cgpa) VALUES ('Numeric', 'numeric@example.com', 'College', 9.99)");
    await pg.exec("UPDATE users SET cgpa = 10.00");
    const { rows } = await pg.query<{ cgpa: string }>("SELECT cgpa FROM users WHERE email = 'numeric@example.com'");
    expect(Number(rows[0].cgpa)).toBe(10);
  });

  it("can reapply the migration journal without recreating objects", async () => {
    await expect(migrate(drizzle(pg), { migrationsFolder: "drizzle" })).resolves.toBeUndefined();
  });
});
