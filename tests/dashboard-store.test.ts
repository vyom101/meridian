import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { seedDatabase } from "../src/db/seed";
import { createDashboardStore } from "../src/lib/dashboard/store";
import { createCampusStore } from "../src/lib/campus/store";

const aarav = "10000000-0000-4000-8000-000000000001";
const mira = "10000000-0000-4000-8000-000000000002";
const tpo = "10000000-0000-4000-8000-000000000004";
const rep = "10000000-0000-4000-8000-000000000006";
const aurora = "20000000-0000-4000-8000-000000000001";

describe("role-scoped dashboard SQL", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createDashboardStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createDashboardStore(db);
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, contacts_and_alumni, jobs, applications, "college_company_Outreach" CASCADE');
    await seedDatabase(drizzle(pg, { schema }));
    await pg.exec("INSERT INTO app_runtime.job_sources (job_id, provider, board, external_id, source_url, apply_url) SELECT id, 'ashby', 'fixture', id::text, 'https://careers.example/jobs/' || id, 'https://careers.example/jobs/' || id FROM jobs");
    await pg.query("INSERT INTO app_runtime.account_access (user_id, college_sharing) VALUES ($1, true), ($2, true)", [aarav, mira]);
    await pg.query("UPDATE users SET gmail_oauth_refresh_token = 'secret-token' WHERE id = $1", [aarav]);
    await pg.query("INSERT INTO agent_runtime.gmail_receipts (student_id, message_id, thread_id, received_at, outcome, notification) VALUES ($1, 'own-message', 'own-thread', now(), 'updated', 'Your assessment invitation arrived.'), ($2, 'private-message', 'private-thread', now(), 'updated', 'Private notification for Mira.')", [aarav, mira]);
  });
  afterAll(async () => { await pg?.close(); });

  it("loads only the student's applications, profile, saved CV and inbox notifications", async () => {
    const data = await store.load({ userId: aarav }, "student");
    expect(data.mode).toBe("live");
    expect(data.students.map((student) => student.fullName)).toEqual(["Aarav Mehta"]);
    expect(data.applications.map((application) => application.stage).sort()).toEqual(["interview_scheduled", "saved"]);
    expect(data.applications.find((application) => application.stage === "saved")?.cv?.target_role).toBe("Full Stack Developer");
    expect(data.activity.some((event) => event.detail === "Your assessment invitation arrived.")).toBe(true);
    expect(JSON.stringify(data)).not.toMatch(/secret-token|Private notification for Mira|private-thread|gmailOauthRefreshToken|@students.example/);
  });

  it("invalidates placement reports on every fresh server read, including drive-only changes", async () => {
    const first = await store.load({ userId: tpo }, "tpo");
    const next = await store.load({ userId: tpo }, "tpo");
    expect(first.revision).toEqual(expect.any(String));
    expect(next.revision).not.toBe(first.revision);
    expect(next.applications).toEqual(first.applications);
    expect(next.outreach).toEqual(first.outreach);
  });

  it("binds TPO cohort and outreach to the college saved on the authenticated account", async () => {
    const data = await store.load({ userId: tpo }, "tpo");
    expect(data.students.map((student) => student.fullName).sort()).toEqual(["Aarav Mehta", "Mira Nair"]);
    expect(data.applications).toHaveLength(4);
    expect(data.outreach).toHaveLength(3);
    expect(data.applications.every((application) => application.cv === null && application.reason === null)).toBe(true);
    expect(data.students.every((student) => student.experience.length === 0)).toBe(true);
    expect(JSON.stringify(data)).not.toMatch(/Fictional sample CV|Private notification|assessment invitation arrived/);
  });

  it("explains personal job matches without hiding a student's historical senior application", async () => {
    const entryId = randomUUID();
    await pg.query("UPDATE users SET graduation_year = 2027, static_profile_json = jsonb_set(static_profile_json, '{skills}', '[\"React\"]'), github_cached_repos_json = '[]' WHERE id = $1", [aarav]);
    await pg.query("INSERT INTO jobs (id, company_id, title, jd_raw_text, extracted_ats_keywords) VALUES ($1, $2, 'Frontend Intern', 'React internship. Must graduate in 2027.', ARRAY['React'])", [entryId, aurora]);
    await pg.query("INSERT INTO app_runtime.job_sources (job_id, provider, board, external_id, source_url, apply_url) VALUES ($1, 'ashby', 'fixture', $2, 'https://careers.example/intern', 'https://careers.example/intern')", [entryId, entryId]);
    await pg.exec("UPDATE jobs SET title = 'Senior React Engineer', jd_raw_text = 'Requires 8 years of professional experience with React.' WHERE id = '40000000-0000-4000-8000-000000000001'");
    const own = await store.load({ userId: aarav }, "student");
    expect(own.jobs.find((job) => job.id === entryId)?.match).toMatchObject({ level: "internship", matchedSkills: [expect.objectContaining({ skill: "React", sources: [expect.objectContaining({ kind: "profile" })] })] });
    expect(own.jobs.find((job) => job.id === "40000000-0000-4000-8000-000000000001")?.match?.level).toBe("experienced");
    expect(own.applications.some((application) => application.jobId === "40000000-0000-4000-8000-000000000001")).toBe(true);
    const college = await store.load({ userId: tpo }, "tpo");
    expect(college.jobs.every((job) => job.match === undefined)).toBe(true);
  });

  it("shows company applicants only, excluding unconnected students in the representative's college", async () => {
    const data = await store.load({ userId: rep, companyId: aurora }, "company");
    expect(data.students.map((student) => student.fullName)).toEqual(["Aarav Mehta"]);
    expect(data.applications).toHaveLength(1);
    expect(data.jobs).toHaveLength(2);
    expect(data.outreach).toHaveLength(1);
    expect(data.outreach[0].tpoName).toBe("Kavita Rao");
    expect(data.applications.every((application) => application.cv === null)).toBe(true);
    expect(JSON.stringify(data)).not.toMatch(/Mira Nair|Dev Shah|sample CV/);
  });

  it("lists authorized campus roles before applications exist and preserves their employer-supplied JD", async () => {
    await pg.query("INSERT INTO app_runtime.account_access (user_id, company_id) VALUES ($1, null), ($2, $3)", [tpo, rep, aurora]);
    const campus = createCampusStore(drizzle(pg, { schema }));
    const details = { companyId: aurora, title: "Campus graduate developer", description: "Employer-supplied campus JD: build Java services for the graduate team.",
      location: "Mumbai", workPolicy: "hybrid", status: "open", descriptionOrigin: "provided", sourceUrl: null, sourceNote: "Provided directly by the employer.",
      applicationUrl: "https://aurora-labs.example/careers/graduate", applicationInstructions: "Apply through the college instructions.",
      scheduledAt: null, applicationDeadline: null, timeZone: "Asia/Kolkata", minCgpa: null, graduationYears: [], eligibilityNotes: "" };
    const drive = await campus.createDrive({ userId: tpo, role: "tpo" }, details);
    for (const [userId, role] of [[tpo, "tpo"], [rep, "company"]] as const) {
      const snapshot = await store.load({ userId, ...(role === "company" ? { companyId: aurora } : {}) }, role);
      expect(snapshot.jobs.find((job) => job.id === drive.jobId)).toMatchObject({ title: details.title, description: details.description, channel: "on_campus_tpo" });
      expect(snapshot.applications.some((application) => application.jobId === drive.jobId)).toBe(false);
    }
    // The same JD must remain identifiable as a college drive after the first applicant.
    await pg.query("INSERT INTO applications (id, student_id, job_id, stage) VALUES ($1, $2, $3, 'applied')", [randomUUID(), aarav, drive.jobId]);
    expect((await store.load({ userId: rep, companyId: aurora }, "company")).jobs.find((job) => job.id === drive.jobId)?.description).toBe(details.description);
  });

  it("keeps an unsubmitted college drive out of unrelated colleges and companies", async () => {
    await pg.query("INSERT INTO app_runtime.account_access (user_id) VALUES ($1)", [tpo]);
    const campus = createCampusStore(drizzle(pg, { schema }));
    const drive = await campus.createDrive({ userId: tpo, role: "tpo" }, { companyId: aurora, title: "Private campus draft", description: "Employer-supplied restricted campus draft, not a student's pasted description.",
      location: null, workPolicy: null, status: "draft", descriptionOrigin: "provided", sourceUrl: null, sourceNote: "Provided directly by the employer.",
      applicationUrl: null, applicationInstructions: "Contact the assigned college placement team.", scheduledAt: null, applicationDeadline: null,
      timeZone: "Asia/Kolkata", minCgpa: null, graduationYears: [], eligibilityNotes: "" });
    const foreignTpo = randomUUID(), foreignRep = randomUUID(), foreignCompany = randomUUID();
    await pg.query("INSERT INTO companies(id,name,domain) VALUES ($1,'Other Employer','other-employer.example')", [foreignCompany]);
    await pg.query("INSERT INTO users (id,role,full_name,email,college_name) VALUES ($1,'tpo','Other Officer','other-officer@example.com','Other College'), ($2,'company_rep','Other Rep','other-rep@example.com','Other College')", [foreignTpo, foreignRep]);
    for (const snapshot of [await store.load({ userId: foreignTpo }, "tpo"), await store.load({ userId: foreignRep, companyId: foreignCompany }, "company"), await store.load({ userId: mira }, "student")]) {
      expect(snapshot.jobs.some((job) => job.id === drive.jobId)).toBe(false);
      expect(JSON.stringify(snapshot)).not.toContain("Employer-supplied restricted campus draft");
    }
  });

  it("keeps saved and unknown-stage shortlists private until a student applies", async () => {
    const saverId = randomUUID();
    await pg.query("INSERT INTO users (id, role, full_name, email, college_name) VALUES ($1, 'student', 'Private saver', 'saver@students.example', 'Harbour Institute of Technology')", [saverId]);
    await pg.query("INSERT INTO applications (id, student_id, job_id, stage) VALUES ($1, $2, '40000000-0000-4000-8000-000000000001', 'saved'), ($3, $4, '40000000-0000-4000-8000-000000000001', NULL)", [randomUUID(), saverId, randomUUID(), mira]);
    const company = await store.load({ userId: rep, companyId: aurora }, "company");
    expect(company.applications.map((application) => application.stage)).toEqual(["interview_scheduled"]);
    expect(company.students.map((student) => student.fullName)).toEqual(["Aarav Mehta"]);
    expect(JSON.stringify(company)).not.toMatch(/Private saver|Mira Nair/);
    const student = await store.load({ userId: saverId }, "student");
    expect(student.applications.map((application) => application.stage)).toEqual(["saved"]);
    const college = await store.load({ userId: tpo }, "tpo");
    expect(college.applications.some((application) => application.studentName === "Private saver")).toBe(false);
  });

  it("removes a student's profile and stages from the college view when sharing is disabled", async () => {
    await pg.query("UPDATE app_runtime.account_access SET college_sharing = false WHERE user_id = $1", [mira]);
    const data = await store.load({ userId: tpo }, "tpo");
    expect(data.students.map((student) => student.id)).toEqual([aarav]);
    expect(data.applications.every((application) => application.studentId === aarav)).toBe(true);
  });

  it("keeps manually pasted descriptions and source URLs inside the student's account", async () => {
    const jobId = randomUUID();
    await pg.query("INSERT INTO jobs (id, company_id, title, jd_raw_text) VALUES ($1, $2, 'Private pasted role', 'Confidential details from a recruiter conversation')", [jobId, aurora]);
    await pg.query("INSERT INTO applications (id, student_id, job_id, stage) VALUES ($1, $2, $3, 'saved')", [randomUUID(), aarav, jobId]);
    await pg.query("INSERT INTO app_runtime.job_sources (job_id, provider, board, external_id, source_url, apply_url) VALUES ($1, 'manual', $2, $3, 'https://careers.example/private-invitation', 'https://careers.example/private-invitation')", [jobId, aarav, jobId]);
    const own = await store.load({ userId: aarav }, "student");
    expect(own.jobs.find((job) => job.id === jobId)).toMatchObject({ description: "Confidential details from a recruiter conversation", applyUrl: "https://careers.example/private-invitation" });
    const peer = await store.load({ userId: mira }, "student");
    expect(peer.jobs.some((job) => job.id === jobId)).toBe(false);
    const college = await store.load({ userId: tpo }, "tpo");
    expect(college.applications.some((application) => application.jobId === jobId)).toBe(true);
    expect(JSON.stringify(college)).not.toMatch(/Confidential details|private-invitation/);
    const company = await store.load({ userId: rep, companyId: aurora }, "company");
    expect(company.jobs.some((job) => job.id === jobId)).toBe(false);
    await pg.query("UPDATE applications SET stage = 'applied' WHERE job_id = $1", [jobId]);
    const submitted = await store.load({ userId: rep, companyId: aurora }, "company");
    expect(submitted.applications.some((application) => application.jobId === jobId)).toBe(true);
    expect(submitted.jobs.some((job) => job.id === jobId)).toBe(true);
    expect(JSON.stringify(submitted)).not.toMatch(/Confidential details|private-invitation/);
  });

  it("hides unprovenanced and closed catalog roles while retaining owned closed applications", async () => {
    const hiddenId = randomUUID();
    const closedId = randomUUID();
    await pg.query("INSERT INTO jobs (id, company_id, title, jd_raw_text) VALUES ($1, $2, 'Unpublished role', 'A private unclassified description')", [hiddenId, aurora]);
    await pg.query("INSERT INTO jobs (id, company_id, title, jd_raw_text) VALUES ($1, $2, 'Closed role', 'A formerly public description')", [closedId, aurora]);
    await pg.query("INSERT INTO app_runtime.job_sources (job_id, provider, board, external_id, source_url, apply_url, is_open) VALUES ($1, 'ashby', 'fixture', 'closed-role', 'https://careers.example/closed', 'https://careers.example/closed', false)", [closedId]);
    await pg.exec("UPDATE app_runtime.job_sources SET is_open = false WHERE job_id = '40000000-0000-4000-8000-000000000001'");
    await pg.exec("INSERT INTO app_runtime.job_sources (job_id, provider, board, external_id, source_url, apply_url) VALUES ('40000000-0000-4000-8000-000000000001', 'serpapi', 'query', 'stale-alias', 'https://careers.example/stale-alias', 'https://careers.example/stale-alias')");
    const data = await store.load({ userId: aarav }, "student");
    expect(data.jobs.some((job) => job.id === hiddenId || job.id === closedId)).toBe(false);
    expect(data.jobs.find((job) => job.id === "40000000-0000-4000-8000-000000000001")?.isOpen).toBe(false);
  });

  it("projects one opening when several providers refer to the same persisted job", async () => {
    const jobId = "40000000-0000-4000-8000-000000000001";
    await pg.query("INSERT INTO app_runtime.job_sources (job_id, provider, board, external_id, source_url, apply_url) VALUES ($1, 'serpapi', 'query', 'also-listed', 'https://careers.example/public-role', 'https://careers.example/public-role')", [jobId]);
    const data = await store.load({ userId: aarav }, "student");
    expect(data.jobs.filter((job) => job.id === jobId)).toHaveLength(1);
    expect(data.jobs.find((job) => job.id === jobId)?.applyUrl).toBeTruthy();
  });
  it("keeps an old Jooble discovery in the student catalog with its original verification date", async () => {
    const id = randomUUID();
    const checked = new Date(Date.now() - 25 * 60 * 60_000);
    await pg.query("INSERT INTO jobs (id, company_id, title, jd_raw_text) VALUES ($1, $2, 'Junior Developer', 'Build React applications')", [id, aurora]);
    await pg.query("INSERT INTO app_runtime.job_sources (job_id, provider, board, external_id, source_url, apply_url, last_verified_at) VALUES ($1, 'jooble', 'query', 'old-jooble', 'https://in.jooble.org/jdp/1234', 'https://in.jooble.org/jdp/1234', $2)", [id, checked]);
    const snapshot = await store.load({ userId: aarav }, "student");
    expect(snapshot.jobs.find((job) => job.id === id)).toMatchObject({ source: "Jooble", isOpen: false, needsRecheck: true, lastVerifiedAt: checked.toISOString() });
    expect((await store.load({ userId: tpo }, "tpo")).jobs.some((job) => job.id === id)).toBe(false);
  });

  it("rejects missing accounts, role substitution and missing company grants", async () => {
    await expect(store.load({ userId: randomUUID() }, "student")).rejects.toMatchObject({ code: "DASHBOARD_FORBIDDEN" });
    await expect(store.load({ userId: aarav }, "tpo")).rejects.toMatchObject({ code: "DASHBOARD_FORBIDDEN" });
    await expect(store.load({ userId: rep }, "company")).rejects.toMatchObject({ code: "COMPANY_GRANT_REQUIRED" });
    await expect(store.load({ userId: rep, companyId: randomUUID() }, "company")).rejects.toMatchObject({ code: "COMPANY_GRANT_REQUIRED" });
  });

  it("does not infer company membership from an editable email or college", async () => {
    await pg.query("UPDATE users SET email = 'someone@circuit-works.example', college_name = 'Riverdale Engineering College' WHERE id = $1", [rep]);
    const data = await store.load({ userId: rep, companyId: aurora }, "company");
    expect(data.viewer.companyId).toBe(aurora);
    expect(data.jobs.every((job) => job.companyId === aurora)).toBe(true);
    expect(data.students.map((student) => student.fullName)).toEqual(["Aarav Mehta"]);
  });
});
