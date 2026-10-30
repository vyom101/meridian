import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { seedDatabase } from "../src/db/seed";

describe("repeatable fictional seed", () => {
  let pg: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, contacts_and_alumni, jobs, applications, "college_company_Outreach" CASCADE');
  });
  afterAll(async () => { await pg?.close(); });

  async function counts() {
    const { rows } = await pg.query(
      `SELECT (SELECT count(*)::int FROM users) AS users,
       (SELECT count(*)::int FROM companies) AS companies,
       (SELECT count(*)::int FROM contacts_and_alumni) AS contacts,
       (SELECT count(*)::int FROM jobs) AS jobs,
       (SELECT count(*)::int FROM applications) AS applications,
       (SELECT count(*)::int FROM "college_company_Outreach") AS outreach`,
    );
    return rows[0];
  }

  it("populates all six tables and is safe to run twice", async () => {
    await seedDatabase(db);
    await seedDatabase(db);
    expect(await counts()).toEqual({ users: 7, companies: 3, contacts: 4, jobs: 6, applications: 6, outreach: 5 });
    const stages = await pg.query<{ stage: string }>("SELECT DISTINCT stage FROM applications ORDER BY stage");
    expect(stages.rows.map((row) => row.stage)).toEqual(["saved", "applied", "oa_received", "interview_scheduled", "offer_received", "rejected"]);
  });

  it("resolves existing natural keys to their actual IDs without overwriting data", async () => {
    const studentId = randomUUID();
    const companyId = randomUUID();
    const contactId = randomUUID();
    await pg.query("INSERT INTO users (id, full_name, email, college_name, role) VALUES ($1, 'Edited student', 'aarav@students.example', 'Harbour Institute of Technology', 'student')", [studentId]);
    await pg.query("INSERT INTO companies (id, name, domain) VALUES ($1, 'Edited company', 'aurora-labs.example')", [companyId]);
    await pg.query("INSERT INTO contacts_and_alumni (id, company_id, full_name, job_title, linkedin_url) VALUES ($1, $2, 'Edited contact', 'VP Engineering', 'https://www.linkedin.com/in/placement-demo-nikhil-menon')", [contactId, companyId]);
    await seedDatabase(db);
    expect(await counts()).toEqual({ users: 7, companies: 3, contacts: 4, jobs: 6, applications: 6, outreach: 5 });
    const { rows } = await pg.query<{ name: string; student_id: string; company_id: string; primary_contact_id: string }>(
      `SELECT u.full_name AS name, a.student_id, j.company_id, o.primary_contact_id
       FROM applications a JOIN users u ON u.id = a.student_id
       JOIN jobs j ON j.id = a.job_id
       JOIN "college_company_Outreach" o ON o.company_id = j.company_id
       WHERE u.email = 'aarav@students.example' AND j.title = 'Full Stack Developer'
       AND o.college_name = 'Harbour Institute of Technology'`,
    );
    expect(rows).toEqual([{ name: "Edited student", student_id: studentId, company_id: companyId, primary_contact_id: contactId }]);
    const contact = await pg.query<{ full_name: string }>("SELECT full_name FROM contacts_and_alumni WHERE id = $1", [contactId]);
    expect(contact.rows[0].full_name).toBe("Edited contact");
  });

  it("preserves edited application stages and never seeds credentials or artificial embeddings", async () => {
    await seedDatabase(db);
    await pg.exec("UPDATE applications SET stage = 'rejected', last_stage_update_reason = 'Edited by student'");
    await seedDatabase(db);
    const applications = await pg.query<{ stage: string; reason: string }>("SELECT DISTINCT stage, last_stage_update_reason AS reason FROM applications");
    expect(applications.rows).toEqual([{ stage: "rejected", reason: "Edited by student" }]);
    const { rows } = await pg.query<{ count: number }>("SELECT count(*)::int AS count FROM users WHERE gmail_oauth_refresh_token IS NOT NULL OR profile_embedding IS NOT NULL");
    expect(rows[0].count).toBe(0);
  });

  it("preserves edited natural keys on reserved fixture IDs when rerun", async () => {
    await seedDatabase(db);
    await pg.exec("UPDATE users SET email = 'edited-student@example.com' WHERE id = '10000000-0000-4000-8000-000000000001'");
    await pg.exec("UPDATE companies SET domain = 'edited-company.example' WHERE id = '20000000-0000-4000-8000-000000000001'");
    await pg.exec("UPDATE contacts_and_alumni SET linkedin_url = 'https://www.linkedin.com/in/placement-demo-edited' WHERE id = '30000000-0000-4000-8000-000000000001'");
    await seedDatabase(db);
    expect(await counts()).toEqual({ users: 7, companies: 3, contacts: 4, jobs: 6, applications: 6, outreach: 5 });
    const { rows } = await pg.query<{ email: string; domain: string; linkedin_url: string }>(
      `SELECT u.email, c.domain, p.linkedin_url FROM applications a
       JOIN users u ON u.id = a.student_id JOIN jobs j ON j.id = a.job_id
       JOIN companies c ON c.id = j.company_id JOIN contacts_and_alumni p ON p.company_id = c.id
       WHERE a.id = '50000000-0000-4000-8000-000000000001'
       AND p.id = '30000000-0000-4000-8000-000000000001'`,
    );
    expect(rows).toEqual([{ email: "edited-student@example.com", domain: "edited-company.example", linkedin_url: "https://www.linkedin.com/in/placement-demo-edited" }]);
  });

  it("rolls back every insert if a later insert fails", async () => {
    // A real PostgreSQL trigger injects a late failure after the first three
    // entity groups. The seed must roll back those earlier inserts as well.
    await pg.exec("CREATE FUNCTION reject_demo_jobs() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test seed failure'; END $$; CREATE TRIGGER reject_demo_jobs BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION reject_demo_jobs();");
    try {
      await expect(seedDatabase(db)).rejects.toThrow();
      expect(await counts()).toEqual({ users: 0, companies: 0, contacts: 0, jobs: 0, applications: 0, outreach: 0 });
    } finally {
      await pg.exec("DROP TRIGGER reject_demo_jobs ON jobs; DROP FUNCTION reject_demo_jobs();");
    }
  });

  it("supports nested application-to-company reads through Drizzle relations", async () => {
    await seedDatabase(db);
    const application = await db.query.applications.findFirst({
      where: (application, { eq }) => eq(application.id, "50000000-0000-4000-8000-000000000001"),
      with: { student: true, job: { with: { company: true } } },
    });
    expect(application?.student?.fullName).toBe("Aarav Mehta");
    expect(application?.job?.company?.domain).toBe("aurora-labs.example");
  });
});
